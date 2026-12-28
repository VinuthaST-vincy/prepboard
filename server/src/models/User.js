import mongoose from 'mongoose';

export const ROLES = Object.freeze(['student', 'moderator', 'admin']);

const userSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 254 },
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
    // select:false -> never returned by a query unless explicitly asked for with .select('+passwordHash')
    passwordHash: { type: String, required: true, select: false },
    department: { type: String, default: 'MCA', trim: true, maxlength: 40 },
    batch: { type: Number, min: 2020, max: 2040 }, // graduation year
    role: { type: String, enum: ROLES, default: 'student' },
    isVerified: { type: Boolean, default: false },
    // Set by an admin (never by the user): a suspended account cannot log in, refresh or use any session.
    isSuspended: { type: Boolean, default: false },
    suspendedAt: { type: Date },
    suspendedReason: { type: String, trim: true, maxlength: 200 },
    // True once an admin has set this person's role by hand. From then on the ADMIN_EMAILS / MODERATOR_EMAILS
    // bootstrap no longer touches it, so a deliberate demotion is not undone at the next login.
    roleLocked: { type: Boolean, default: false },
    failedLoginAttempts: { type: Number, default: 0 },
    lockUntil: { type: Date },
    lastLoginAt: { type: Date },
  },
  { timestamps: true },
);

/** The only shape of a user that is ever sent to a client. */
userSchema.methods.toPublic = function toPublic() {
  return {
    id: this.id,
    email: this.email,
    name: this.name,
    department: this.department,
    batch: this.batch,
    role: this.role,
    isVerified: this.isVerified,
    createdAt: this.createdAt,
  };
};

export const User = mongoose.model('User', userSchema);
