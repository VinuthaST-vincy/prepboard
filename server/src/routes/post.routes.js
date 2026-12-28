import { Router } from 'express';
import { authenticate } from '../middleware/authenticate.js';
import { validate } from '../middleware/validate.js';
import { validateQuery } from '../middleware/validateQuery.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import { writeLimiter, commentLimiter, libraryLimiter, reportLimiter } from '../middleware/rateLimit.js';
import * as c from '../controllers/post.controller.js';
import * as comments from '../controllers/comment.controller.js';
import * as bookmarks from '../controllers/bookmark.controller.js';
import * as helpful from '../controllers/helpful.controller.js';
import * as moderation from '../controllers/moderation.controller.js';
import { createReportSchema } from '../validators/moderation.validators.js';
import { createPostSchema, updatePostSchema, listQuerySchema } from '../validators/post.validators.js';
import { createCommentSchema, commentListQuerySchema } from '../validators/comment.validators.js';
import { saveBookmarkSchema } from '../validators/library.validators.js';

const router = Router();

// Campus-only content: every post route requires a logged-in, verified student.
router.use(authenticate);

router.get('/', validateQuery(listQuerySchema), c.list);
router.get('/mine', validateQuery(listQuerySchema), c.mine); // must stay above '/:id'
router.post('/', writeLimiter, validate(createPostSchema), c.create);
router.get('/:id', validateObjectId('id'), c.get);
router.patch('/:id', validateObjectId('id'), writeLimiter, validate(updatePostSchema), c.update);
router.delete('/:id', validateObjectId('id'), writeLimiter, c.remove);

// Q&A threads of one post
router.get('/:id/comments', validateObjectId('id'), validateQuery(commentListQuerySchema), comments.list);
router.post('/:id/comments', validateObjectId('id'), commentLimiter, validate(createCommentSchema), comments.create);
router.post('/:id/report', validateObjectId('id'), reportLimiter, validate(createReportSchema), moderation.reportPost);

// The viewer's own library state for one post
router.put('/:id/bookmark', validateObjectId('id'), libraryLimiter, validate(saveBookmarkSchema), bookmarks.save);
router.put('/:id/helpful', validateObjectId('id'), libraryLimiter, helpful.mark);
router.delete('/:id/helpful', validateObjectId('id'), libraryLimiter, helpful.unmark);

export default router;
