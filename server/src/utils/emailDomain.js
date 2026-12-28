/**
 * True only when the part after the LAST "@" equals the allowed domain exactly.
 * This rejects lookalikes such as "x@rvce.edu.in.evil.com" and "x@evilrvce.edu.in".
 */
export function isAllowedEmail(email, allowedDomain) {
  if (typeof email !== 'string') return false;
  const at = email.lastIndexOf('@');
  if (at < 1) return false;
  return email.slice(at + 1).toLowerCase() === allowedDomain.toLowerCase();
}
