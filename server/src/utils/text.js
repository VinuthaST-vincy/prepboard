// Control characters except tab (\u0009) and newline (\u000a).
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

// Invisible characters used for spoofing: zero-width space, LRM/RLM, bidi overrides/isolates, BOM, word joiner.
// Deliberately NOT removed: ZWNJ (‌) and ZWJ (‍). They are meaningful in Indian scripts and emoji.
const INVISIBLE = /[​‎‏‪-‮⁠-⁤⁦-⁩﻿]/g;

/** Clean free text from a user: NFC, LF line endings, no control/invisible characters, trimmed. */
export function normalizeText(value) {
  return String(value).normalize('NFC').replace(/\r\n?/g, '\n').replace(CONTROL, '').replace(INVISIBLE, '').trim();
}

/** "L&T Infotech" -> "l-and-t-infotech". Used to group posts by company and to filter on it. */
export function slugify(value) {
  return String(value)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '') // strip accents
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Topic tags: lowercase, single spaces. "  System   Design " -> "system design". */
export function normalizeTag(value) {
  return normalizeText(value).toLowerCase().replace(/\s+/g, ' ');
}

export const TAG_PATTERN = /^[a-z0-9][a-z0-9+#.\- ]{0,29}$/;

/** A short, single-purpose preview of free text for lists (plain text; clients render it as text). */
export const excerpt = (value, max = 200) => {
  const t = String(value ?? '');
  return t.length > max ? `${t.slice(0, max).trimEnd()}…` : t;
};
