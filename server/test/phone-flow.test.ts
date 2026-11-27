import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterEach, expect, it, vi } from 'vitest';
import { appendReviewAudit, openDatabase, hashPhone, setClock, verifyReviewAudit } from '../src/db.js';
import { dispatchReminders, isWithinCallHoursIst, scheduleDateChangedAlert } from '../src/reminders.js';
import { callRoutes } from '../src/routes/call.js';
import { DEMO_CALLERS, seedDatabase } from '../src/seed.js';
import { createCallService } from '../src/session.js';
import { createTelephony, renderVoiceXml, type TelephonyAdapter } from '../src/telephony.js';
import { encryptContact } from '../src/contacts.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function twilioSig(token: string, url: string, params: Record<string, string>) {
  const payload = url + Object.keys(params).sort().map((k) => k + params[k]).join('');
  return createHmac('sha1', token).update(payload).digest('base64');
}

function carrierStub(): TelephonyAdapter {
  return {
    ...createTelephony(),
    status: () => ({ status: 'configured', provider: 'twilio' }),
    placeReminder: vi.fn<TelephonyAdapter['placeReminder']>().mockResolvedValue({ accepted: true, reason: 'dispatched' }),
    placeMissedCallRingback: vi.fn<TelephonyAdapter['placeMissedCallRingback']>().mockResolvedValue({ accepted: true, reason: 'dispatched' }),
  };
}

it('enforces zero digits, zero Latin letters, and zero slashes across all 11 callers on the phone path', () => {
  vi.stubEnv('LEGAL_AID_DIAL', '');
  const db = openDatabase(':memory:');
  try {
    seedDatabase(db);
    const calls = createCallService(db);
    const intents = [
      'अगली तारीख कब है',
      'पिछली बार क्या हुआ',
      'क्या लाना है',
      'मुझे खुद जाना है',
      'पूरी जानकारी बताओ',
      'कौन सा कोर्ट है',
      'वारंट क्या होता है',
      'case jeetungi',
      'muft vakil chahiye',
      'dhamki mil rahi hai',
      'paise maang rahe hain',
    ];
    for (const caller of DEMO_CALLERS) {
      const line = `phone-${caller.id}`;
      const start = calls.start(line, { phone: true, phoneHash: hashPhone(caller.phone!)! });
      expect(start.text, `start caller ${caller.id}`).not.toMatch(/[0-9०-९A-Za-z/]/u);
      const pinReply = calls.input(line, start.sessionId, 'key', caller.pin);
      expect(pinReply.text, `pin caller ${caller.id}`).not.toMatch(/[0-9०-९A-Za-z/]/u);
      if (pinReply.stage === 'pick') {
        const picked = calls.input(line, start.sessionId, 'key', '1');
        expect(picked.text, `pick caller ${caller.id}`).not.toMatch(/[0-9०-९A-Za-z/]/u);
      }
      for (const query of intents) {
        const turn = calls.input(line, start.sessionId, 'speech', query, 0.92);
        expect(turn.text, `query "${query}" caller ${caller.id}: ${turn.text}`).not.toMatch(/[0-9०-९A-Za-z/]/u);
      }
      const sourceTurn = calls.input(line, start.sessionId, 'key', '6');
      expect(sourceTurn.text, `source caller ${caller.id}`).not.toMatch(/[0-9०-९A-Za-z/]/u);
    }
    // Judgment-date query lead-in
    const c = calls.start('faisla-line', { phone: true });
    calls.input('faisla-line', c.sessionId, 'key', '1234');
    calls.input('faisla-line', c.sessionId, 'key', '1');
    const faisla = calls.input('faisla-line', c.sessionId, 'speech', 'mere case ka faisla kab aayega', 0.95);
    expect(faisla.text).toContain('फ़ैसला अदालत तय करती है');
    expect(faisla.text).not.toMatch(/[0-9०-९A-Za-z/]/u);
  } finally {
    db.close();
  }
});

