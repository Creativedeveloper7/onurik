-- Lenana Alumni × Onurik Studio: idea submissions (/ideas).
--
-- Access model
--   * Row level security is on and there are NO policies, and table privileges are revoked
--     from anon/authenticated. Public visitors cannot select, insert, update or delete rows.
--   * The only public entry point is onurik_submit_idea(): it validates, trims, rate limits
--     and inserts one row, and returns nothing but the new id.
--   * Reading and exporting is done from the Supabase dashboard (or the service role).
--
-- The same table feeds the later vote: move rows through status
--   submitted -> shortlisted -> selected.

begin;

create table if not exists public.onurik_idea_submissions (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  contact text not null,
  system text not null,
  problem text not null,
  status text not null default 'submitted',
  created_at timestamptz not null default now(),
  -- sha256 of the submitter's IP (never the IP itself); only used for rate limiting.
  client_hash text,
  constraint onurik_idea_submissions_status_check
    check (status in ('submitted', 'shortlisted', 'selected')),
  constraint onurik_idea_submissions_name_len check (char_length(name) between 2 and 120),
  constraint onurik_idea_submissions_contact_len check (char_length(contact) between 5 and 160),
  constraint onurik_idea_submissions_system_len check (char_length(system) between 3 and 160),
  constraint onurik_idea_submissions_problem_len check (char_length(problem) between 10 and 2000)
);

create index if not exists onurik_idea_submissions_created_at_idx
  on public.onurik_idea_submissions (created_at desc);
create index if not exists onurik_idea_submissions_status_idx
  on public.onurik_idea_submissions (status);
create index if not exists onurik_idea_submissions_client_hash_idx
  on public.onurik_idea_submissions (client_hash, created_at desc);

alter table public.onurik_idea_submissions enable row level security;

-- Supabase grants table privileges to anon/authenticated by default; take them away.
revoke all on table public.onurik_idea_submissions from public, anon, authenticated;
grant all on table public.onurik_idea_submissions to service_role;

create or replace function public.onurik_submit_idea(
  p_name text,
  p_contact text,
  p_system text,
  p_problem text,
  p_client_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  v_contact text := btrim(regexp_replace(coalesce(p_contact, ''), '\s+', ' ', 'g'));
  v_system text := btrim(regexp_replace(coalesce(p_system, ''), '\s+', ' ', 'g'));
  -- Keep paragraphs in the long answer; only tidy line endings and the outer whitespace.
  v_problem text := btrim(replace(coalesce(p_problem, ''), E'\r\n', E'\n'), E' \n\t\r');
  v_is_email boolean;
  v_is_phone boolean;
  v_key text := nullif(btrim(coalesce(p_client_key, '')), '');
  v_headers json;
  v_id uuid;
begin
  if char_length(v_name) < 2 or char_length(v_name) > 120 then
    return jsonb_build_object('ok', false, 'error', 'invalid_input', 'field', 'name');
  end if;

  v_is_email := v_contact ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$';
  v_is_phone := v_contact ~ '^\+?[0-9][0-9 ().-]{5,22}$'
    and char_length(regexp_replace(v_contact, '[^0-9]', '', 'g')) between 7 and 15;
  if char_length(v_contact) > 160 or not (v_is_email or v_is_phone) then
    return jsonb_build_object('ok', false, 'error', 'invalid_input', 'field', 'contact');
  end if;

  if char_length(v_system) < 3 or char_length(v_system) > 160 then
    return jsonb_build_object('ok', false, 'error', 'invalid_input', 'field', 'system');
  end if;
  if char_length(v_problem) < 10 or char_length(v_problem) > 2000 then
    return jsonb_build_object('ok', false, 'error', 'invalid_input', 'field', 'problem');
  end if;

  -- Rate-limit key: the hash passed by the site's API, else the caller's IP as PostgREST saw it.
  if v_key is null then
    begin
      v_headers := nullif(current_setting('request.headers', true), '')::json;
      v_key := nullif(btrim(split_part(coalesce(v_headers ->> 'x-forwarded-for', ''), ',', 1)), '');
    exception when others then
      v_key := null;
    end;
  end if;
  if v_key is not null then
    v_key := encode(sha256(convert_to(v_key, 'UTF8')), 'hex');
  end if;

  -- A double tap on "submit" should not create a second row.
  select s.id into v_id
  from public.onurik_idea_submissions s
  where lower(s.contact) = lower(v_contact)
    and lower(s.system) = lower(v_system)
    and s.created_at > now() - interval '1 day'
  limit 1;
  if v_id is not null then
    return jsonb_build_object('ok', true, 'id', v_id, 'duplicate', true);
  end if;

  -- Per contact: 3 ideas a day.
  if (select count(*) from public.onurik_idea_submissions s
      where lower(s.contact) = lower(v_contact)
        and s.created_at > now() - interval '1 day') >= 3 then
    return jsonb_build_object('ok', false, 'error', 'rate_limited', 'scope', 'contact');
  end if;

  -- Per network: generous, because a whole room can share one Wi-Fi or mobile-carrier IP.
  if v_key is not null
     and (select count(*) from public.onurik_idea_submissions s
          where s.client_hash = v_key
            and s.created_at > now() - interval '1 hour') >= 30 then
    return jsonb_build_object('ok', false, 'error', 'rate_limited', 'scope', 'network');
  end if;

  -- Overall ceiling, so a script cannot flood the table.
  if (select count(*) from public.onurik_idea_submissions s
      where s.created_at > now() - interval '1 hour') >= 300 then
    return jsonb_build_object('ok', false, 'error', 'rate_limited', 'scope', 'global');
  end if;

  insert into public.onurik_idea_submissions (name, contact, system, problem, client_hash)
  values (v_name, v_contact, v_system, v_problem, v_key)
  returning id into v_id;

  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;

revoke all on function public.onurik_submit_idea(text, text, text, text, text) from public;
grant execute on function public.onurik_submit_idea(text, text, text, text, text)
  to anon, authenticated, service_role;

commit;
