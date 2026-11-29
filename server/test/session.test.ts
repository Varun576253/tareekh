import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hashPhone, openDatabase, setClock } from '../src/db.js';
import { extractOrderDrafts } from '../src/extract.js';
import { dispatchDueReminders, scheduleDateChangedAlert } from '../src/reminders.js';
import { readFileSync } from 'node:fs';
import { dateMentioned } from '../src/dates.js';
import { seedDatabase } from '../src/seed.js';
import { createCallService } from '../src/session.js';
import { renderRejectXml, renderVoiceXml, verifyTwilioSignature } from '../src/telephony.js';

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

  it('treats browser 0 confidence as unavailable and accepts repeated case choice during confirmation', () => {
    const first = calls.start('zero-conf', false).sessionId;
    calls.input('zero-conf', first, 'text', '1234');
    expect(calls.input('zero-conf', first, 'speech', 'नंबर 1', 0)).toMatchObject({ stage: 'questions', caseLabel: 'OS 214/2019' });

    const second = calls.start('repeat-case', false).sessionId;
    calls.input('repeat-case', second, 'text', '1234');
    expect(calls.input('repeat-case', second, 'speech', 'नंबर 1', 0.35).text).toContain('मामला नंबर 1');
    expect(calls.input('repeat-case', second, 'speech', 'केस नंबर 1', 0.35)).toMatchObject({ stage: 'questions', caseLabel: 'OS 214/2019' });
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
    expect(advice.text).toContain('NALSA Free Legal Aid Helpline 15100');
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
    expect(court.text).toContain('UPSI010002142019');

    calls.input(line, missed.sessionId, 'key', '1');
    const slow = calls.input(line, missed.sessionId, 'speech', 'धीरे बोलो', 0.92);
    expect(slow).toMatchObject({ intent: 'slower', answered: true, pace: 0.75 });
    expect(slow.gloss).toContain('4 December 2026');

    const helper = calls.start('helper-line', false);
    calls.input('helper-line', helper.sessionId, 'text', '1122');
    expect(calls.input('helper-line', helper.sessionId, 'speech', 'पूरी जानकारी बताओ', 0.95).answered).toBe(false);
    expect(calls.input('helper-line', helper.sessionId, 'speech', 'कौन सा कोर्ट है?', 0.95).answered).toBe(false);
  });

  it('skips the language trap, switches English/Hindi at any point, and replies in Awadhi when addressed in Awadhi', () => {
    const call = calls.start('lang-test', { chooseLanguage: true });
    expect(calls.input('lang-test', call.sessionId, 'text', '1234')).toMatchObject({ stage: 'pick', language: 'hi' });
    expect(calls.input('lang-test', call.sessionId, 'key', '1').stage).toBe('questions');

    const dateTurn = calls.input('lang-test', call.sessionId, 'speech', 'हमका कब जाय का है?', 0.94);
    expect(dateTurn).toMatchObject({ intent: 'next_date', answered: true, language: 'hi' });
    expect(dateTurn.text).toContain('4 दिसंबर 2026');
    expect(dateTurn.text).toContain('बा।');

    const docTurn = calls.input('lang-test', call.sessionId, 'speech', 'कागद का लाए का बा?', 0.94);
    expect(docTurn).toMatchObject({ intent: 'documents', answered: true });
    expect(docTurn.text).toContain('दाखिल करे के बा');

    const enSwitch = calls.input('lang-test', call.sessionId, 'text', 'English');
    expect(enSwitch.language).toBe('en');
    expect(enSwitch.text).toContain('certified copy of khatauni');

    const hiSwitch = calls.input('lang-test', call.sessionId, 'text', 'Hindi');
    expect(hiSwitch.language).toBe('hi');
    expect(hiSwitch.text).toContain('खतौनी की प्रमाणित प्रति दाखिल करनी है');
  });

  it('handles 15100 transfer, safety replies, glossary, and phone-number lockout across CallSids', () => {
    const start = calls.start('sid-1', false);
    const money = calls.input('sid-1', start.sessionId, 'speech', 'paise maang rahe hain', 0.95);
    expect(money.gloss).toContain('paise ya OTP mat dijiye');
    const threat = calls.input('sid-1', start.sessionId, 'speech', 'mujhe dhamki mil rahi hai', 0.95);
    expect(threat.text).toContain('112');

    calls.input('sid-1', start.sessionId, 'text', '1234');
    calls.input('sid-1', start.sessionId, 'key', '1');
    const advice = calls.input('sid-1', start.sessionId, 'speech', 'case jeetungi?', 0.95);
    expect(advice.text).toContain('15100');
    const transfer = calls.input('sid-1', start.sessionId, 'key', '8');
    expect(transfer).toMatchObject({ intent: 'legal_aid', dialNumber: '15100', event: 'transfer_15100' });
    expect(renderVoiceXml(transfer)).not.toContain('<Dial>');

    const s2 = calls.start('sid-2', false);
    calls.input('sid-2', s2.sessionId, 'text', '1234');
    calls.input('sid-2', s2.sessionId, 'key', '1');
    const glossary = calls.input('sid-2', s2.sessionId, 'speech', 'warrant kya hota hai', 0.95);
    expect(glossary).toMatchObject({ intent: 'glossary', answered: true });
    expect(glossary.text).toContain('अपने वकील से पक्का कीजिए।');
    expect(calls.input('sid-2', s2.sessionId, 'speech', 'ji haan', 0.95)).toMatchObject({ intent: 'affirm', answered: true });

    const phoneHash = hashPhone('+919900004101')!;
    const p1 = calls.start('call-a', { phoneHash });
    calls.input('call-a', p1.sessionId, 'text', '9999');
    calls.input('call-a', p1.sessionId, 'text', '9999');
    const p2 = calls.start('call-b', { phoneHash });
    expect(calls.input('call-b', p2.sessionId, 'text', '9999').stage).toBe('locked');
    expect(calls.start('call-c', { phoneHash }).stage).toBe('locked');
  });

  it('creates immediate date_changed alerts, renders Play/Reject XML, validates Twilio signatures, and parses UP orders', () => {
    const alerts = scheduleDateChangedAlert(db, 6);
    expect(alerts.length).toBe(1);
    const changed = calls.start('alert-call', { reminderId: alerts[0].id });
    expect(changed.text).toContain('बदल गई है');
    const xml = renderVoiceXml(changed, '/api/call/voice-webhook', { audioUrl: '/api/audio/123.wav' });
    expect(xml).toContain('<Play>/api/audio/123.wav</Play>');
    expect(renderRejectXml()).toContain('<Reject/>');

    expect(verifyTwilioSignature('secret', 'https://example.com/hook', { CallSid: 'CA1' }, 'bad')).toBe(false);
    const up = extractOrderDrafts('Fixed for PE. Put up on 18.12.2026. Plaintiff to file certified copy of khatauni.');
    expect(up.date?.value).toBe('2026-12-18');
    expect(up.document).toMatchObject({ role: 'plaintiff', action: 'file', certified: true });
    expect(up.direction?.gloss).toContain('Vaadi ke gawaah');
    const hindiOrder = extractOrderDrafts('दिनांक 20.12.2026 को पेश हो।');
    expect(hindiOrder.date?.value).toBe('2026-12-20');
    expect(extractOrderDrafts('दिनांक 12.11.2026। आदेश सुरक्षित।').date).toBeUndefined();
    expect(extractOrderDrafts('Put up on 18.12.2026. Adjourned to 21.12.2026.').date).toBeUndefined();
    const evidence = extractOrderDrafts('Counsel present. Fixed for DE on 21.12.2026.');
    expect(evidence.date?.value).toBe('2026-12-21');
    expect(evidence.direction?.quote).toBe('Fixed for DE on 21.12.2026.');
    const excerpts: { text: string; hearingDate: string | null }[] =
      JSON.parse(readFileSync(new URL('order-excerpts.json', import.meta.url), 'utf8'));
    for (const { text, hearingDate } of excerpts) {
      const draft = extractOrderDrafts(text).date;
      expect(draft?.value ?? null).toBe(hearingDate);
      if (draft) expect(dateMentioned(draft.quote, draft.value)).toBe(true);
    }
  });

  it('stores privacy-safe conversation context on callbacks without leaking PINs', () => {
    const { sessionId } = calls.start('handoff-line', false);
    calls.input('handoff-line', sessionId, 'text', '4567');
    calls.input('handoff-line', sessionId, 'text', 'अगली तारीख़ कब है');
    const cb = calls.input('handoff-line', sessionId, 'key', '0');
    expect(cb.event).toBe('callback');
    const row = db.prepare('SELECT reason, context_json FROM callbacks ORDER BY id DESC LIMIT 1').get() as { reason: string; context_json: string };
    expect(row.reason).toBe('Conflicting records');
    const parsed = JSON.parse(row.context_json) as { role: string; text: string }[];
    expect(parsed.some((turn) => turn.role === 'caller' && turn.text.includes('अगली तारीख़'))).toBe(true);
    expect(parsed.some((turn) => turn.role === 'ai' && turn.text.includes('रिकॉर्ड में अलग-अलग'))).toBe(true);
    expect(row.context_json).not.toContain('4567');
  });

  it('requires read-back confirmation before booking a callback on medium/low-confidence speech', () => {
    const before = (db.prepare('SELECT COUNT(*) AS n FROM callbacks').get() as { n: number }).n;
    const { sessionId } = calls.start('confirm-cb-line', false);
    calls.input('confirm-cb-line', sessionId, 'text', '1234');
    const staged = calls.input('confirm-cb-line', sessionId, 'speech', 'callback', 0.62);
    expect(staged.event).toBeUndefined();
    expect(staged.text).toContain('कॉलबैक');
    expect((db.prepare('SELECT COUNT(*) AS n FROM callbacks').get() as { n: number }).n).toBe(before);

    const cancelled = calls.input('confirm-cb-line', sessionId, 'speech', 'नहीं', 0.9);
    expect(cancelled.event).toBeUndefined();
    expect(cancelled.text).toContain('रद्द');
    expect((db.prepare('SELECT COUNT(*) AS n FROM callbacks').get() as { n: number }).n).toBe(before);

    const stagedAgain = calls.input('confirm-cb-line', sessionId, 'speech', 'callback', 0.65);
    expect(stagedAgain.event).toBeUndefined();
    const confirmed = calls.input('confirm-cb-line', sessionId, 'speech', 'हाँ', 0.92);
    expect(confirmed.event).toBe('callback');
    expect((db.prepare('SELECT COUNT(*) AS n FROM callbacks').get() as { n: number }).n).toBe(before + 1);
  });

  it('reports existing callback status without creating duplicate requests', () => {
    const { sessionId } = calls.start('status-cb-line', false);
    calls.input('status-cb-line', sessionId, 'text', '1234');
    calls.input('status-cb-line', sessionId, 'key', '1');
    calls.input('status-cb-line', sessionId, 'key', '0');
    const countAfterBook = (db.prepare('SELECT COUNT(*) AS n FROM callbacks').get() as { n: number }).n;

    const statusTurn = calls.input('status-cb-line', sessionId, 'text', 'मेरा कॉलबैक कब आएगा');
    expect(statusTurn.answered).toBe(true);
    expect(statusTurn.event).toBeUndefined();
    expect(statusTurn.text).toContain('लंबित');
    expect((db.prepare('SELECT COUNT(*) AS n FROM callbacks').get() as { n: number }).n).toBe(countAfterBook);
  });
});
