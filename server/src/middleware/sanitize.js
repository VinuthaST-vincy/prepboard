/**
 * NoSQL-injection guard.
 * Strips keys that begin with "$" or contain "." from req.body and req.params, recursively,
 * so payloads like { "email": { "$gt": "" } } can never reach a Mongo query as operators.
 *
 * req.query is deliberately not touched: Express is configured with the "simple" query parser
 * (see app.js), which never builds nested objects, so "?a[$gt]=1" stays a flat string key.
 * Zod schemas on each route are the second layer of defence.
 */
function clean(value) {
  if (Array.isArray(value)) return value.map(clean);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, val] of Object.entries(value)) {
      if (key.startsWith('$') || key.includes('.')) continue;
      out[key] = clean(val);
    }
    return out;
  }
  return value;
}

export function sanitize(req, _res, next) {
  if (req.body && typeof req.body === 'object') req.body = clean(req.body);
  if (req.params && typeof req.params === 'object') req.params = clean(req.params);
  next();
}

export const _clean = clean; // exported for tests
