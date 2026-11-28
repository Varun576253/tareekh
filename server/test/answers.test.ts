import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildAnswer } from '../src/answers.js';
import { openDatabase, setClock, type Db } from '../src/db.js';
import type { AnswerIntent } from '../src/intents.js';
import { dispatchDueReminders, rescheduleCase } from '../src/reminders.js';
import { seedDatabase } from '../src/seed.js';

let db: Db;
beforeAll(() => {
  db = openDatabase(':memory:');
  seedDatabase(db);
});
afterAll(() => db.close());

function ask(caseId: number, intent: AnswerIntent) {
  return buildAnswer(db, { caseId, intent, role: 'plaintiff' });
}

describe('reviewer-verified answers', () => {
  it('keeps the date, weekday, source, last-checked date and expiry together', () => {
    expect(ask(1, 'next_date')).toMatchObject({
      answered: true,
      source: {
        kind: 'order',
        date: '2026-11-20',
        verifiedAt: '2026-11-26T07:30:00.000Z',
        expiresAt: '2026-12-16T18:30:00.000Z',
        supportingText: 'List on 04.12.2026.',
      },
    });
    expect(ask(1, 'next_date').gloss).toContain('4 December 2026, Shukravaar');
    expect(ask(1, 'next_date').gloss).toContain('26 November 2026');
  });

  it('uses the latest reviewed order and preserves the certified-copy requirement', () => {
    expect(ask(1, 'last_order').gloss).toContain('Prativaadi ke vakil haazir nahi the.');
    expect(ask(1, 'last_order').gloss).toContain('Aapko khatauni ki pramanit prati daakhil karni hai.');
    expect(ask(1, 'documents').text).toContain('आपको खतौनी की प्रमाणित प्रति दाखिल करनी है');
    const awadhi = buildAnswer(db, { caseId: 1, intent: 'documents', role: 'plaintiff', dialect: 'awadhi' });
    expect(awadhi.text).toContain('रउआ के खतौनी की प्रमाणित प्रति दाखिल करे के बा');
    expect(buildAnswer(db, { caseId: 1, intent: 'next_date', role: 'plaintiff', dialect: 'awadhi' }).text).toContain('शुक्रवार बा।');
  });

  it('does not turn a plaintiff direction into instructions for the defendant', () => {
    const answer = buildAnswer(db, { caseId: 10, intent: 'documents', role: 'defendant' });
    expect(answer.text).toContain('वादी को');
    expect(answer.text).not.toContain('आपको');
  });

  it('blocks stale, missing and disagreeing dates without attaching a source', () => {
    for (const [caseId, reason] of [[4, 'missing'], [7, 'stale'], [5, 'conflict']] as const) {
      const answer = ask(caseId, 'next_date');
      expect(answer).toMatchObject({ answered: false, reason, gloss: expect.stringMatching(/callback/i) });
      expect(answer.source).toBeUndefined();
      expect(answer.text).not.toMatch(/\d{4}/);
    }
  });

  it('answers the explicit absence of documents and provides safe attendance wording', () => {
    expect(ask(8, 'documents').gloss).toBe('Is record mein kisi kagaz ka zikr nahi hai.');
    expect(ask(1, 'attendance').gloss).toContain('Vakil se pushti karein.');
    expect(ask(9, 'attendance').text).toContain('आपको खुद हाज़िर होना है');
  });

  it('redacts unrelated source text for a date-only helper', () => {
    const restriction = { caseId: 11, role: 'family_helper', scope: 'next_date' } as const;
    const answer = buildAnswer(db, { ...restriction, intent: 'next_date' });
    expect(answer.source?.text).toBe('Verified hearing date: 8 December 2026');
    expect(answer.source?.supportingText).toBeUndefined();
    expect(buildAnswer(db, { ...restriction, intent: 'last_order' })).toMatchObject({ answered: false, reason: 'restricted' });
  });

  it('does not use an older order if a newer one awaits review', () => {
    db.transaction(() => {
      db.prepare("INSERT INTO orders(case_id,order_date,raw_text) VALUES (1,'2026-11-26','Order awaits review.')").run();
      expect(ask(1, 'last_order')).toMatchObject({ answered: false, reason: 'missing' });
      expect(ask(1, 'documents')).toMatchObject({ answered: false, reason: 'missing' });
      expect(ask(1, 'next_date')).toMatchObject({ answered: false, reason: 'missing' });
      db.prepare("DELETE FROM orders WHERE raw_text = 'Order awaits review.'").run();
    })();
  });

  it('uses a reviewed newer order instead of treating historical order dates as live conflicts', () => {
    db.transaction(() => {
      const checked = '2026-11-27T05:00:00.000Z';
      const expires = '2026-12-16T18:30:00.000Z';
      const order = db.prepare('INSERT INTO orders(case_id,order_date,raw_text,verified,reviewer,verified_at,review_expires_at) VALUES (1,?,?,1,?,?,?)')
        .run('2026-11-26', 'List on 07.12.2026.', 'Demo reviewer', checked, expires);
      db.prepare("INSERT INTO facts(case_id,kind,value_json,source_order_id,verified_at,expires_at,status) VALUES (1,'next_date',?,?,?,?,'approved')")
        .run('{"date":"2026-12-07"}', order.lastInsertRowid, checked, expires);
      expect(ask(1, 'next_date').gloss).toContain('7 December 2026');
      db.prepare('DELETE FROM facts WHERE source_order_id = ?').run(order.lastInsertRowid);
      db.prepare('DELETE FROM orders WHERE id = ?').run(order.lastInsertRowid);
    })();
  });

  it('rejects approved facts attached to the wrong case and malformed payloads', () => {
    const mutate = db.prepare("UPDATE facts SET value_json = ?, source_order_id = ? WHERE case_id = 1 AND kind = 'next_date'");
    const original = db.prepare("SELECT value_json,source_order_id FROM facts WHERE case_id = 1 AND kind = 'next_date'")
      .get() as { value_json: string; source_order_id: number };
    const wrong = db.prepare('SELECT id FROM orders WHERE case_id = 2').get() as { id: number };
    db.transaction(() => {
      mutate.run(original.value_json, wrong.id);
      expect(ask(1, 'next_date')).toMatchObject({ answered: false, reason: 'missing' });
      mutate.run('{"date":"2026-11-31"}', original.source_order_id);
      expect(ask(1, 'next_date')).toMatchObject({ answered: false, reason: 'missing' });
      mutate.run('{"date":"2026-12-14"}', original.source_order_id);
      expect(ask(1, 'next_date')).toMatchObject({ answered: false, reason: 'missing' });
      mutate.run(original.value_json, original.source_order_id);
    })();
  });
});

