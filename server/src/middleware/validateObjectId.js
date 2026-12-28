import { AppError } from '../utils/AppError.js';

const OBJECT_ID = /^[0-9a-f]{24}$/i;

/**
 * Reject malformed ids with a 404 before touching the database. (mongoose.isValidObjectId is not
 * used: it also accepts any 12-character string.) 404 rather than 400, so probing reveals nothing.
 */
export const validateObjectId =
  (param = 'id', what = 'Post') =>
  (req, _res, next) =>
    OBJECT_ID.test(req.params[param] ?? '') ? next() : next(AppError.notFound(`${what} not found`));
