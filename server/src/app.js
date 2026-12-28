import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import pinoHttp from 'pino-http';
import { env, isProd } from './config/env.js';
import { logger } from './utils/logger.js';
import { sanitize } from './middleware/sanitize.js';
import { apiLimiter, apiIpBackstop } from './middleware/rateLimit.js';
import { csrfGuard } from './middleware/csrfGuard.js';
import { notFound, errorHandler } from './middleware/errorHandler.js';
import routes from './routes/index.js';

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.set('query parser', 'simple'); // flat query strings only; see middleware/sanitize.js
  // Correct client IPs matter: the rate limiters count per IP. The number of proxies in front is configured, not guessed.
  if (isProd) app.set('trust proxy', env.TRUST_PROXY_HOPS);

  app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url === '/api/health' } }));
  app.use(helmet());
  app.use(
    cors({
      origin: env.CLIENT_ORIGIN,
      credentials: true, // auth cookies (Step 2)
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
      allowedHeaders: ['Content-Type', 'X-Requested-With'],
    }),
  );
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());
  app.use(sanitize);

  app.use('/api', apiIpBackstop, apiLimiter, csrfGuard, routes);

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
