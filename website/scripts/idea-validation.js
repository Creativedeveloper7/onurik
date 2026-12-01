/**
 * Rules for the /ideas form, shared by the browser (scripts/ideas-form.js) and the server
 * (api/submit-idea.js). Postgres enforces the same limits again in onurik_submit_idea().
 */

export const IDEA_LIMITS = {
  name: { min: 2, max: 120 },
  contact: { min: 5, max: 160 },
  system: { min: 3, max: 160 },
  problem: { min: 10, max: 2000 },
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^\+?[0-9][0-9 ().-]{5,22}$/;

function oneLine(value) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

export function isEmail(value) {
  return EMAIL_RE.test(String(value ?? "").trim());
}

export function isPhone(value) {
  const v = String(value ?? "").trim();
  if (!PHONE_RE.test(v)) return false;
  const digits = v.replace(/\D/g, "").length;
  return digits >= 7 && digits <= 15;
}

/** Trimmed copy of the four answers. Line breaks are kept in `problem` only. */
export function cleanIdea(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    name: oneLine(src.name),
    contact: oneLine(src.contact),
    system: oneLine(src.system),
    problem: String(src.problem ?? "")
      .replace(/\r\n/g, "\n")
      .trim(),
  };
}

/**
 * @param {{ name: string, contact: string, system: string, problem: string }} idea  cleaned values
 * @returns {Record<string, string>} field → message; empty when everything is valid
 */
export function validateIdea(idea) {
  const errors = {};

  if (!idea.name) errors.name = "Enter your full name.";
  else if (idea.name.length < IDEA_LIMITS.name.min) errors.name = "Enter your full name.";
  else if (idea.name.length > IDEA_LIMITS.name.max) errors.name = "Keep your name under 120 characters.";

  if (!idea.contact) errors.contact = "Enter an email address or phone number.";
  else if (idea.contact.length > IDEA_LIMITS.contact.max || !(isEmail(idea.contact) || isPhone(idea.contact))) {
    errors.contact = "Enter a valid email address or phone number, e.g. you@example.com or 0712 345 678.";
  }

  if (!idea.system) errors.system = "Tell us the system you have in mind.";
  else if (idea.system.length < IDEA_LIMITS.system.min) errors.system = "Add a few more words about the system.";
  else if (idea.system.length > IDEA_LIMITS.system.max) errors.system = "Keep this to 160 characters or fewer.";

  if (!idea.problem) errors.problem = "Describe the problem it solves.";
  else if (idea.problem.length < IDEA_LIMITS.problem.min) errors.problem = "Add a little more detail about the problem.";
  else if (idea.problem.length > IDEA_LIMITS.problem.max) errors.problem = "Keep this to 2,000 characters or fewer.";

  return errors;
}
