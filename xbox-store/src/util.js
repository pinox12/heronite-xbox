// Small helpers shared by the extension: text kept inside HUI's limits, dates
// without Intl (the runtime has no locale data) and cooperative yields.

/** The message of an error from a host call, or its text. */
export function errText(e) {
  if (e && typeof e === "object" && "message" in e) return String(e.message);
  return String(e ?? "error desconocido");
}

/**
 * Control and invisible characters out (HUI refuses a frame that has one).
 * Spelled as ranges, not `\p{…}`: the engine's Unicode tables are not
 * guaranteed to carry the property escapes.
 */
const INVISIBLE =
  /[\u0000-\u001f\u007f-\u009f\u00ad\u034f\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\ufffb]/g;

/** `text` on one line, without invisible characters. */
export function cleanLine(text) {
  return String(text ?? "")
    .replace(INVISIBLE, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** `text` in at most `max` characters, cut between them (never in an emoji). */
export function clip(text, max) {
  const cs = Array.from(cleanLine(text));
  return cs.length > max ? `${cs.slice(0, max - 1).join("").trimEnd()}…` : cs.join("");
}

/** "05/12/2026 18:03", or "" without a date. */
export function formatDateTime(ms) {
  const n = Number(ms);
  if (!n || !isFinite(n)) return "";
  const d = new Date(n);
  const p = (v) => String(v).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** "hace un momento", "hace 12 min", "hace 3 h", "hace 5 días". */
export function ago(ms, now = Date.now()) {
  const n = Number(ms);
  if (!n || !isFinite(n)) return "";
  const mins = Math.max(0, Math.floor((now - n) / 60e3));
  if (mins < 1) return "hace un momento";
  if (mins < 60) return `hace ${mins} min`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `hace ${hours} h`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "hace 1 día" : `hace ${days} días`;
}

/**
 * Awaits a timer every `every` items of a long loop, so no turn runs over its
 * 50 ms (a page) or 500 ms (a command) budget.
 */
export async function breathe(index, every = 150) {
  if (index > 0 && index % every === 0) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

/**
 * A title compared with another: case, accents, trademarks and platform words
 * aside. "Minecraft for Windows 10 Edition" becomes "minecraft"; catalog.js
 * lists the other names of each Minecraft entry so it is not added twice.
 */
export function normalizeTitle(title) {
  let text = String(title ?? "").replace(/[™®©]/g, " ");
  try {
    text = text.normalize("NFKD");
  } catch {
    // An engine without Unicode normalization still compares case and words.
  }
  return text
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\bfor\s+windows\b/g, " ")
    .replace(/\bwindows\s*(?:10|11)?\b/g, " ")
    .replace(/\bwin\s*(?:10|11)\b/g, " ")
    .replace(/\b(?:pc|edition|game\s*pass)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}
