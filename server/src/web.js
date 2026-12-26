import { createHash, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { METRICS } from './contract.js';

const path = (p) => fileURLToPath(new URL(p, import.meta.url));
const same = (a, b) => {   // constant-time comparison
  const h = (s) => createHash('sha256').update(s).digest();
  return timingSafeEqual(h(a), h(b));
};
const now = () => Math.floor(Date.now() / 1000);

export function createWeb({ cfg, db, core }) {
  const app = express();
  app.disable('x-powered-by');

  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff',
    });
    const [scheme, b64 = ''] = (req.headers.authorization || '').split(' ');
    const text = scheme === 'Basic' ? Buffer.from(b64, 'base64').toString() : '';
    const i = text.indexOf(':');
    const okUser = same(text.slice(0, Math.max(i, 0)), cfg.dashUser);
    const okPass = same(text.slice(i + 1), cfg.dashPassword);
    if (i > 0 && okUser && okPass) { req.user = cfg.dashUser; return next(); }
    res.set('WWW-Authenticate', 'Basic realm="ColdWatch", charset="UTF-8"').status(401).send('Login required');
  });

  const device = (req, res, next) => {
    req.device = String(req.query.device || '');
    if (!db.devices().includes(req.device)) return res.status(404).json({ error: 'Unknown device' });
    next();
  };
  const hours = (req) => Math.min(Math.max(Number(req.query.hours) || 24, 1), 24 * 30);

  app.get('/api/snapshot', (req, res) => res.json(core.snapshot()));

  app.get('/api/history', device, (req, res) => {
    const { metric } = req.query;
    if (!Object.hasOwn(METRICS, metric)) return res.status(400).json({ error: 'Unknown metric' });
    const h = hours(req);
    const bucket = Math.max(10, Math.ceil((h * 3600) / 480 / 10) * 10);   // at most ~480 points per chart
    res.json({ bucket, points: db.history(req.device, metric, now() - h * 3600, bucket) });
  });

  app.get('/api/stats', device, (req, res) => {
    const until = now(), since = until - 24 * 3600;
    const stats = Object.fromEntries(Object.keys(METRICS).map((m) => [m, db.stats(req.device, m, since)]));
    stats.temperatureExposure = db.exposure(req.device, since, until);
    res.json(stats);
  });

  app.get('/api/alerts', device, (req, res) => res.json(db.alerts(req.device)));

  app.get('/api/export.csv', device, (req, res) => {
    res.type('text/csv').attachment(`${req.device.replace('/', '-')}.csv`);
    res.write('measured_utc,received_utc,metric,value\n');
    for (const r of db.raw(req.device, now() - hours(req) * 3600)) {
      res.write(`${new Date(r.ts * 1000).toISOString()},${new Date(r.received * 1000).toISOString()},${r.metric},${r.value}\n`);
    }
    res.end();
  });

  // JSON only: a form on another website cannot send this content type, which blocks CSRF.
  app.post('/api/cooling', express.json({ limit: '1kb' }), async (req, res) => {
    const { device: id, mode } = req.body || {};
    const r = await core.command(String(id), mode, req.user);
    res.status(r.status).json(r.ok ? { ok: true } : { error: r.error });
  });

  // Server-Sent Events: pushes every new reading to the open dashboards.
  app.get('/api/live', (req, res) => {
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    const send = (e) => res.write(`data: ${JSON.stringify(e)}\n\n`);
    const beat = setInterval(() => res.write(': ping\n\n'), 25000);
    core.live.on('push', send);
    req.on('close', () => { clearInterval(beat); core.live.off('push', send); });
  });

  app.get('/chart.js', (req, res) => res.sendFile(path('../node_modules/chart.js/dist/chart.umd.js')));
  app.use(express.static(path('../public')));
  app.use((err, req, res, next) => res.status(err.status || 500).json({ error: 'Bad request' }));
  return app;
}
