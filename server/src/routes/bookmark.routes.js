import { Router } from 'express';
import { authenticate } from '../middleware/authenticate.js';
import { validate } from '../middleware/validate.js';
import { validateQuery } from '../middleware/validateQuery.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import { libraryLimiter } from '../middleware/rateLimit.js';
import * as c from '../controllers/bookmark.controller.js';
import { updateBookmarkSchema, bookmarkListQuerySchema } from '../validators/library.validators.js';

// Mounted at /api/bookmarks. Saving a post lives at PUT /api/posts/:id/bookmark (see post.routes.js).
const router = Router();

router.use(authenticate);

router.get('/', validateQuery(bookmarkListQuerySchema), c.list);
router.patch('/:bookmarkId', validateObjectId('bookmarkId', 'Bookmark'), libraryLimiter, validate(updateBookmarkSchema), c.update);
router.delete('/:bookmarkId', validateObjectId('bookmarkId', 'Bookmark'), libraryLimiter, c.remove);

export default router;
