import { afterEach, expect, it, vi } from 'vitest';
import { openDatabase, setClock } from '../src/db.js';
import { seedDatabase } from '../src/seed.js';
import { selectOpenTopics } from '../src/open-question.js';
import { createCallService } from '../src/session.js';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it('verifies the PIN before exposing a language choice, then answers spoken English in Hindi from the reviewed order', () => {
  const db = openDatabase(':memory:');
  try {
    seedDatabase(db);
    const calls = createCallService(db);
    const line = 'browser';
    const { sessionId } = calls.start(line, { chooseLanguage: true });
    const input = (value: string, kind: 'key' | 'speech' = 'key') => calls.input(line, sessionId, kind, value);
    expect(input('4321').stage).toBe('pin');
    const pinOk = input('1234');
    expect(pinOk).toMatchObject({ stage: 'language', language: 'hi' });
    expect(pinOk.text).toContain('ಕನ್ನಡ');
    expect(pinOk.text).toContain('తెలుగు');
    expect(input('5').stage).toBe('language');
    expect(input('1')).toMatchObject({ stage: 'pick', language: 'hi' });
    expect(input('1').stage).toBe('questions');
    const query = 'Was the other side’s lawyer there?';
    const result = input(query, 'speech');
    expect(result).toMatchObject({
      language: 'hi', intent: 'record_question', answered: true,
      text: 'प्रतिवादी के वकील हाज़िर नहीं थे।',
      source: { supportingText: "Defendant's counsel absent." },
    });
    expect(input('9').text).toBe(result.text);
    expect(input('When is the opposing lawyer coming?', 'speech').answered).toBe(false);
    expect(JSON.stringify(db.prepare('SELECT data_json FROM call_sessions WHERE id = ?').get(sessionId))).not.toContain(query);
    setClock(db, '2027-01-12T04:00:00.000Z');
    expect(input(query, 'speech').answered).toBe(false);
  } finally {
    db.close();
  }
});

it('delivers English replies to Hindi speech, combines record facts, and handles a question with no evidence', () => {
  const db = openDatabase(':memory:');
  try {
    seedDatabase(db);
    const calls = createCallService(db);
    const line = 'english-browser';
    const { sessionId } = calls.start(line, { chooseLanguage: true });
    const input = (value: string, kind: 'key' | 'text' | 'speech' = 'key') => calls.input(line, sessionId, kind, value);
    input('1234');
    expect(input('English', 'text')).toMatchObject({ stage: 'pick', language: 'en' });
    input('1');
    expect(input('अगली तारीख कब है?', 'speech').text).toContain('Your next hearing is on 4 December 2026');
    const compound = input('When should I go back to court and what paperwork should I file?', 'text');
    expect(compound).toMatchObject({ answered: true, intent: 'record_question', language: 'en' });
    expect(compound.text).toContain('4 December 2026');
    expect(compound.text).toContain('certified copy of khatauni');
    expect(input('When was the record checked?', 'text').text).toContain('was checked on');
    expect(input('What is the weather tomorrow?', 'text')).toMatchObject({ answered: false, language: 'en' });
    expect(input('Will I win the case?', 'text').text).toContain('Ask your lawyer');
  } finally {
    db.close();
  }
});

it('validates model-selected fields and respects the date-only access scope', async () => {
  vi.stubEnv('SARVAM_API_KEY', 'test-key');
  vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({
    choices: [{ message: { content: JSON.stringify({ topics: ['documents', 'next_date', 'next_date', 'unapproved'] }) } }],
  }));
  expect(await selectOpenTopics('When is my appearance?', true)).toEqual(['next_date']);
  const db = openDatabase(':memory:');
  try {
    seedDatabase(db);
    const calls = createCallService(db);
    const line = 'helper';
    const { sessionId } = calls.start(line, { chooseLanguage: true });
    calls.input(line, sessionId, 'key', '1122');
    calls.input(line, sessionId, 'key', '2');
    const date = calls.input(line, sessionId, 'text', 'What is the time frame?', undefined, undefined, undefined, undefined, ['next_date']);
    expect(date).toMatchObject({ answered: true, source: { text: expect.stringMatching(/^Verified hearing date:/) } });
    expect(date.source?.supportingText).toBeUndefined();
    const direction = calls.input(line, sessionId, 'text', 'Was the other side’s lawyer there?');
    expect(direction.answered).toBe(false);
    expect(direction.source).toBeUndefined();
  } finally {
    db.close();
  }
});

it('supports Kannada and Telugu post-PIN language selection and grounded replies', () => {
  const db = openDatabase(':memory:');
  try {
    seedDatabase(db);
    const calls = createCallService(db);

    const knSession = calls.start('kn-browser', { chooseLanguage: true }).sessionId;
    const knInput = (value: string, kind: 'key' | 'text' | 'speech' = 'key') => calls.input('kn-browser', knSession, kind, value);
    knInput('1234');
    expect(knInput('3')).toMatchObject({ stage: 'pick', language: 'kn' });
    knInput('1');
    expect(knInput('ಮುಂದಿನ ದಿನಾಂಕ ಯಾವಾಗ?', 'speech')).toMatchObject({
      language: 'kn',
      answered: true,
      intent: 'next_date',
      text: expect.stringContaining('4 ಡಿಸೆಂಬರ್ 2026'),
    });
    expect(knInput('Which court is my case in?', 'text')).toMatchObject({
      language: 'kn',
      answered: true,
      intent: 'court_info',
      text: expect.stringMatching(/[\u0C80-\u0CFF]/),
    });

    const teSession = calls.start('te-browser', { chooseLanguage: true }).sessionId;
    const teInput = (value: string, kind: 'key' | 'text' | 'speech' = 'key') => calls.input('te-browser', teSession, kind, value);
    teInput('1234');
    expect(teInput('తెలుగు', 'text')).toMatchObject({ stage: 'pick', language: 'te' });
    teInput('1');
    const teNext = teInput('తదుపరి విచారణ తేదీ ఎప్పుడు?', 'speech');
    expect(teNext).toMatchObject({
      language: 'te',
      answered: true,
      intent: 'next_date',
      confirmableDate: true,
      text: expect.stringContaining('4 డిసెంబర్ 2026'),
    });
    const confirmed = teInput('7');
    expect(confirmed).toMatchObject({
      language: 'te',
      answered: true,
      intent: 'confirm_date',
      dateConfirmed: true,
      confirmableDate: false,
      text: expect.stringMatching(/[\u0C00-\u0C7F]/),
    });
    const reminderRow = db.prepare('SELECT confirmed_at FROM reminders WHERE caller_id = 1 AND case_id = 1').get() as { confirmed_at: string | null } | undefined;
    expect(reminderRow?.confirmed_at).toBeTruthy();
    expect(teInput('What should I bring to court?', 'text')).toMatchObject({
      language: 'te',
      answered: true,
      text: expect.stringMatching(/[\u0C00-\u0C7F]/),
    });
  } finally {
    db.close();
  }
});
