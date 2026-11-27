import { decryptContact } from './contacts.js';
import type { TelephonyAdapter } from './telephony.js';
import { getVerifiedNextDate } from './answers.js';
import { nowIso, type Db } from './db.js';
import { indiaDate, reminderTime } from './dates.js';

type Member = { caller_id: number; consent_reminders: number; consent_spoken: number };
type Reminder = {
  id: number;
  caller_id: number;
  case_id: number;
  hearing_date: string;
  scheduled_for: string;
  status: 'scheduled' | 'sent' | 'cancelled';
  kind: string;
  phone_contact: string | null;
};

export function rescheduleCase(db: Db, caseId: number): void {
  db.transaction(() => {
    const now = nowIso(db);
    const next = getVerifiedNextDate(db, caseId, now);
    const hearing = next.ok && next.date > indiaDate(now) ? next.date : '';
    db.prepare(
      "UPDATE reminders SET status = 'cancelled' WHERE case_id = ? AND status = 'scheduled' AND (hearing_date <> ? OR NOT EXISTS"
      + ' (SELECT 1 FROM callers c JOIN caller_cases a ON a.caller_id = c.id'
      + ' WHERE a.case_id = reminders.case_id AND c.id = reminders.caller_id AND c.consent_reminders = 1 AND c.consent_spoken = 1))',
    ).run(caseId, hearing);
    if (!hearing) return;
    const scheduled = reminderTime(hearing);
    const endOfWindow = Date.parse(scheduled) + 2 * 60 * 60_000;
    if (Date.parse(now) >= endOfWindow) {
      db.prepare("UPDATE reminders SET status = 'cancelled' WHERE case_id = ? AND status = 'scheduled'").run(caseId);
      return;
    }
    const members = db.prepare('SELECT a.caller_id,c.consent_reminders,c.consent_spoken FROM caller_cases a'
      + ' JOIN callers c ON c.id = a.caller_id WHERE a.case_id = ?').all(caseId) as Member[];
    const insert = db.prepare("INSERT OR IGNORE INTO reminders(caller_id,case_id,hearing_date,scheduled_for,kind) VALUES (?,?,?,?,'day_before')");
    for (const member of members) {
      if (member.consent_reminders && member.consent_spoken) insert.run(member.caller_id, caseId, hearing, scheduled);
    }
  })();
}

export function scheduleDateChangedAlert(db: Db, caseId: number, dispatch = true): { id: number; callerId: number; caseId: number }[] {
  return db.transaction(() => {
    const now = nowIso(db);
    const next = getVerifiedNextDate(db, caseId, now);
    if (!next.ok || next.date < indiaDate(now)) return [];
    db.prepare("UPDATE reminders SET status = 'cancelled' WHERE case_id = ? AND kind = 'date_changed' AND status = 'scheduled'").run(caseId);
    const members = db.prepare('SELECT a.caller_id,c.consent_reminders,c.consent_spoken FROM caller_cases a'
      + ' JOIN callers c ON c.id = a.caller_id WHERE a.case_id = ?').all(caseId) as Member[];
    const insert = db.prepare("INSERT OR IGNORE INTO reminders(caller_id,case_id,hearing_date,scheduled_for,kind) VALUES (?,?,?,?,'date_changed')");
    for (const member of members) {
      if (member.consent_reminders && member.consent_spoken) insert.run(member.caller_id, caseId, next.date, now);
    }
    return dispatch ? dispatchDueReminders(db) : [];
  })();
}

export function isWithinCallHoursIst(iso: string): boolean {
  if (process.env.CALL_HOURS?.trim().toLowerCase() === 'any' && process.env.DEMO_RESET === '1') return true;
  const ist = new Date(Date.parse(iso) + 330 * 60_000);
  const hour = ist.getUTCHours();
  return hour >= 9 && hour < 20;
}

const retryDelay = 10 * 60_000;

function nextCallTime(after: string) {
  if (isWithinCallHoursIst(after)) return after;
  const date = indiaDate(after);
  const opens = Date.parse(date + 'T09:00:00+05:30');
  return new Date(Date.parse(after) < opens ? opens : opens + 86_400_000).toISOString();
}

export function recordReminderResult(db: Db, reminderId: number, attempt: number, connected: boolean, failure = 'failed') {
  return db.transaction(() => {
    const row = db.prepare(`SELECT caller_id, case_id, hearing_date, kind FROM reminders
      WHERE id = ? AND attempts = ? AND delivery_state = 'pending' AND status = 'sent'`)
      .get(reminderId, attempt) as { caller_id: number; case_id: number; hearing_date: string; kind: string } | undefined;
    if (!row) return;
    const now = nowIso(db);
    db.prepare(`INSERT INTO reminder_attempts (reminder_id, attempt, started_at, result) VALUES (?, ?, ?, ?)
      ON CONFLICT(reminder_id, attempt) DO UPDATE SET result = excluded.result`)
      .run(reminderId, attempt, now, connected ? 'connected' : failure);
    const retryAt = nextCallTime(new Date(Date.parse(now) + retryDelay).toISOString());
    const mayRetry = !connected && attempt < 3
      && (row.kind === 'date_changed' ? indiaDate(retryAt) < row.hearing_date
        || (indiaDate(retryAt) === row.hearing_date && indiaDate(now) === row.hearing_date)
        : indiaDate(retryAt) < row.hearing_date);
    if (mayRetry) {
      db.prepare(`UPDATE reminders SET status = 'scheduled', delivery_state = 'retry',
        delivery_note = 'Call failed; retry scheduled', scheduled_for = ?, sent_at = NULL WHERE id = ?`).run(retryAt, reminderId);
    } else {
      db.prepare('UPDATE reminders SET delivery_state = ?, delivery_note = ?, sent_at = ? WHERE id = ?')
        .run(connected ? 'connected' : 'failed', connected ? 'Carrier confirmed call connected' : 'Outbound call failed',
          connected ? now : null, reminderId);
      if (connected) {
        db.prepare(`UPDATE reminders SET status = 'cancelled', delivery_note = 'Answered via connected call'
          WHERE caller_id = ? AND case_id = ? AND hearing_date = ? AND id <> ? AND status = 'scheduled'`)
          .run(row.caller_id, row.case_id, row.hearing_date, reminderId);
      }
    }
  })();
}

