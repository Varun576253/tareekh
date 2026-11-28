import type { AddressInfo } from 'node:net';
import express from 'express';
import type { ErrorRequestHandler } from 'express';
import { expect, it, vi } from 'vitest';
import { nowIso, openDatabase } from '../src/db.js';
import { adminRoutes } from '../src/routes/admin.js';
import { seedDatabase } from '../src/seed.js';
import { createCallService } from '../src/session.js';
import { createTelephony } from '../src/telephony.js';

it('creates a case through the authenticated desk and timestamps live callback requests', async () => {
  vi.stubEnv('CLOCK', '');
  vi.stubEnv('ADMIN_PASSWORD', 'volunteer-test');
  const db = openDatabase(':memory:');
  seedDatabase(db);
  const calls = createCallService(db);
  const app = express();
  app.use(express.json());
  app.use('/admin', adminRoutes(db, calls, createTelephony()));
  const handleError: ErrorRequestHandler = (error, _req, res, _next) => {
    res.status(error.status ?? 500).json({ error: error.message });
  };
  app.use(handleError);
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port + '/admin';
    const post = (path: string, body: object, token?: string) => fetch(url + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: JSON.stringify(body),
    });
    const caseDraft = { caseNo: ' OS  900/2026 ', cnr: 'upst010009002026', court: 'Civil Court', plaintiff: 'Asha', defendant: 'Gulab' };
    expect((await post('/cases', caseDraft)).status).toBe(401);
    const { token } = await (await post('/login', { password: 'volunteer-test' })).json();
    expect((await post('/cases', { ...caseDraft, cnr: 'invalid' }, token)).status).toBe(400);
    const response = await post('/cases', caseDraft, token);
    expect(response.status).toBe(201);
    const { id } = await response.json();
    expect((await post('/cases', { ...caseDraft, caseNo: 'os 900/2026', cnr: '' }, token)).status).toBe(409);
    expect((await post('/cases', { ...caseDraft, caseNo: 'OS 901/2026' }, token)).status).toBe(409);

    function requestHelp(line: string) {
      const { sessionId } = calls.start(line, { chooseLanguage: true });
      calls.input(line, sessionId, 'key', '1234');
      calls.input(line, sessionId, 'text', 'English');
      calls.input(line, sessionId, 'key', '1');
      expect(calls.input(line, sessionId, 'text', 'I would like a callback').event).toBe('callback');
      return sessionId;
    }
    const started = Date.now();
    const firstSession = requestHelp('first');
    calls.input('first', firstSession, 'key', '0');
    requestHelp('second');
    const desk = await (await fetch(url, { headers: { Authorization: 'Bearer ' + token } })).json();
    expect(desk.realClock).toBe(true);
    expect(Math.abs(Date.parse(nowIso(db)) - Date.now())).toBeLessThan(1000);
    const added = desk.cases.find((item: { id: number }) => item.id === id);
    expect(added).toMatchObject({ caseNo: 'OS 900/2026', cnr: 'UPST010009002026' });
    expect(Math.abs(Date.parse(added.createdAt) - started)).toBeLessThan(5000);
    expect(desk.callbacks).toHaveLength(1);
    const callback = desk.callbacks[0];
    expect(callback.context?.some((turn: { role: string; text: string }) => turn.role === 'caller' && turn.text.includes('callback'))).toBe(true);
    expect(JSON.stringify(callback.context)).not.toContain('1234');
    expect(Date.parse(callback.createdAt)).toBeGreaterThanOrEqual(started);
    expect(Date.parse(callback.lastRequestedAt)).toBeGreaterThan(Date.parse(callback.createdAt));
    expect(Date.parse(callback.lastRequestedAt)).toBeLessThanOrEqual(Date.now());

    const txtOrder = await post('/extract-order-file', {
      name: 'order.txt', mimeType: 'text/plain',
      contentBase64: Buffer.from('Put up on 04.12.2026 for PE.').toString('base64'),
    }, token);
    expect(txtOrder.status).toBe(200);
    expect((await txtOrder.json()).text).toBe('Put up on 04.12.2026 for PE.');

    const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Length 44 >>\nstream\nBT (List on 04.12.2026.) ET\nendstream\nendobj\n%%EOF', 'latin1');
    const pdfOrder = await post('/extract-order-file', {
      name: 'order.pdf', mimeType: 'application/pdf', contentBase64: pdfBytes.toString('base64'),
    }, token);
    expect(pdfOrder.status).toBe(200);
    expect((await pdfOrder.json()).text).toContain('List on 04.12.2026.');

    const imgOrder = await post('/extract-order-file', {
      name: 'scan.png', mimeType: 'image/png', contentBase64: Buffer.from('fake-png').toString('base64'),
    }, token);
    expect(imgOrder.status).toBe(400);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    vi.unstubAllEnvs();
  }
});
