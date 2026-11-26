import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, setClock } from '../src/db.js';
import { dispatchDueReminders } from '../src/reminders.js';
import { seedDatabase } from '../src/seed.js';
import { createCallService } from '../src/session.js';
import { renderVoiceXml } from '../src/telephony.js';

let db: ReturnType<typeof openDatabase>;
let calls: ReturnType<typeof createCallService>;
const line = 'test';

beforeEach(() => {
  db = openDatabase(':memory:');
  seedDatabase(db);
  calls = createCallService(db);
});
afterEach(() => db.close());

describe('call turns', () => {
  it('authenticates spoken digits and exposes only cases linked to that PIN', () => {
    const welcome = calls.start(line, false);
    expect(welcome.stage).toBe('pin');
    expect(welcome.cases).toBeUndefined();
    const pin = calls.input(line, welcome.sessionId, 'speech', 'एक दो तीन चार', 0.96);
    expect(pin.cases?.map(({ label }) => label)).toEqual(['OS 214/2019', 'OS 508/2022']);
    const choice = calls.input(line, welcome.sessionId, 'speech', 'पहला मामला', 0.9);
    expect(choice.stage).toBe('questions');
    expect(choice.text).toContain('OS 214/2019');
    expect(() => calls.input('other line', welcome.sessionId, 'key', '1')).toThrow('expired');
  });

  it('uses the full keypad PIN and refuses a third wrong PIN across new calls', () => {
    const first = calls.start(line, false);
    for (const digit of '000') expect(calls.input(line, first.sessionId, 'key', digit).text).toBe('');
    expect(calls.input(line, first.sessionId, 'key', '0').stage).toBe('pin');
    const second = calls.start(line, false);
    calls.input(line, second.sessionId, 'text', '0000');
    expect(calls.input(line, second.sessionId, 'text', '0000').stage).toBe('locked');
    const third = calls.start(line, false);
    expect(third.stage).toBe('locked');
    expect(calls.input(line, third.sessionId, 'key', '0').event).toBe('callback');
    expect(db.prepare('SELECT caller_id, case_id FROM callbacks').get()).toEqual({ caller_id: null, case_id: null });
  });

  it('clarifies low-confidence intent before releasing a date', () => {
    const { sessionId } = calls.start(line, false);
    calls.input(line, sessionId, 'text', '1234');
    calls.input(line, sessionId, 'key', '1');
    const uncertain = calls.input(line, sessionId, 'speech', 'अगली तारीख', 0.35);
    expect(uncertain.source).toBeUndefined();
    expect(uncertain.text).toContain('क्या आपने');
    const accepted = calls.input(line, sessionId, 'speech', 'हाँ', 0.91);
    expect(accepted.source?.kind).toBe('order');
    expect(accepted.gloss).toContain('4 December 2026, Shukravaar');
    expect(calls.input(line, sessionId, 'key', '9')).toMatchObject({ intent: 'repeat', answered: true });
    expect(calls.input(line, sessionId, 'key', '#').stage).toBe('ended');
  });

  it('preserves the helper limit in the voice answer and the source panel', () => {
    const { sessionId } = calls.start(line, false);
    calls.input(line, sessionId, 'text', '1122');
    const date = calls.input(line, sessionId, 'key', '1');
    expect(date.source?.text).toContain('Verified hearing date');
    expect(JSON.stringify(date)).not.toContain('khatauni');
    const documents = calls.input(line, sessionId, 'key', '3');
    expect(documents.answered).toBe(false);
    expect(documents.source).toBeUndefined();
  });

  it('opens a reminder without details and rechecks consent on authentication', () => {
    setClock(db, '2026-12-03T12:30:00.000Z');
    const due = dispatchDueReminders(db);
    calls.enqueue(due);
    const reminder = calls.start(line, true);
    expect(reminder).toMatchObject({ stage: 'pin', event: 'reminder' });
    expect(reminder.text).not.toContain('दिसंबर');
    db.prepare('UPDATE callers SET consent_reminders = 0 WHERE id = 1').run();
    expect(calls.input(line, reminder.sessionId, 'text', '1234').source).toBeUndefined();
  });

  it('revalidates active consent and lets a deleted caller leave a generic request', () => {
    const { sessionId } = calls.start(line, false);
    calls.input(line, sessionId, 'text', '1234');
    calls.input(line, sessionId, 'key', '1');
    expect(calls.input(line, sessionId, 'key', '1').answered).toBe(true);
    db.prepare('DELETE FROM callers WHERE id = 1').run();
    expect(calls.input(line, sessionId, 'key', '9').source).toBeUndefined();
    expect(calls.input(line, sessionId, 'key', '0').event).toBe('callback');
    expect(db.prepare('SELECT caller_id, case_id FROM callbacks').get()).toEqual({ caller_id: null, case_id: null });
  });

  it('shares the saved legal-aid contact on advice queries and answers menu requests', () => {
    const { sessionId } = calls.start(line, false);
    calls.input(line, sessionId, 'text', '1234');
    calls.input(line, sessionId, 'key', '1');
    const menu = calls.input(line, sessionId, 'speech', 'क्या पूछ सकते हैं?', 0.9);
    expect(menu).toMatchObject({ intent: 'menu', answered: true });
    const advice = calls.input(line, sessionId, 'speech', 'case jeetungi?', 0.9);
    expect(advice).toMatchObject({ intent: 'advice', answered: false });
    expect(advice.text).toContain('Sitapur DLSA Legal Aid Desk');
  });

  it('renders valid Hindi IVR VoiceXML for active and ended turns', () => {
    const start = calls.start(line, false);
    const gatherXml = renderVoiceXml(start);
    expect(gatherXml).toContain('<Gather input="dtmf speech" language="hi-IN"');
    expect(gatherXml).toContain('numDigits="4"');
    const ended = calls.input(line, start.sessionId, 'key', '#');
    expect(renderVoiceXml(ended)).toContain('<Hangup/>');
  });

  it('supports missed-call ringback, full summary, court info, slower pacing, and helper restrictions', () => {
    const missed = calls.start(line, { missedCall: true });
    expect(missed).toMatchObject({ stage: 'pin', event: 'missed_call' });
    expect(missed.text).toContain('मिस्ड कॉल');
    calls.input(line, missed.sessionId, 'text', '1234');
    const picked = calls.input(line, missed.sessionId, 'key', '1');
    expect(picked).toMatchObject({ caseLabel: 'OS 214/2019', court: 'Civil Judge (Sr. Div.), Sitapur' });

    const summary = calls.input(line, missed.sessionId, 'speech', 'पूरी जानकारी बताओ', 0.92);
    expect(summary).toMatchObject({ intent: 'summary', answered: true });
    expect(summary.gloss).toContain('4 December 2026');
    expect(summary.gloss).toContain('khatauni');

    const slowSummary = calls.input(line, missed.sessionId, 'speech', 'धीरे बोलो', 0.92);
    expect(slowSummary).toMatchObject({ intent: 'slower', answered: true, pace: 0.75 });
    expect(slowSummary.gloss).toContain('4 December 2026');
    expect(slowSummary.gloss).toContain('khatauni');

    const court = calls.input(line, missed.sessionId, 'speech', 'कौन सा कोर्ट है?', 0.92);
    expect(court).toMatchObject({ intent: 'court_info', answered: true });
    expect(court.text).toContain('Civil Judge (Sr. Div.), Sitapur');

    calls.input(line, missed.sessionId, 'key', '1');
    const slow = calls.input(line, missed.sessionId, 'speech', 'धीरे बोलो', 0.92);
    expect(slow).toMatchObject({ intent: 'slower', answered: true, pace: 0.75 });
    expect(slow.gloss).toContain('4 December 2026');

    const helper = calls.start('helper-line', false);
    calls.input('helper-line', helper.sessionId, 'text', '1122');
    expect(calls.input('helper-line', helper.sessionId, 'speech', 'पूरी जानकारी बताओ', 0.95).answered).toBe(false);
    expect(calls.input('helper-line', helper.sessionId, 'speech', 'कौन सा कोर्ट है?', 0.95).answered).toBe(false);
  });
});
