import { env } from '../config/env.js';

const RANK = { student: 0, moderator: 1, admin: 2 };

/**
 * Role bootstrap without a seed script: emails listed in ADMIN_EMAILS / MODERATOR_EMAILS are
 * elevated when they verify or log in. This only ever raises a role; removing someone from the
 * env list does not demote them (demotion will be an admin action in a later step).
 */
export function roleForEmail(email, currentRole = 'student') {
  let listed = 'student';
  if (env.ADMIN_EMAILS.includes(email)) listed = 'admin';
  else if (env.MODERATOR_EMAILS.includes(email)) listed = 'moderator';
  return RANK[listed] > RANK[currentRole] ? listed : currentRole;
}
