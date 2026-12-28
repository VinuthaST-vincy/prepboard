/**
 * Express 5 forwards rejected promises from handlers to the error middleware on its own,
 * so this is only a thin wrapper kept for readability and for use outside route handlers.
 */
export const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
