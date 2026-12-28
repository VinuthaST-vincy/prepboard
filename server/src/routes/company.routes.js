import { Router } from 'express';
import { authenticate, requireRole } from '../middleware/authenticate.js';
import { validate } from '../middleware/validate.js';
import { validateQuery } from '../middleware/validateQuery.js';
import { validateSlug } from '../middleware/validateSlug.js';
import { staffLimiter } from '../middleware/rateLimit.js';
import * as c from '../controllers/company.controller.js';
import { createCompanySchema, updateCompanySchema, companyListQuerySchema } from '../validators/company.validators.js';

// Mounted at /api/companies. Reading is for every student; creating, renaming and un-merging hubs is staff only.
const router = Router();
const staff = requireRole('moderator', 'admin');

router.use(authenticate);

router.get('/', validateQuery(companyListQuerySchema), c.list);
router.get('/:slug', validateSlug(), c.get);
// The role check runs BEFORE validation, so a student learns nothing about the staff API's shape.
router.post('/', staff, staffLimiter, validate(createCompanySchema), c.create);
router.patch('/:slug', validateSlug(), staff, staffLimiter, validate(updateCompanySchema), c.update);
router.delete('/:slug', validateSlug(), staff, staffLimiter, c.remove);

export default router;