it('handles signed Twilio inbound flow, Saaras <Record> speech, deletion, lockout, voicemail AMD, and LEGAL_AID_DIAL fallback', async () => {
  vi.stubEnv('TELEPHONY_PROVIDER', 'twilio');
  vi.stubEnv('TELEPHONY_ACCOUNT_ID', 'ACtest123');
  vi.stubEnv('TELEPHONY_API_TOKEN', 'secret-token');
  vi.stubEnv('TELEPHONY_FROM_NUMBER', '+15550001111');
  vi.stubEnv('PUBLIC_BASE_URL', 'https://tareekh.example');
  vi.stubEnv('SARVAM_API_KEY', 'sarvam-test-key');
  vi.stubEnv('PHONE_STT', 'saaras');
  vi.stubEnv('LEGAL_AID_DIAL', '+911123387576');
  const tmpAudio = mkdtempSync(join(tmpdir(), 'tareekh-audio-'));
  vi.stubEnv('AUDIO_CACHE_DIR', tmpAudio);

  const nativeFetch = globalThis.fetch;
  const externalCalls: { url: string; method: string }[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.startsWith('http://127.0.0.1:')) return nativeFetch(input, init);
    const method = (init?.method || 'GET').toUpperCase();
    externalCalls.push({ url, method });
    if (url.startsWith('https://api.twilio.com/') && url.endsWith('.wav') && method === 'GET') {
      return new Response(new Uint8Array(64), { status: 200, headers: { 'Content-Type': 'audio/wav' } });
    }
    if (url.startsWith('https://api.twilio.com/') && url.endsWith('.json') && method === 'DELETE') {
      return new Response(null, { status: 204 });
    }
    if (url === 'https://api.sarvam.ai/speech-to-text') {
      return Response.json({ transcript: 'हमका कब जाय का है' });
    }
    if (url === 'https://api.sarvam.ai/text-to-speech') {
      return Response.json({ audios: [Buffer.from('RIFFtest').toString('base64')] });
    }
    return new Response(null, { status: 404 });
  });

  const db = openDatabase(':memory:');
  seedDatabase(db);
  const adapter = carrierStub();
  const calls = createCallService(db);
  const app = express();
  app.use('/api/call', callRoutes(calls, adapter, db));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const host = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;

  async function postWebhook(pathWithQuery: string, fields: Record<string, string>, forceBadSig = false) {
    const url = 'https://tareekh.example' + pathWithQuery;
    const sig = forceBadSig ? 'invalid-sig' : twilioSig('secret-token', url, fields);
    return nativeFetch(host + pathWithQuery, {
      method: 'POST',
      body: new URLSearchParams(fields),
      headers: { 'X-Twilio-Signature': sig },
    });
  }

  try {
    // Bad signature returns 403
    expect((await postWebhook('/api/call/voice-webhook', { CallSid: 'CA1', From: '+919900004103' }, true)).status).toBe(403);

    // PIN entry uses Gather. Questions after selecting the case use Record.
    const startRes = await postWebhook('/api/call/voice-webhook', { CallSid: 'CA-rec', From: '+919900004101' });
    expect(startRes.status).toBe(200);
    const startXml = await startRes.text();
    expect(startXml).toContain('<Gather input="dtmf speech"');
    const sessionId = startXml.match(/sessionId=([a-f0-9-]+)/i)?.[1]!;
    expect(sessionId).toBeTruthy();

    // Enter PIN, choose Hindi, then choose the first case.
    const languageRes = await postWebhook(`/api/call/voice-webhook?sessionId=${sessionId}`, { CallSid: 'CA-rec', From: '+919900004101', SpeechResult: 'एक दो तीन चार' });
    expect(await languageRes.text()).toContain('For English replies');
    await postWebhook(`/api/call/voice-webhook?sessionId=${sessionId}`, { CallSid: 'CA-rec', From: '+919900004101', Digits: '1' });
    const saved = db.prepare('SELECT data_json FROM call_sessions WHERE id = ?').get(sessionId) as { data_json: string };
    expect(saved.data_json).not.toContain('एक दो तीन चार');
    expect(saved.data_json).not.toContain('lastQuery');
    const pickedRes = await postWebhook(`/api/call/voice-webhook?sessionId=${sessionId}`, { CallSid: 'CA-rec', From: '+919900004101', Digits: '1' });
    const pickedXml = await pickedRes.text();
    expect(pickedXml).toContain('<Record maxLength="8"');
    expect(pickedXml).toContain('<Play>https://tareekh.example/api/audio/');

    // Question step receives Twilio RecordingUrl -> fetches WAV -> calls Saaras STT -> deletes recording -> logs stt_ms
    const recRes = await postWebhook(`/api/call/voice-webhook?sessionId=${sessionId}`, {
      CallSid: 'CA-rec',
      From: '+919900004101',
      RecordingUrl: 'https://api.twilio.com/2010-04-01/Accounts/ACtest123/Recordings/RE123',
    });
    expect(recRes.status).toBe(200);
    expect(externalCalls.some((c) => c.method === 'DELETE' && c.url.includes('RE123.json'))).toBe(true);
    const timing = db.prepare('SELECT intent, answered, stt_ms, logic_ms, tts_ms, latency_ms FROM call_log WHERE session_id = ? ORDER BY id DESC LIMIT 1')
      .get(sessionId) as { intent: string; answered: number; stt_ms: number | null; logic_ms: number | null; tts_ms: number | null; latency_ms: number };
    expect(timing).toMatchObject({ intent: 'next_date', answered: 1 });
    expect(timing.stt_ms).not.toBeNull();
    expect(timing.logic_ms).not.toBeNull();
    expect(timing.tts_ms).not.toBeNull();
    expect(timing.latency_ms + 1).toBeGreaterThanOrEqual(timing.logic_ms! + timing.stt_ms! + timing.tts_ms!);

    // Keys received from Record skip transcription and still delete the recording.
    for (const [digit, intent] of Object.entries({ 1: 'next_date', 2: 'last_order', 3: 'documents', 4: 'attendance', 5: 'summary', 9: 'repeat' })) {
      const req = await postWebhook(`/api/call/voice-webhook?sessionId=${sessionId}`, {
        CallSid: 'CA-rec', From: '+919900004101', Digits: digit,
        RecordingUrl: `https://api.twilio.com/2010-04-01/Accounts/ACtest123/Recordings/REkey${digit}`,
      });
      expect(await req.text()).toContain('<Record');
      expect(db.prepare('SELECT intent, stt_ms FROM call_log WHERE session_id = ? ORDER BY id DESC LIMIT 1').get(sessionId))
        .toEqual({ intent, stt_ms: null });
      expect(externalCalls).toContainEqual({ method: 'DELETE', url: `https://api.twilio.com/2010-04-01/Accounts/ACtest123/Recordings/REkey${digit}.json` });
      expect(externalCalls.some((call) => call.url.endsWith(`REkey${digit}.wav`))).toBe(false);
    }

    // LEGAL_AID_DIAL sets <Dial callerId=... timeout="20" action="/api/call/dial-status..."> and dial-status handles no-answer
    const aidRes = await postWebhook(`/api/call/voice-webhook?sessionId=${sessionId}`, { CallSid: 'CA-rec', From: '+919900004101', Digits: '8' });
    const aidXml = await aidRes.text();
    expect(aidXml).toContain('<Dial callerId="+15550001111" timeout="20" action="/api/call/dial-status');
    expect(aidXml).toContain('+911123387576</Dial>');

    const dialFailRes = await postWebhook(`/api/call/dial-status?sessionId=${sessionId}`, { CallSid: 'CA-rec', DialCallStatus: 'no-answer' });
    expect(dialFailRes.status).toBe(200);
    expect(await dialFailRes.text()).toContain('<Record maxLength="8"');
    vi.stubEnv('LEGAL_AID_DIAL', '15100');
    const localAid = await postWebhook(`/api/call/voice-webhook?sessionId=${sessionId}`, { CallSid: 'CA-rec', Digits: '8' });
    const localAidXml = await localAid.text();
    expect(localAidXml).toContain('<Record');
    expect(localAidXml).not.toContain('<Dial');

    // Voicemail AMD marks reminder failed without speaking or leaking PIN prompt
    const alerts = scheduleDateChangedAlert(db, 6);
    const [alert] = alerts;
    db.prepare("UPDATE reminders SET status = 'sent', attempts = 1, delivery_state = 'pending' WHERE id = ?").run(alert.id);
    const amdRes = await postWebhook(`/api/call/voice-webhook?reminderId=${alert.id}&attempt=1`, {
      CallSid: 'CA-amd',
      Direction: 'outbound-api',
      To: '+919900004105',
      AnsweredBy: 'machine_start',
    });
    expect(await amdRes.text()).toBe('<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>');
    expect(db.prepare('SELECT status, delivery_state FROM reminders WHERE id = ?').get(alert.id)).toEqual({
      status: 'scheduled',
      delivery_state: 'retry',
    });
    expect(db.prepare('SELECT result FROM reminder_attempts WHERE reminder_id = ? AND attempt = 1').get(alert.id))
      .toEqual({ result: 'voicemail' });

    const claimAttempt = db.prepare("UPDATE reminders SET status = 'sent', attempts = ?, delivery_state = 'pending' WHERE id = ?");
    claimAttempt.run(2, alert.id);
    const missed = await postWebhook(`/api/call/reminder-status?reminderId=${alert.id}&attempt=2`, {
      CallSid: 'CA-missed', Direction: 'outbound-api', CallStatus: 'no-answer',
    });
    expect(missed.status).toBe(204);
    expect(db.prepare('SELECT delivery_state FROM reminders WHERE id = ?').get(alert.id)).toEqual({ delivery_state: 'retry' });

    claimAttempt.run(3, alert.id);
    const reminder = await postWebhook(`/api/call/voice-webhook?reminderId=${alert.id}&attempt=3`, {
      CallSid: 'CA-change', Direction: 'outbound-api', To: '+919900004105', AnsweredBy: 'human',
    });
    const reminderSessionId = (await reminder.text()).match(/sessionId=([a-f0-9-]+)/i)?.[1]!;
    const beforePin = db.prepare('SELECT data_json FROM call_sessions WHERE id = ?').get(reminderSessionId) as { data_json: string };
    expect(JSON.parse(beforePin.data_json).lastText).toContain('तारीख़ बदल गई');
    expect(JSON.parse(beforePin.data_json).lastText).not.toMatch(/दिसंबर|मामला/);
    await postWebhook(`/api/call/voice-webhook?sessionId=${reminderSessionId}`, {
      CallSid: 'CA-change', Direction: 'outbound-api', To: '+919900004105', Digits: '5678',
    });
    await postWebhook(`/api/call/voice-webhook?sessionId=${reminderSessionId}`, {
      CallSid: 'CA-change', Direction: 'outbound-api', To: '+919900004105', Digits: '1',
    });
    expect(db.prepare('SELECT intent, answered FROM call_log WHERE session_id = ? ORDER BY id DESC LIMIT 1').get(reminderSessionId))
      .toEqual({ intent: 'next_date', answered: 1 });
    const connected = await postWebhook(`/api/call/reminder-status?reminderId=${alert.id}&attempt=3`, {
      CallSid: 'CA-change', Direction: 'outbound-api', CallStatus: 'completed',
    });
    expect(connected.status).toBe(204);
    expect(db.prepare('SELECT result FROM reminder_attempts WHERE reminder_id = ? ORDER BY attempt').all(alert.id))
      .toEqual([{ result: 'voicemail' }, { result: 'no-answer' }, { result: 'connected' }]);
    expect(db.prepare('SELECT status, delivery_state FROM reminders WHERE id = ?').get(alert.id))
      .toEqual({ status: 'sent', delivery_state: 'connected' });

    // Session persistence in SQLite call_sessions across service restart
    const restartedService = createCallService(db);
    const resumedTurn = restartedService.input('CA-rec', sessionId, 'key', '1');
    expect(resumedTurn.answered).toBe(true);

    const end = await postWebhook(`/api/call/voice-webhook?sessionId=${sessionId}`, { CallSid: 'CA-rec', Digits: '#' });
    expect(await end.text()).toContain('<Hangup/>');
    const hangup = await postWebhook(`/api/call/voice-webhook?sessionId=${sessionId}`, {
      CallSid: 'CA-rec', Digits: 'hangup',
      RecordingUrl: 'https://api.twilio.com/2010-04-01/Accounts/ACtest123/Recordings/REhangup',
    });
    expect(await hangup.text()).toBe('<Response><Hangup/></Response>');
    expect(externalCalls.some((call) => call.method === 'DELETE' && call.url.endsWith('REhangup.json'))).toBe(true);

    const lockFields = { From: '+919900004101' };
    const lockStart = await postWebhook('/api/call/voice-webhook', { ...lockFields, CallSid: 'CA-lock' });
    const lockId = (await lockStart.text()).match(/sessionId=([a-f0-9-]+)/i)?.[1]!;
    for (let attempt = 0; attempt < 3; attempt++) {
      await postWebhook(`/api/call/voice-webhook?sessionId=${lockId}`, { ...lockFields, CallSid: 'CA-lock', Digits: '9999' });
    }
    const redial = await postWebhook('/api/call/voice-webhook', { ...lockFields, CallSid: 'CA-redial' });
    const redialId = (await redial.text()).match(/sessionId=([a-f0-9-]+)/i)?.[1]!;
    const locked = db.prepare('SELECT data_json FROM call_sessions WHERE id = ?').get(redialId) as { data_json: string };
    expect(JSON.parse(locked.data_json).stage).toBe('locked');

    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 16 * 60_000);
    try {
      const expired = await postWebhook(`/api/call/voice-webhook?sessionId=${lockId}`, { ...lockFields, CallSid: 'CA-lock', Digits: '1' });
      expect(await expired.text()).toContain('<Hangup/>');
    } finally {
      clock.mockRestore();
    }

    // 3-strike unheard escalation records callback and ends call
    const esc = restartedService.start('esc-line', { phone: true });
    expect(restartedService.input('esc-line', esc.sessionId, 'silence', '').stage).toBe('pin');
    expect(restartedService.input('esc-line', esc.sessionId, 'silence', '').stage).toBe('pin');
    const ended = restartedService.input('esc-line', esc.sessionId, 'silence', '');
    expect(ended.stage).toBe('ended');
    expect(ended.event).toBe('callback');
  } finally {
    server.close();
    db.close();
    rmSync(tmpAudio, { recursive: true, force: true });
  }
});

