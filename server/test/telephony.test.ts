import { createHmac } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterEach, expect, it, vi } from 'vitest';
import { encryptContact } from '../src/contacts.js';
import { openDatabase, setClock } from '../src/db.js';
import { dispatchReminders, recordReminderResult, scheduleDateChangedAlert } from '../src/reminders.js';
import { callRoutes } from '../src/routes/call.js';
import { seedDatabase } from '../src/seed.js';
import { createCallService } from '../src/session.js';
import { createTelephony, type TelephonyAdapter } from '../src/telephony.js';

afterEach(() => vi.unstubAllEnvs());

it('keeps phone dates concise, explains the source on request and preserves borrowed-phone access', () => {
  const db = openDatabase(':memory:');
  try {
    seedDatabase(db);
    const calls = createCallService(db);
    const turn = calls.start('phone-call', { phone: true, phoneHash: 'unknown-phone' });
    expect(calls.input('phone-call', turn.sessionId, 'key', '1234').stage).toBe('pick');
    calls.input('phone-call', turn.sessionId, 'key', '1');
    const date = calls.input('phone-call', turn.sessionId, 'key', '1');
    expect(date.gloss.match(/4 December/g)).toHaveLength(2);
    expect(date.gloss).not.toContain('20 November');
    expect(date.text.split(/\s+/u).length).toBeLessThan(30);
    const source = calls.input('phone-call', turn.sessionId, 'key', '6');
    expect(source.gloss).toContain('20 November');
    const lastOrder = calls.input('phone-call', turn.sessionId, 'key', '2');
    expect(lastOrder.text).toContain('दो दबाइए');
    expect(calls.input('phone-call', turn.sessionId, 'key', '2').text).not.toBe(lastOrder.text);
    expect(db.prepare('SELECT SUM(verified_answer) AS verified FROM call_log').get()).toMatchObject({ verified: 2 });
  } finally {
    db.close();
  }
});

function carrier() {
  const placeReminder = vi.fn<TelephonyAdapter['placeReminder']>().mockResolvedValue({ accepted: true, reason: 'dispatched' });
  const placeMissedCallRingback = vi.fn<TelephonyAdapter['placeMissedCallRingback']>()
    .mockResolvedValue({ accepted: true, reason: 'dispatched' });
  const adapter = {
    ...createTelephony(),
    status: () => ({ status: 'configured', provider: 'twilio' } as const),
    placeReminder,
    placeMissedCallRingback,
  };
  return adapter;
}

it('routes independent reminders to their consented numbers and retries only the failed call', async () => {
  vi.stubEnv('PHONE_CONTACT_KEY', 'a'.repeat(64));
  vi.stubEnv('CLOCK', 'demo');
  const db = openDatabase(':memory:');
  try {
    seedDatabase(db);
    const adapter = carrier();
    const first = '+919000000001';
    const second = '+919000000002';
    db.prepare('UPDATE callers SET phone_contact = ? WHERE id = 1').run(encryptContact(first));
    db.prepare('UPDATE callers SET phone_contact = ? WHERE id = (SELECT caller_id FROM caller_cases WHERE case_id = 6 LIMIT 1)').run(encryptContact(second));
    scheduleDateChangedAlert(db, 1, false);
    scheduleDateChangedAlert(db, 6, false);
    const enqueue = vi.fn();
    await Promise.all([dispatchReminders(db, adapter, enqueue), dispatchReminders(db, adapter, enqueue)]);
    const requests = adapter.placeReminder.mock.calls.map(([request]) => request);
    expect(requests.map((request) => request.toPhone).sort()).toEqual([first, second]);
    const failed = requests.find((request) => request.toPhone === first)!;
    const connected = requests.find((request) => request.toPhone === second)!;
    recordReminderResult(db, connected.reminderId, 1, true);
    recordReminderResult(db, failed.reminderId, 1, false);
    recordReminderResult(db, failed.reminderId, 1, true);
    const row = db.prepare('SELECT status, delivery_state FROM reminders WHERE id = ?');
    expect(row.get(connected.reminderId)).toEqual({ status: 'sent', delivery_state: 'connected' });
    expect(row.get(failed.reminderId)).toEqual({ status: 'scheduled', delivery_state: 'retry' });
    setClock(db, '2026-11-27T06:39:59Z');
    expect(await dispatchReminders(db, adapter, enqueue)).toBe(0);
    setClock(db, '2026-11-27T06:40:00Z');
    expect(await dispatchReminders(db, adapter, enqueue)).toBe(1);
    expect(adapter.placeReminder).toHaveBeenLastCalledWith({ ...failed, attempt: 2 });
    expect(enqueue).not.toHaveBeenCalled();
  } finally {
    db.close();
  }
});

it('validates both voice entry points and dispatches one ringback for a duplicate webhook', async () => {
  vi.stubEnv('TELEPHONY_PROVIDER', 'twilio');
  vi.stubEnv('TELEPHONY_API_TOKEN', 'test-token');
  vi.stubEnv('PUBLIC_BASE_URL', 'https://voice.example');
  const db = openDatabase(':memory:');
  const adapter = carrier();
  const app = express();
  app.use('/api/call', callRoutes(createCallService(db), adapter, db));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  try {
    const host = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
    const fields = { CallSid: 'demo', From: '+919000000001' };
    for (const route of ['voice-webhook', 'missed-call-webhook']) {
      const path = '/api/call/' + route;
      const request = (signature: string) => fetch(host + path, {
        method: 'POST', body: new URLSearchParams(fields), headers: { 'X-Twilio-Signature': signature },
      });
      expect((await request('')).status).toBe(403);
      expect((await request('invalid')).status).toBe(403);
      const signature = createHmac('sha1', 'test-token')
        .update('https://voice.example' + path + 'CallSiddemoFrom+919000000001').digest('base64');
      expect((await request(signature)).status).toBe(200);
      expect((await request(signature)).status).toBe(200);
    }
    expect(adapter.placeMissedCallRingback).toHaveBeenCalledExactlyOnceWith(fields.From);
  } finally {
    server.close();
    db.close();
  }
});
