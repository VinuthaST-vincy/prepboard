import mongoose from 'mongoose';

const RETENTION_DAYS = 180;

/** Append-only security trail: who did what, from where. Never store passwords, codes or tokens here. */
const auditLogSchema = new mongoose.Schema({
  actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  email: { type: String, lowercase: true, trim: true, maxlength: 254 },
  action: { type: String, required: true, maxlength: 64 },
  ip: { type: String, maxlength: 64 },
  userAgent: { type: String, maxlength: 200 },
  meta: { type: mongoose.Schema.Types.Mixed },
  createdAt: { type: Date, default: Date.now },
});

auditLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: RETENTION_DAYS * 24 * 60 * 60 });
auditLogSchema.index({ action: 1, createdAt: -1 });
auditLogSchema.index({ actor: 1, createdAt: -1 });

export const AuditLog = mongoose.model('AuditLog', auditLogSchema);
