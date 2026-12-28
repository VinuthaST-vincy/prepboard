import { Router } from 'express';
import { authenticate, requireRole } from '../middleware/authenticate.js';
import { validate } from '../middleware/validate.js';
import { validateQuery } from '../middleware/validateQuery.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import { staffLimiter } from '../middleware/rateLimit.js';
import * as c from '../controllers/moderation.controller.js';
import {
  resolveReportSchema, reportListQuerySchema, removedListQuerySchema,
  userListQuerySchema, changeRoleSchema, suspendSchema,
} from '../validators/moderation.validators.js';

// Mounted at /api/admin. Everything here is staff only; the role check runs BEFORE any validation
// or id check, so a student learns nothing about the shape of this API.
const router = Router();
router.use(authenticate, requireRole('moderator', 'admin'));

// Moderation (moderators and admins)
router.get('/reports', validateQuery(reportListQuerySchema), c.listReports);
router.post('/reports/:reportId/resolve', validateObjectId('reportId', 'Report'), staffLimiter, validate(resolveReportSchema), c.resolveReport);
router.get('/removed', validateQuery(removedListQuerySchema), c.listRemoved);
router.post('/posts/:id/restore', validateObjectId('id'), staffLimiter, c.restorePost);
router.post('/comments/:commentId/restore', validateObjectId('commentId', 'Comment'), staffLimiter, c.restoreComment);

// People (admins only: a moderator cannot promote, suspend or even list accounts)
const adminOnly = requireRole('admin');
router.get('/users', adminOnly, validateQuery(userListQuerySchema), c.listUsers);
router.patch('/users/:userId/role', adminOnly, validateObjectId('userId', 'User'), staffLimiter, validate(changeRoleSchema), c.changeRole);
router.post('/users/:userId/suspend', adminOnly, validateObjectId('userId', 'User'), staffLimiter, validate(suspendSchema), c.suspend);
router.post('/users/:userId/unsuspend', adminOnly, validateObjectId('userId', 'User'), staffLimiter, c.unsuspend);

export default router;
