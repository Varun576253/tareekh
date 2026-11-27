import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import express from 'express';
import type { ErrorRequestHandler } from 'express';

if (existsSync('.env')) process.loadEnvFile?.('.env');
import { openDatabase } from './db.js';
import { dispatchDueReminders, isWithinCallHoursIst, recordReminderDelivery } from './reminders.js';
import { seedDatabase } from './seed.js';
import { createCallService } from './session.js';
import { createTelephony } from './telephony.js';
import { callRoutes } from './routes/call.js';
import { adminRoutes } from './routes/admin.js';
import { statusRoutes } from './routes/status.js';

if (process.env.NODE_ENV === 'production' && ['', 'tareekh-demo'].includes(process.env.ADMIN_PASSWORD?.trim() ?? '')) {
  throw new Error('Set a non-default ADMIN_PASSWORD before starting Tareekh in production.');
}
const db = openDatabase();
seedDatabase(db);
const calls = createCallService(db);
const telephony = createTelephony();
const app = express();
const site = fileURLToPath(new URL('../../web/dist/', import.meta.url));
app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'microphone=(self), camera=(), geolocation=()',
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  });
  next();
});
app.use('/api', (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});
app.use('/api', express.json({ limit: '32kb' }));
app.use('/api/call', callRoutes(calls, telephony));
app.use('/api/admin', adminRoutes(db, calls, telephony));
app.use('/api', statusRoutes(db, calls, telephony));
app.use('/api', (_req, res) => res.status(404).json({ error: 'Endpoint unavailable.' }));
app.use(express.static(site, { index: false }));
app.get(['/', '/admin'], (_req, res) => res.sendFile(join(site, 'index.html')));

const onError: ErrorRequestHandler = (error, _req, res, next) => {
  if (res.headersSent) return next(error);
  const status = Number(error?.status);
  if (status >= 400 && status < 500) {
    const message = error.type === 'entity.parse.failed' ? 'This request contains invalid JSON.'
      : error.type === 'entity.too.large' ? 'This request is too large.' : error.message;
    res.status(status).json({ error: message });
  } else {
    if (status !== 503) console.error('Request failed:', error?.code || error?.name || 'Error');
    res.status(status === 503 ? 503 : 500).json({ error: 'The service is temporarily unavailable.' });
  }
};
app.use(onError);

const port = Number(process.env.PORT || 8080);
const server = app.listen(port, '0.0.0.0', () => console.log(`Tareekh is ready at http://localhost:${port}`));
const realClockTimer = process.env.CLOCK === 'real' ? setInterval(async () => {
  const due = dispatchDueReminders(db);
  if (!due.length) return;
  calls.enqueue(due);
  const now = new Date().toISOString();
  for (const item of due) {
    const outcome = isWithinCallHoursIst(now)
      ? await telephony.placeReminder({ reminderId: item.id, kind: 'day_before' })
      : { delivered: false, reason: 'stub' as const };
    recordReminderDelivery(db, item.id, outcome.delivered, outcome.delivered ? 'Outbound call dispatched' : `Simulator (${outcome.reason})`);
  }
}, 60_000) : undefined;
function stop() {
  if (realClockTimer) clearInterval(realClockTimer);
  server.close(() => { db.close(); process.exit(0); });
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
