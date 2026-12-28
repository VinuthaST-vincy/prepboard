import { dropEmptyValues } from '../validators/post.validators.js';

/**
 * Validate req.query with a Zod schema. Express 5 makes req.query read-only, so the parsed result
 * is placed on req.validatedQuery; handlers must read that, never req.query.
 */
export const validateQuery = (schema) => (req, _res, next) => {
  const result = schema.safeParse(dropEmptyValues(req.query));
  if (!result.success) return next(result.error);
  req.validatedQuery = result.data;
  next();
};