it('gates CALL_HOURS=any strictly on DEMO_RESET=1 and configures MachineDetection in Twilio requests', async () => {
  vi.stubEnv('CALL_HOURS', 'any');
  vi.stubEnv('DEMO_RESET', '0');
  expect(isWithinCallHoursIst('2026-11-27T20:00:00.000Z')).toBe(false); // 01:30 IST

  vi.stubEnv('DEMO_RESET', '1');
  expect(isWithinCallHoursIst('2026-11-27T20:00:00.000Z')).toBe(true);

  vi.stubEnv('TELEPHONY_PROVIDER', 'twilio');
  vi.stubEnv('TELEPHONY_ACCOUNT_ID', 'ACtest');
  vi.stubEnv('TELEPHONY_API_TOKEN', 'tok');
  vi.stubEnv('TELEPHONY_FROM_NUMBER', '+15550001111');
  vi.stubEnv('PUBLIC_BASE_URL', 'https://tareekh.example');
  const seenParams: URLSearchParams[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
    seenParams.push(init?.body as URLSearchParams);
    return new Response(JSON.stringify({ sid: 'CA1' }), { status: 201 });
  });
  const adapter = createTelephony();
  await adapter.placeReminder({ reminderId: 7, toPhone: '+919900004101', attempt: 1 });
  expect(seenParams[0].get('MachineDetection')).toBe('Enable');
  expect(seenParams[0].get('Url')).toContain('reminderId=7&attempt=1');

  // Verify dispatchReminders calls placeReminder outside 9-20 IST when CALL_HOURS=any and DEMO_RESET=1
  const db = openDatabase(':memory:');
  try {
    seedDatabase(db);
    vi.stubEnv('PHONE_CONTACT_KEY', 'a'.repeat(64));
    setClock(db, '2026-11-27T16:30:00.000Z'); // 22:00 IST
    db.prepare('DELETE FROM reminders').run();
    db.prepare('UPDATE callers SET phone_contact = ? WHERE id = (SELECT caller_id FROM caller_cases WHERE case_id = 6 LIMIT 1)')
      .run(encryptContact('+919900004105'));
    scheduleDateChangedAlert(db, 6, false);
    expect(await dispatchReminders(db, adapter, () => {})).toBe(1);
    expect(seenParams.at(-1)?.get('To')).toBe('+919900004105');
    expect(db.prepare('SELECT result FROM reminder_attempts').all()).toEqual([{ result: 'pending' }]);
    expect(renderVoiceXml({ sessionId: 'fallback', stage: 'pin', text: 'नमस्ते' })).toContain('voice="Polly.Aditi"');
  } finally {
    db.close();
  }
});

