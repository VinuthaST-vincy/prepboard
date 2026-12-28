import { Router } from 'express';
import { authenticate } from '../middleware/authenticate.js';
import { validate } from '../middleware/validate.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import { commentLimiter, reportLimiter } from '../middleware/rateLimit.js';
import * as c from '../controllers/comment.controller.js';
import * as moderation from '../controllers/moderation.controller.js';
import { createReportSchema } from '../validators/moderation.validators.js';
import { updateCommentSchema } from '../validators/comment.validators.js';

// Mounted at /api/comments. Listing and creating comments live under /api/posts/:id/comments
// (see post.routes.js); these two act on one existing comment.
const router = Router();

router.use(authenticate);

router.patch('/:commentId', validateObjectId('commentId', 'Comment'), commentLimiter, validate(updateCommentSchema), c.update);
router.delete('/:commentId', validateObjectId('commentId', 'Comment'), commentLimiter, c.remove);
router.post('/:commentId/report', validateObjectId('commentId', 'Comment'), reportLimiter, validate(createReportSchema), moderation.reportComment);

export default router;
