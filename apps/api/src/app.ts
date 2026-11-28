import express from 'express';
import cookieParser from 'cookie-parser';
import { pool } from './db/pool.js';
import { accessLog, authenticate, errorHandler, renderMetrics, requestId } from './http/middleware.js';
import { HttpError } from './http/errors.js';
import { authRouter } from './modules/auth.js';
import { recordRouter } from './modules/records.js';
import { companyContacts, contactCompanies, oppExtras } from './modules/relationships.js';
import { activitiesRouter } from './modules/activities.js';
import { adminRouter } from './modules/admin.js';
import { analyticsRouter, importsRouter, leadActions, mergeRouter, pipelinesRouter } from './modules/workflows.js';
import { automationRouter } from './modules/automation.js';
import { integrationsPublic, integrationsRouter } from './modules/integrations.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(requestId, accessLog);
  app.use((_req, res, next) => { res.setHeader('x-content-type-options', 'nosniff'); res.setHeader('cache-control', 'no-store'); next(); });
  app.use(express.json({ limit: '256kb', verify: (req, _res, buf) => { (req as express.Request).rawBody = buf; } }));
  app.use(cookieParser());

  app.get('/health', (_req, res) => { res.json({ status: 'ok' }); });
  app.get('/metrics', (_req, res) => { res.type('text/plain').send(renderMetrics()); });  // aggregate counters only; expose to the internal network only
  app.get('/ready', async (_req, res) => {
    try { await pool.query('SELECT 1'); res.json({ status: 'ready' }); } catch { res.status(503).json({ status: 'unavailable' }); }
  });

  const v1 = express.Router();
  v1.use('/auth', authRouter);
  v1.use('/public', integrationsPublic);
  v1.use(authenticate);
  v1.use('/contacts/:id/companies', contactCompanies);
  v1.use('/companies/:id/contacts', companyContacts);
  v1.use('/opportunities/:id', oppExtras);
  v1.use('/leads/:id', leadActions);
  v1.use('/contacts/:id/merge', mergeRouter('contact'));
  v1.use('/companies/:id/merge', mergeRouter('company'));
  v1.use('/pipelines', pipelinesRouter);
  v1.use('/analytics', analyticsRouter);
  v1.use('/imports', importsRouter);
  v1.use('/automation', automationRouter);
  v1.use('/integrations', integrationsRouter);
  v1.use('/contacts', recordRouter('contact'));
  v1.use('/companies', recordRouter('company'));
  v1.use('/leads', recordRouter('lead'));
  v1.use('/opportunities', recordRouter('opportunity'));
  v1.use('/activities', activitiesRouter);
  v1.use('/admin', adminRouter);
  app.use('/api/v1', v1);

  app.use((_req, _res, next) => next(new HttpError(404, 'not_found', 'Route not found')));
  app.use(errorHandler);
  return app;
}
