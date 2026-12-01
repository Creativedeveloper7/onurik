import { createHash } from "node:crypto";
import { cleanIdea, isEmail, validateIdea } from "../scripts/idea-validation.js";

/**
 * Stores one /ideas submission and emails a notification.
 *
 * The row is written by the Postgres function onurik_submit_idea() (see supabase/migrations),
 * called with the public anon key. That function is the only public way into the table: it
 * re-validates, rate limits and inserts, and the table itself is not readable or writable by
 * anon. No service-role key is needed here.
 */

function envValue(env, key) {
  const source = env || process.env || {};
  const fromProcess = process.env ? process.env[key] : "";
  return String(source[key] || fromProcess || "").trim();
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function addressOnly(from) {
  const raw = String(from || "").trim();
  const angled = raw.match(/<([^>]+)>/);
  const email = (angled ? angled[1] : raw).trim().toLowerCase();
  return isEmail(email) ? email : "";
}

const RATE_MESSAGES = {
  contact: "You have already sent us a few ideas today. Please come back tomorrow to add more.",
  network: "We are getting a lot of ideas from your network right now. Please try again in an hour.",
  global: "We are getting a lot of ideas right now. Please try again in a little while.",
};

async function notifyByEmail(idea, id, env) {
  const apiKey = envValue(env, "RESEND_API_KEY");
  if (!apiKey) return { sent: false, reason: "RESEND_API_KEY is not set." };

  const from = envValue(env, "IDEAS_NOTIFY_FROM") || envValue(env, "SHOP_RECEIPT_FROM") || "Onurik <hello@onurik.space>";
  const to =
    addressOnly(envValue(env, "IDEAS_NOTIFY_TO")) ||
    addressOnly(envValue(env, "SHOP_RECEIPT_BCC")) ||
    addressOnly(from);
  if (!to || !addressOnly(from)) return { sent: false, reason: "No valid notification address." };

  const rows = [
    ["Name", idea.name],
    ["Contact", idea.contact],
    ["System in mind", idea.system],
    ["Problem it solves", idea.problem],
    ["Reference", id],
  ];
  const html =
    '<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:#141415">' +
    "<h2 style=\"margin:0 0 12px\">New idea — Lenana Alumni × Onurik Studio</h2>" +
    rows
      .map(function (r) {
        return (
          '<p style="margin:0 0 10px"><strong>' +
          escapeHtml(r[0]) +
          ':</strong><br/><span style="white-space:pre-wrap">' +
          escapeHtml(r[1]) +
          "</span></p>"
        );
      })
      .join("") +
    "</div>";
  const text = rows
    .map(function (r) {
      return r[0] + ":\n" + r[1];
    })
    .join("\n\n");

  const payload = {
    from: from,
    to: [to],
    subject: "New idea: " + idea.system.slice(0, 90),
    html: html,
    text: text,
  };
  if (isEmail(idea.contact)) payload.reply_to = idea.contact;

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + apiKey,
        "Content-Type": "application/json",
        "User-Agent": "OnurikIdeas/1.0 (+https://onurik.space)",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000),
    });
    return res.ok ? { sent: true } : { sent: false, reason: "Resend returned " + res.status + "." };
  } catch {
    return { sent: false, reason: "Resend request failed." };
  }
}

/**
 * @param {unknown} rawBody  parsed JSON body from the form
 * @param {{ ip?: string }} meta
 * @param {Record<string, string>} [env]
 * @returns {Promise<{ status: number, body: Record<string, unknown> }>}
 */
export async function submitIdea(rawBody, meta, env) {
  const body = rawBody && typeof rawBody === "object" ? rawBody : {};

  // Honeypot: real visitors never see or fill this field. Pretend it worked, store nothing.
  if (String(body.website ?? "").trim()) {
    return { status: 200, body: { ok: true } };
  }

  const idea = cleanIdea(body);
  const errors = validateIdea(idea);
  if (Object.keys(errors).length) {
    return { status: 400, body: { ok: false, error: "Please check the highlighted fields.", fields: errors } };
  }

  const supabaseUrl = (envValue(env, "VITE_SUPABASE_URL") || envValue(env, "SUPABASE_URL")).replace(/\/+$/, "");
  const anonKey = envValue(env, "VITE_SUPABASE_ANON_KEY") || envValue(env, "SUPABASE_ANON_KEY");
  if (!supabaseUrl || !anonKey) {
    console.error("[onurik] ideas: Supabase URL / anon key missing on the server");
    return { status: 503, body: { ok: false, error: "Submissions are not available right now. Please try again later." } };
  }

  const ip = String((meta && meta.ip) || "").trim();
  const clientKey = ip ? createHash("sha256").update(ip).digest("hex") : null;

  let result;
  try {
    const res = await fetch(supabaseUrl + "/rest/v1/rpc/onurik_submit_idea", {
      method: "POST",
      headers: {
        apikey: anonKey,
        Authorization: "Bearer " + anonKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        p_name: idea.name,
        p_contact: idea.contact,
        p_system: idea.system,
        p_problem: idea.problem,
        p_client_key: clientKey,
      }),
      signal: AbortSignal.timeout(10000),
    });
    result = await res.json().catch(function () {
      return null;
    });
    if (!res.ok || !result || typeof result !== "object") {
      console.error("[onurik] ideas: store failed", res.status, result);
      return { status: 502, body: { ok: false, error: "We could not save your idea. Please try again." } };
    }
  } catch (err) {
    console.error("[onurik] ideas: store request failed", err);
    return { status: 502, body: { ok: false, error: "We could not save your idea. Please try again." } };
  }

  if (!result.ok) {
    if (result.error === "rate_limited") {
      return { status: 429, body: { ok: false, error: RATE_MESSAGES[result.scope] || RATE_MESSAGES.global } };
    }
    const field = typeof result.field === "string" ? result.field : "";
    const fields = field ? { [field]: "Please check this answer." } : {};
    return { status: 400, body: { ok: false, error: "Please check the highlighted fields.", fields: fields } };
  }

  // A notification failure must never lose the visitor's submission, which is already saved.
  if (!result.duplicate) {
    const mail = await notifyByEmail(idea, result.id, env);
    if (!mail.sent) console.warn("[onurik] ideas: notification not sent —", mail.reason);
  }

  return { status: 200, body: { ok: true } };
}
