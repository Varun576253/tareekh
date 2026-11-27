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
  sent_at: string | null;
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

export function scheduleDateChangedAlert(db: Db, caseId: number): { id: number; callerId: number; caseId: number }[] {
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
    return dispatchDueReminders(db);
  })();
}

export function isWithinCallHoursIst(iso: string): boolean {
  const ist = new Date(Date.parse(iso) + 330 * 60_000);
  const hour = ist.getUTCHours();
  return hour >= 9 && hour < 20;
}

export function recordReminderDelivery(db: Db, reminderId: number, delivered: boolean, note: string): void {
  db.prepare('UPDATE reminders SET attempts = attempts + 1, delivery_note = ?, sent_at = COALESCE(sent_at, ?) WHERE id = ?')
    .run(note.slice(0, 200), delivered ? nowIso(db) : null, reminderId);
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

export function dispatchDueReminders(db: Db): { id: number; callerId: number; caseId: number }[] {
  return db.transaction(() => {
    const now = nowIso(db);
    const due = db.prepare("SELECT * FROM reminders WHERE status = 'scheduled' AND scheduled_for <= ? ORDER BY scheduled_for,id")
      .all(now) as Reminder[];
    const access = db.prepare('SELECT 1 FROM callers c JOIN caller_cases a ON a.caller_id = c.id'
      + ' WHERE c.id = ? AND a.case_id = ? AND c.consent_reminders = 1 AND c.consent_spoken = 1');
    const cancel = db.prepare("UPDATE reminders SET status = 'cancelled' WHERE id = ? AND status = 'scheduled'");
    const send = db.prepare("UPDATE reminders SET status = 'sent', sent_at = ? WHERE id = ? AND status = 'scheduled'");
    const sent: { id: number; callerId: number; caseId: number }[] = [];
    for (const reminder of due) {
      const next = getVerifiedNextDate(db, reminder.case_id, now);
      const withinWindow = Date.parse(now) < Date.parse(reminder.scheduled_for) + 2 * 60 * 60_000;
      if (!withinWindow || !next.ok || next.date !== reminder.hearing_date || !access.get(reminder.caller_id, reminder.case_id)) {
        cancel.run(reminder.id);
        continue;
      }
      if (send.run(now, reminder.id).changes) {
        sent.push({ id: reminder.id, callerId: reminder.caller_id, caseId: reminder.case_id });
      }
    }
    return sent;
  })();
}
