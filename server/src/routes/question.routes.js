import { Router } from 'express';
import { authenticate } from '../middleware/authenticate.js';
import { validateQuery } from '../middleware/validateQuery.js';
import * as c from '../controllers/question.controller.js';
import { questionListQuerySchema, frequentQuestionsQuerySchema } from '../validators/company.validators.js';

// Mounted at /api/questions: the question bank. Read-only; questions are written inside posts.
const router = Router();

router.use(authenticate);

router.get('/', validateQuery(questionListQuerySchema), c.list);
router.get('/frequent', validateQuery(frequentQuestionsQuerySchema), c.frequent);

export default router;
