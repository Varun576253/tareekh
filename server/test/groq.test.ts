import express from 'express';
import type { AddressInfo } from 'node:net';
import { afterEach, expect, it, vi } from 'vitest';
import { caseEvidence } from '../src/answers.js';
import { openDatabase } from '../src/db.js';
import { callRoutes } from '../src/routes/call.js';
import { seedDatabase } from '../src/seed.js';
import { createCallService } from '../src/session.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it('routes free-form case questions through Groq only after PIN and case selection', async () => {
  vi.stubEnv('GROQ_API_KEY', 'test-credential');
  const db = openDatabase(':memory:');
  seedDatabase(db);
  const calls = createCallService(db);
  const app = express();
  app.use(express.json(), callRoutes(calls));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const url = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const nativeFetch = globalThis.fetch;
  const requests: { evidence: { id: string; text: string }[]; question: string; history: { question: string }[] }[] = [];
  const parts = [
    [{ text: "The defendant's lawyer was absent.", sourceId: '3' }],
    [{ text: "The defendant's lawyer was absent.", sourceId: '3' }],
    [{ text: 'The plaintiff was absent.', sourceId: '3' }],
  ];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
    const body = JSON.parse(String(init?.body));
    requests.push(JSON.parse(body.messages[1].content));
    return Response.json({ choices: [{ message: { content: JSON.stringify({ parts: parts.shift() ?? [], incomplete: false }) } }] });
  });
  const post = async (path: string, body: object) => {
    const response = await nativeFetch(url + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    expect(response.ok).toBe(true);
    return response.json();
  };
  try {
    const { sessionId } = await post('/start', {});
    const input = (kind: string, value: string) => post('/input', { sessionId, kind, value });
    expect(await input('text', '1234')).toMatchObject({ stage: 'pick', language: 'hi' });
    expect(await input('text', 'English')).toMatchObject({ stage: 'pick', language: 'en' });
    await input('key', '1');
    expect(requests).toHaveLength(0);
    const question = "Who was missing from the courtroom?";
    const answer = await input('text', question);
    expect(answer).toMatchObject({
      answered: true, intent: 'record_question', text: "The defendant's lawyer was absent.",
      source: { supportingText: "Defendant's counsel absent." },
    });
    expect(requests[0].evidence.map(({ text }) => text).join(' ')).not.toContain('Both parties present through counsel');
    expect(await input('speech', 'Can you clarify who that was?')).toMatchObject({ answered: true });
    expect(requests[1].history[0].question).toBe(question);
    expect(await input('key', '9')).toMatchObject({ answered: true, intent: 'repeat' });
    expect(await input('text', 'Did the plaintiff appear?')).toMatchObject({ answered: false });
    expect(requests).toHaveLength(4);
    expect(await input('text', 'हिंदी')).toMatchObject({ stage: 'questions', language: 'hi' });
    expect(await input('text', 'English')).toMatchObject({ stage: 'questions', language: 'en' });
    expect(requests).toHaveLength(4);
    const stored = db.prepare('SELECT data_json FROM call_sessions WHERE id = ?').get(sessionId);
    expect(JSON.stringify(stored)).not.toContain(question);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
  }
});

it('keeps conflicting dates and unauthorised details out of Groq evidence', () => {
  const db = openDatabase(':memory:');
  try {
    seedDatabase(db);
    const dateOnly = caseEvidence(db, 1, 'next_date');
    expect(dateOnly).toHaveLength(1);
    expect(dateOnly[0].source?.text).toMatch(/^Verified next hearing date/);
    expect(dateOnly[0].source?.supportingText).toBeUndefined();
    expect(caseEvidence(db, 5, 'full').some(({ text }) => text.includes('Verified next hearing date'))).toBe(false);
    expect(caseEvidence(db, 7, 'full').map(({ kind }) => kind)).toEqual(['case_register']);
  } finally {
    db.close();
  }
});

