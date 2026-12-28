import { Router } from 'express';
import { authenticate } from '../middleware/authenticate.js';
import { validate } from '../middleware/validate.js';
import { validateObjectId } from '../middleware/validateObjectId.js';
import { libraryLimiter } from '../middleware/rateLimit.js';
import * as c from '../controllers/folder.controller.js';
import { createFolderSchema, updateFolderSchema } from '../validators/library.validators.js';

// Mounted at /api/folders. Folders are private: every query is scoped to the logged-in student.
const router = Router();

router.use(authenticate);

router.get('/', c.list);
router.post('/', libraryLimiter, validate(createFolderSchema), c.create);
router.patch('/:folderId', validateObjectId('folderId', 'Folder'), libraryLimiter, validate(updateFolderSchema), c.update);
router.delete('/:folderId', validateObjectId('folderId', 'Folder'), libraryLimiter, c.remove);

export default router;
