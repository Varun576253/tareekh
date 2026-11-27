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
  const requests: { evidence: { id: string; text: string }[]; question: string; previousQuestion?: string }[] = [];
  const parts = [
    [{ text: "The defendant's lawyer was absent.", sourceId: '2', quote: "Defendant's counsel absent." }],
    [{ text: "The defendant's lawyer was absent.", sourceId: '2', quote: "Defendant's counsel absent." }],
    [{ text: 'The plaintiff was absent.', sourceId: '2', quote: "Defendant's counsel absent." }],
  ];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
    const body = JSON.parse(String(init?.body));
    requests.push(JSON.parse(body.messages[1].content));
    return Response.json({ choices: [{ message: { content: JSON.stringify({ parts: parts.shift() ?? [] }) } }] });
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
    expect(await input('text', '1234')).toMatchObject({ stage: 'language' });
    await input('key', '2');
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
    expect(requests[1].previousQuestion).toBe(question);
    expect(await input('key', '9')).toMatchObject({ answered: true, intent: 'repeat' });
    expect(await input('text', 'Did the plaintiff appear?')).toMatchObject({ answered: false });
    expect(requests).toHaveLength(3);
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
    expect(dateOnly[0].source.text).toMatch(/^Verified next hearing date/);
    expect(dateOnly[0].source.supportingText).toBeUndefined();
    expect(caseEvidence(db, 5, 'full').some(({ text }) => text.includes('Verified next hearing date'))).toBe(false);
    expect(caseEvidence(db, 7, 'full')).toEqual([]);
  } finally {
    db.close();
  }
});

it('answers the screenshot’s case brief even when Groq misses all or part of it', async () => {
  vi.stubEnv('GROQ_API_KEY', 'test-credential');
  const db = openDatabase(':memory:');
  try {
    seedDatabase(db);
    const calls = createCallService(db);
    const { sessionId } = calls.start('brief', { chooseLanguage: true });
    for (const key of ['1234', '2', '2']) calls.input('brief', sessionId, 'key', key);
    const question = 'Okay, give give me the detailed summary of my case and also when is my next hearing and what all documents do I need to bring before coming to the next hearing.';
    const modelResponse = (parts: object[]) => Response.json({ choices: [{ message: { content: JSON.stringify({ parts }) } }] });
    const request = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(modelResponse([]))
      .mockResolvedValueOnce(modelResponse([
        { text: 'The court partly recorded testimony from PW-1.', sourceId: '2', quote: 'Evidence of PW-1 partly recorded.' },
        { text: 'Your hearing is on 91 December.', sourceId: '1', quote: '10 December 2026' },
      ]));
    const empty = await calls.askCase('brief', sessionId, question, performance.now());
    expect(empty).toMatchObject({ answered: true, caseLabel: 'OS 508/2022' });
    expect(empty?.text).toMatch(/Evidence of PW-1 partly recorded/);
    expect(empty?.text).toMatch(/10 December 2026/);
    expect(empty?.text).toMatch(/does not specify any documents/);
    const submitted = JSON.parse(String(request.mock.calls[0][1]?.body));
    expect(submitted.messages[1].content).toContain('The reviewed order does not specify any documents to bring or file.');
    const partial = await calls.askCase('brief', sessionId, question, performance.now());
    expect(partial?.text).toContain('The court partly recorded testimony from PW-1.');
    expect(partial?.text).toContain('10 December 2026');
    expect(partial?.text).toContain('does not specify any documents');
    expect(partial?.text).not.toContain('91 December');
  } finally {
    db.close();
  }
});
