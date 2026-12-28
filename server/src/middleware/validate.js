/**
 * validate(schema) parses req.body with a Zod schema. On success req.body is REPLACED by the
 * parsed, trimmed, normalised data (unknown fields never survive); on failure the ZodError goes
 * to the error handler, which answers 400 VALIDATION_ERROR.
 */
export const validate = (schema) => (req, _res, next) => {
  const result = schema.safeParse(req.body ?? {});
  if (!result.success) return next(result.error);
  req.body = result.data;
  next();
};
