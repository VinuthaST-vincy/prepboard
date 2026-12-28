import { Router } from 'express';
import { authenticate } from '../middleware/authenticate.js';
import { validateQuery } from '../middleware/validateQuery.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import { libraryLimiter } from '../middleware/rateLimit.js';
import * as c from '../controllers/notification.controller.js';
import { notificationListQuerySchema } from '../validators/notification.validators.js';

// Mounted at /api/notifications. Every query is scoped to the logged-in student.
const router = Router();

router.use(authenticate);

router.get('/', validateQuery(notificationListQuerySchema), c.list);
router.get('/unread-count', c.unreadCount);
router.post('/read-all', libraryLimiter, c.markAllRead);
router.patch('/:id/read', validateObjectId('id', 'Notification'), libraryLimiter, c.markRead);
router.delete('/:id', validateObjectId('id', 'Notification'), libraryLimiter, c.remove);

export default router;
