import { AppError } from '../utils/AppError.js';

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Reject a malformed slug with a 404 before touching the database (same idea as validateObjectId). */
export const validateSlug =
  (param = 'slug', what = 'Company') =>
  (req, _res, next) => {
    const value = req.params[param] ?? '';
    return value.length <= 80 && SLUG.test(value) ? next() : next(AppError.notFound(`${what} not found`));
  };