describe('reminders', () => {
  it('reuses a seed database, cancels the replaced date and leaves withdrawn consent suppressed', () => {
    seedDatabase(db);
    expect(db.prepare('SELECT COUNT(*) AS count FROM cases').get()).toEqual({ count: 12 });
    expect(db.prepare('SELECT hearing_date,status FROM reminders WHERE case_id = 6 ORDER BY id').all()).toEqual([
      { hearing_date: '2026-12-05', status: 'cancelled' },
      { hearing_date: '2026-12-06', status: 'scheduled' },
    ]);
    expect(db.prepare('SELECT status FROM reminders WHERE case_id = 12').all()).toEqual([{ status: 'cancelled' }]);
  });

  it('dispatches once, at 18:00 IST, and rechecks consent and expiry before delivery', () => {
    const instant = '2026-12-03T18:00:00+05:30';
    rescheduleCase(db, 1);
    setClock(db, '2026-12-03T17:59:59+05:30');
    expect(dispatchDueReminders(db)).toEqual([]);
    setClock(db, instant);
    expect(dispatchDueReminders(db)).toEqual([{ id: expect.any(Number), callerId: 1, caseId: 1 }]);
    expect(dispatchDueReminders(db)).toEqual([]);
    setClock(db, '2026-12-05T18:00:00+05:30');
    db.prepare('UPDATE callers SET consent_reminders = 0 WHERE id = 5').run();
    expect(dispatchDueReminders(db)).toEqual([]);
    expect(db.prepare('SELECT status FROM reminders WHERE case_id = 6 ORDER BY id DESC LIMIT 1').get())
      .toEqual({ status: 'cancelled' });
  });
});
