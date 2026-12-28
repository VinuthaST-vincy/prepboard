/** What the audit log and services need to know about the caller's request. */
export const requestContext = (req) => ({
  ip: req.ip,
  userAgent: req.get('user-agent')?.slice(0, 200),
  log: req.log,
});
