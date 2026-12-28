import { Router } from 'express';
import { isDBReady } from '../config/db.js';

/**
 * `exposeIpCheck` adds GET /ip-check: it only echoes the caller's OWN address as the server sees it, which
 * is how we confirm TRUST_PROXY_HOPS after deploying. It is off unless EXPOSE_IP_CHECK=true.
 */
export function createHealthRouter({ exposeIpCheck = false } = {}) {
  const router = Router();

  /** Liveness: the process is up. Used by uptime pings and the host's health check. */
  router.get('/health', (_req, res) => {
    res.json({ status: 'ok', uptime: Math.round(process.uptime()) });
  });

  /** Readiness: the process is up AND the database is reachable. */
  router.get('/ready', (_req, res) => {
    const db = isDBReady();
    res.status(db ? 200 : 503).json({ status: db ? 'ready' : 'unavailable', db: db ? 'up' : 'down' });
  });


  if (exposeIpCheck) {
    router.get('/ip-check', (req, res) => {
      res.json({ ip: req.ip, xForwardedFor: req.headers['x-forwarded-for'] ?? null, trustProxy: req.app.get('trust proxy') });
    });
  }

  return router;
}
