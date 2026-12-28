import { AppError } from '../utils/AppError.js';
import { User } from '../models/User.js';
import { RefreshToken } from '../models/RefreshToken.js';
import { escapeRegex } from '../utils/questionBank.js';
import { audit } from './audit.service.js';

/** What an admin sees of an account. Never the password hash (the model hides it) or any token. */
const present = (u) => ({
  id: String(u._id),
  name: u.name,
  email: u.email,
  batch: u.batch ?? null,
  department: u.department ?? null,
  role: u.role,
  isVerified: Boolean(u.isVerified),
  isSuspended: Boolean(u.isSuspended),
  suspendedAt: u.suspendedAt ?? null,
  suspendedReason: u.suspendedReason ?? '',
  createdAt: u.createdAt,
  lastLoginAt: u.lastLoginAt ?? null,
});

export async function listUsers(_viewer, { q, role, suspended, page = 1, limit = 20 } = {}) {
  const filter = {};
  if (role) filter.role = role;
  if (suspended === true) filter.isSuspended = true;
  if (suspended === false) filter.isSuspended = { $ne: true };
  if (q) {
    const pattern = { $regex: escapeRegex(q), $options: 'i' }; // literal match: no client-supplied pattern reaches the database
    filter.$or = [{ email: pattern }, { name: pattern }];
  }
  const skip = (page - 1) * limit;
  const [users, total] = await Promise.all([
    User.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit).lean(),
    User.countDocuments(filter),
  ]);
  return { items: users.map(present), page, limit, total, hasNext: skip + users.length < total };
}

/** The target of an admin action: it must exist, must not be the admin themself, and must not be an admin. */
async function loadTarget(admin, id, selfMessage) {
  if (String(admin._id) === String(id)) throw AppError.forbidden(selfMessage);
  const target = await User.findById(id);
  if (!target) throw AppError.notFound('User not found');
  if (target.role === 'admin') throw AppError.forbidden('Admin accounts are managed in the server configuration');
  return target;
}

/**
 * Make someone a moderator or a plain student. `roleLocked` stops the ADMIN_EMAILS / MODERATOR_EMAILS
 * bootstrap from undoing it at the next login. Takes effect immediately: the user is loaded on every request.
 * There is deliberately no way to create an admin here.
 */
export async function changeRole(admin, id, { role }, ctx) {
  const target = await loadTarget(admin, id, 'You cannot change your own role');
  if (target.role === role) return present(target);

  const from = target.role;
  target.role = role;
  target.roleLocked = true;
  await target.save();
  await audit(ctx, 'user_role_changed', { actor: admin._id, email: admin.email, meta: { userId: String(target._id), from, to: role } });
  return present(target);
}

/** Suspend: blocks login, refresh and every existing session at once. Content is not touched. */
export async function suspendUser(admin, id, { reason }, ctx) {
  const target = await loadTarget(admin, id, 'You cannot suspend yourself');
  target.isSuspended = true;
  target.suspendedAt = target.suspendedAt ?? new Date();
  target.suspendedReason = reason ?? '';
  await target.save();
  await RefreshToken.updateMany({ user: target._id, revokedAt: null }, { $set: { revokedAt: new Date() } }); // sign out everywhere
  await audit(ctx, 'user_suspended', { actor: admin._id, email: admin.email, meta: { userId: String(target._id), reason: reason ?? '' } });
  return present(target);
}

export async function unsuspendUser(admin, id, ctx) {
  const target = await loadTarget(admin, id, 'You cannot change your own suspension');
  target.isSuspended = false;
  target.suspendedAt = undefined;
  target.suspendedReason = undefined;
  await target.save();
  await audit(ctx, 'user_unsuspended', { actor: admin._id, email: admin.email, meta: { userId: String(target._id) } });
  return present(target);
}