it('recovers misheard PINs, case choices, and Hindi intents from speech alternatives', async () => {
  const db = openDatabase(':memory:');
  seedDatabase(db);
  const calls = createCallService(db);
  const app = express();
  app.use(express.json());
  app.use('/api/call', callRoutes(calls, carrierStub(), db));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const host = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  try {
    const start = await fetch(host + '/api/call/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const { sessionId } = await start.json() as { sessionId: string };

    // Top transcript misheard as text, second alternative has spoken PIN
    const pinRes = await fetch(host + '/api/call/input', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, kind: 'speech', value: 'ek do teen chara', confidence: 0.85, alternatives: ['एक दो तीन चार'] }),
    });
    const pinBody = await pinRes.json() as { stage: string };
    expect(pinBody.stage).toBe('language');
    const chosen = await fetch(host + '/api/call/input', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, kind: 'key', value: '1' }),
    });
    expect(await chosen.json()).toMatchObject({ stage: 'pick', language: 'hi' });

    // Misheard case choice recovered from alternatives
    const pickRes = await fetch(host + '/api/call/input', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, kind: 'speech', value: 'paila', confidence: 0.85, alternatives: ['पहला'] }),
    });
    expect((await pickRes.json() as { stage: string }).stage).toBe('questions');

    // Misheard question recovered from alternatives without LLM call
    const qRes = await fetch(host + '/api/call/input', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, kind: 'speech', value: 'hamar gaon', confidence: 0.85, alternatives: ['हमका कब जाय का है'] }),
    });
    const qBody = await qRes.json() as { intent: string; answered: boolean };
    expect(qBody.intent).toBe('next_date');
    expect(qBody.answered).toBe(true);
  } finally {
    server.close();
    db.close();
  }
});

it('maintains a SHA-256 hash-chained review audit ledger and detects historical tampering', () => {
  const db = openDatabase(':memory:');
  try {
    seedDatabase(db);
    const initial = verifyReviewAudit(db);
    expect(initial.valid).toBe(true);
    expect(initial.entries).toBeGreaterThanOrEqual(12);
    expect(initial.latestHash).toMatch(/^[a-f0-9]{64}$/);

    const hash = appendReviewAudit(db, {
      entityType: 'date_correction',
      entityId: 99,
      caseId: 6,
      reviewer: 'Nisha Singh (demo volunteer)',
      createdAt: '2026-11-27T10:00:00.000Z',
      payload: { hearingDate: '2026-12-04', expiresAt: '2026-12-16T18:30:00.000Z' },
    });
    const after = verifyReviewAudit(db);
    expect(after).toEqual({ valid: true, entries: initial.entries + 1, latestHash: hash });

    db.prepare("UPDATE review_audit SET payload_json = '{\"tampered\":true}' WHERE id = 1").run();
    expect(verifyReviewAudit(db).valid).toBe(false);
  } finally {
    db.close();
  }
});
