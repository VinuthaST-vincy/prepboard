import { Router } from 'express';
import { validate } from '../middleware/validate.js';
import { authenticate } from '../middleware/authenticate.js';
import * as c from '../controllers/auth.controller.js';
import {
  registerSchema,
  emailOnlySchema,
  verifyEmailSchema,
  loginSchema,
  resetPasswordSchema,
} from '../validators/auth.validators.js';

const router = Router();

router.post('/register', validate(registerSchema), c.register);
router.post('/resend-verification', validate(emailOnlySchema), c.resendVerification);
router.post('/verify-email', validate(verifyEmailSchema), c.verifyEmail);
router.post('/login', validate(loginSchema), c.login);
router.post('/refresh', c.refresh);
router.post('/logout', c.logout);
router.post('/logout-all', authenticate, c.logoutAll);
router.get('/me', authenticate, c.me);
router.post('/forgot-password', validate(emailOnlySchema), c.forgotPassword);
router.post('/reset-password', validate(resetPasswordSchema), c.resetPassword);

export default router;