export async function dispatchReminders(db: Db, telephony: TelephonyAdapter, enqueue: (items: DueReminder[]) => void) {
  const live = telephony.status().status === 'configured';
  if (!live) {
    const due = dispatchDueReminders(db);
    enqueue(due);
    return due.length;
  }
  const expired = new Date(Date.parse(nowIso(db)) - 5 * 60_000).toISOString();
  const pending = db.prepare("SELECT id, attempts FROM reminders WHERE delivery_state = 'pending' AND attempted_at < ?")
    .all(expired) as { id: number; attempts: number }[];
  for (const row of pending) recordReminderResult(db, row.id, row.attempts, false, 'timeout');
  const due = dispatchDueReminders(db, true);
  await Promise.all(due.map(async ({ id, toPhone, attempt }) => {
    const result = await telephony.placeReminder({ reminderId: id, toPhone, attempt });
    if (!result.accepted) recordReminderResult(db, id, attempt, false);
  }));
  return due.length;
}

export function rescheduleCaller(db: Db, callerId: number): void {
  const cases = db.prepare('SELECT case_id FROM caller_cases WHERE caller_id = ?').all(callerId) as { case_id: number }[];
  db.transaction(() => {
    for (const linked of cases) rescheduleCase(db, linked.case_id);
  })();
}

export function listReminders(db: Db) {
  return db.prepare('SELECT r.*, c.name AS caller_name, k.case_no FROM reminders r'
    + ' JOIN callers c ON c.id = r.caller_id JOIN cases k ON k.id = r.case_id'
    + " ORDER BY CASE r.status WHEN 'scheduled' THEN 0 WHEN 'sent' THEN 1 ELSE 2 END, r.scheduled_for, r.id").all();
}

type DueReminder = { id: number; callerId: number; caseId: number };
type LiveReminder = DueReminder & { toPhone: string; attempt: number };
export function dispatchDueReminders(db: Db, live?: false): DueReminder[];
export function dispatchDueReminders(db: Db, live: true): LiveReminder[];
export function dispatchDueReminders(db: Db, live = false): (DueReminder | LiveReminder)[] {
  return db.transaction(() => {
    const now = nowIso(db);
    const due = db.prepare(`SELECT r.*, c.phone_contact FROM reminders r JOIN callers c ON c.id = r.caller_id
      WHERE r.status = 'scheduled' AND r.scheduled_for <= ? ORDER BY r.scheduled_for,r.id`).all(now) as Reminder[];
    const access = db.prepare('SELECT 1 FROM callers c JOIN caller_cases a ON a.caller_id = c.id'
      + ' WHERE c.id = ? AND a.case_id = ? AND c.consent_reminders = 1 AND c.consent_spoken = 1');
    const cancel = db.prepare("UPDATE reminders SET status = 'cancelled' WHERE id = ? AND status = 'scheduled'");
    const send = db.prepare("UPDATE reminders SET status = 'sent', sent_at = ? WHERE id = ? AND status = 'scheduled'");
    const claim = db.prepare(`UPDATE reminders SET status = 'sent', sent_at = NULL,
      attempts = attempts + 1, attempted_at = ?, delivery_state = 'pending', delivery_note = 'Awaiting carrier result'
      WHERE id = ? AND status = 'scheduled' RETURNING attempts`);
    const logAttempt = db.prepare("INSERT INTO reminder_attempts (reminder_id, attempt, started_at, result) VALUES (?, ?, ?, 'pending')");
    const sent: (DueReminder | LiveReminder)[] = [];
    for (const reminder of due) {
      const next = getVerifiedNextDate(db, reminder.case_id, now);
      const withinWindow = Date.parse(now) < Date.parse(reminder.scheduled_for) + 2 * 60 * 60_000;
      if (!withinWindow || !next.ok || next.date !== reminder.hearing_date || !access.get(reminder.caller_id, reminder.case_id)) {
        cancel.run(reminder.id);
        continue;
      }
      const item = { id: reminder.id, callerId: reminder.caller_id, caseId: reminder.case_id };
      if (!live) {
        if (send.run(now, reminder.id).changes) sent.push(item);
        continue;
      }
      if (!isWithinCallHoursIst(now)) {
        const deferred = nextCallTime(now);
        if (reminder.kind === 'date_changed' && indiaDate(deferred) <= reminder.hearing_date) {
          db.prepare('UPDATE reminders SET scheduled_for = ? WHERE id = ?').run(deferred, reminder.id);
        } else cancel.run(reminder.id);
        continue;
      }
      const toPhone = decryptContact(reminder.phone_contact);
      if (!toPhone) {
        db.prepare("UPDATE reminders SET status = 'cancelled', delivery_state = 'failed', delivery_note = 'No consented call number is available' WHERE id = ?")
          .run(reminder.id);
        continue;
      }
      const attempt = claim.get(now, reminder.id) as { attempts: number } | undefined;
      if (attempt) {
        logAttempt.run(reminder.id, attempt.attempts, now);
        sent.push({ ...item, toPhone, attempt: attempt.attempts });
      }
    }
    return sent;
  })();
}
