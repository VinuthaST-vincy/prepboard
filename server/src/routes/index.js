import { Router } from 'express';
import { createHealthRouter } from './health.routes.js';
import { env } from '../config/env.js';
import authRoutes from './auth.routes.js';
import postRoutes from './post.routes.js';
import commentRoutes from './comment.routes.js';
import folderRoutes from './folder.routes.js';
import bookmarkRoutes from './bookmark.routes.js';
import companyRoutes from './company.routes.js';
import questionRoutes from './question.routes.js';
import notificationRoutes from './notification.routes.js';
import adminRoutes from './admin.routes.js';
import { authLimiter } from '../middleware/rateLimit.js';

const router = Router();

router.use(createHealthRouter({ exposeIpCheck: env.EXPOSE_IP_CHECK }));
router.use('/auth', authLimiter, authRoutes);
router.use('/posts', postRoutes);
router.use('/comments', commentRoutes);
router.use('/folders', folderRoutes);
router.use('/bookmarks', bookmarkRoutes);
router.use('/companies', companyRoutes);
router.use('/questions', questionRoutes);
router.use('/notifications', notificationRoutes);
router.use('/admin', adminRoutes);

export default router;