it('searches older reviewed orders and retries an empty response with the second model', async () => {
  vi.stubEnv('GROQ_API_KEY', 'test-credential');
  const db = openDatabase(':memory:');
  try {
    seedDatabase(db);
    db.prepare("INSERT INTO orders (case_id, order_date, raw_text, verified, reviewer, verified_at, review_expires_at) VALUES (3, '2026-11-19', 'The clerk retained the sealed site map.', 1, 'Volunteer', '2026-11-26T07:30:00.000Z', '2026-12-16T18:30:00.000Z')").run();
    db.prepare("INSERT INTO orders (case_id, order_date, raw_text) VALUES (3, '2026-11-18', 'Draft-only sensitive phrase.')").run();
    const calls = createCallService(db);
    const { sessionId } = calls.start('brief', { chooseLanguage: true });
    calls.input('brief', sessionId, 'key', '1234');
    calls.input('brief', sessionId, 'text', 'English');
    calls.input('brief', sessionId, 'key', '2');

    const models: string[] = [];
    let answerAvailable = true;
    const model = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      const body = JSON.parse(String(init?.body));
      models.push(body.model);
      const { evidence } = JSON.parse(body.messages[1].content) as { evidence: { id: string; text: string }[] };
      const passage = evidence.find(({ text }) => text.includes('sealed site map'));
      expect(passage).toBeDefined();
      expect(evidence.some(({ text }) => text.includes('Draft-only sensitive phrase'))).toBe(false);
      const parts = body.model === 'openai/gpt-oss-20b' && answerAvailable && passage
        ? [{ text: 'The clerk kept the sealed site map.', sourceId: passage.id }] : [];
      return Response.json({ choices: [{ message: { content: JSON.stringify({ parts, incomplete: parts.length === 0 }) } }] });
    });
    const reply = await calls.askCase('brief', sessionId, 'Who kept the site map after court?', performance.now());
    expect(models).toEqual(['qwen/qwen3.8-27b', 'openai/gpt-oss-20b']);
    expect(reply).toMatchObject({
      answered: true, caseLabel: 'OS 508/2022', text: 'The clerk kept the sealed site map.',
      source: { date: '2026-11-19', supportingText: 'The clerk retained the sealed site map.' },
    });
    answerAvailable = false;
    const missing = await calls.askCase('brief', sessionId, 'What was the price of the map?', performance.now());
    expect(missing).toMatchObject({ answered: false, text: expect.stringContaining('could not find') });
    model.mockImplementation(async (_input, init) => {
      const { evidence } = JSON.parse(JSON.parse(String(init?.body)).messages[1].content) as { evidence: { id: string; text: string }[] };
      const abbreviation = evidence.find(({ text }) => text === 'Fixed for PE.');
      const parts = [{ text: 'The court scheduled a preliminary examination.', sourceId: abbreviation?.id }];
      return Response.json({ choices: [{ message: { content: JSON.stringify({ parts, incomplete: false }) } }] });
    });
    const unverified = await calls.askCase('brief', sessionId, 'What is the purpose of the next hearing?', performance.now());
    expect(unverified).toMatchObject({ answered: false, text: expect.stringContaining('could not verify') });
    model.mockImplementation(async (_input, init) => {
      const { evidence } = JSON.parse(JSON.parse(String(init?.body)).messages[1].content) as { evidence: { id: string; text: string }[] };
      const passage = evidence.find(({ text }) => text === 'Fixed for PE.');
      return Response.json({ choices: [{ message: { content: JSON.stringify({
        incomplete: false, parts: [{ text: 'The court scheduled a preliminary examination (PE).', sourceId: passage?.id }],
      }) } }] });
    });
    const shorthanded = await calls.askCase('brief', sessionId, 'What stage did the court list for?', performance.now());
    expect(shorthanded).toMatchObject({ answered: true, text: 'Fixed for PE.' });
    model.mockImplementation(async () => new Response(null, { status: 429 }));
    const unavailable = await calls.askCase('brief', sessionId, 'Who kept the map?', performance.now());
    expect(unavailable).toMatchObject({ answered: false, text: expect.stringContaining('temporarily unavailable') });
  } finally {
    db.close();
  }
});

it('uses Groq whisper-large-v3-turbo for speech-to-text when Sarvam is unset or fails', async () => {
  const { sttStatus, transcribe } = await import('../src/sarvam.js');
  vi.stubEnv('SARVAM_API_KEY', '');
  vi.stubEnv('GROQ_API_KEY', 'test-groq-key');
  expect(sttStatus().status).toBe('configured');

  const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ text: 'अगली तारीख़ कब है?' }));
  const direct = await transcribe(Buffer.from('webm-audio'), 'audio/webm', 4000, 'unknown');
  expect(direct.text).toBe('अगली तारीख़ कब है?');
  expect(String(fetchMock.mock.calls[0]?.[0])).toContain('/openai/v1/audio/transcriptions');

  vi.stubEnv('SARVAM_API_KEY', 'exhausted-sarvam');
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 402 }))
    .mockResolvedValueOnce(Response.json({ text: 'क्या लाना है?' }));
  const fallback = await transcribe(Buffer.from('wav-audio'), 'audio/wav', 4000, 'hi-IN');
  expect(fallback.text).toBe('क्या लाना है?');
  expect(String(fetchMock.mock.calls[2]?.[0])).toContain('/openai/v1/audio/transcriptions');
});
