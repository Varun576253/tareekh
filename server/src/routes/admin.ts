import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { seedDatabase } from '../seed.js';
import { DEMO_START } from '../db.js';
import { decryptContact, encryptContact } from '../contacts.js';
import { appendReviewAudit, hashPhone, hashPin, normalizePhone, nowIso, setClock, usesDemoClock, verifyPin, verifyReviewAudit } from '../db.js';
import type { Db, FactKind, FactValue } from '../db.js';
import { dateMentioned, indiaDate, parseDate } from '../dates.js';
import { extractOrderDrafts, extractOrderUpload } from '../extract.js';
import { dispatchReminders, listReminders, rescheduleCaller, rescheduleCase, scheduleDateChangedAlert } from '../reminders.js';
import type { CallService } from '../session.js';
import type { TelephonyAdapter } from '../telephony.js';
import { callerLine } from './call.js';

class AdminError extends Error {
  constructor(public readonly status: number, message: string) { super(message); }
}

function check(condition: unknown, message: string, status = 400): asserts condition {
  if (!condition) throw new AdminError(status, message);
}

function clean(value: unknown, limit: number, label: string): string {
  check(typeof value === 'string' && value.trim() && value.trim().length <= limit, `Enter ${label} (up to ${limit} characters).`);
  return value.trim();
}

function id(value: unknown) {
  check(typeof value === 'number' || typeof value === 'string', 'Invalid record ID.');
  const result = Number(value);
  check(Number.isSafeInteger(result) && result > 0, 'Invalid record ID.');
  return result;
}

function date(value: unknown, label: string) {
  const result = typeof value === 'string' ? parseDate(value) : null;
  check(result, `Enter a valid ${label}.`);
  return result;
}

function timestamp(value: unknown, label: string) {
  check(typeof value === 'string', `Enter a valid ${label}.`);
  const day = parseDate(value);
  const local = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?$/;
  const zoned = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;
  check(day || (parseDate(value.slice(0, 10)) && (local.test(value) || zoned.test(value))), `Enter a valid ${label}.`);
  const subject = day ? day + 'T23:59:59+05:30' : local.test(value) ? value + '+05:30' : value;
  const result = new Date(subject);
  check(Number.isFinite(result.getTime()), `Enter a valid ${label}.`);
  return result.toISOString();
}

function factValue(kind: FactKind, value: Record<string, unknown>): FactValue {
  check(value && typeof value === 'object' && !Array.isArray(value), 'Enter the reviewed fact.');
  if (kind === 'next_date') return { date: date(value.date, 'hearing date') };
  if (kind === 'direction') return { text: clean(value.text, 500, 'a Hindi direction'), gloss: clean(value.gloss, 500, 'its reviewer gloss') };
  if (value.none === true) return { none: true };
  if (kind === 'attendance') {
    check(value.personal === true, 'Choose an attendance direction or mark it absent.');
    return { personal: true };
  }
  const { certified, action } = value;
  check(typeof certified === 'boolean' && (action === 'file' || action === 'bring'), 'Choose a document action and copy type.');
  return { name: clean(value.name, 150, 'the Hindi document name'), gloss: clean(value.gloss, 150, 'its reviewer gloss'), certified, action };
}

function digest(input: string) { return createHash('sha256').update(input).digest(); }
const roles = ['plaintiff', 'defendant', 'family_helper'];
const factKinds = ['next_date', 'direction', 'document', 'attendance'];

export function adminRoutes(db: Db, calls: CallService, telephony: TelephonyAdapter) {
  const router = Router();
  const password = digest(process.env.ADMIN_PASSWORD || 'tareekh-demo');
  const auth = new Map<string, { line: string; expiry: number }>();
  const failures = new Map<string, { count: number; expiry: number }>();

  router.post('/login', (req, res) => {
    const now = Date.now();
    for (const [key, entry] of failures) if (entry.expiry <= now) failures.delete(key);
    for (const [key, entry] of auth) if (entry.expiry <= now) auth.delete(key);
    const line = callerLine(req);
    const attempt = failures.get(line);
    check((attempt?.count ?? 0) < 8, 'Too many attempts. Try again in one minute.', 429);
    const input = req.body?.password;
    if (typeof input !== 'string' || input.length > 256 || !timingSafeEqual(digest(input), password)) {
      failures.set(line, { count: (attempt?.count ?? 0) + 1, expiry: now + 60_000 });
      throw new AdminError(401, 'The volunteer password did not match.');
    }
    failures.delete(line);
    check(auth.size < 1000, 'Volunteer sign-in is busy. Try again shortly.', 503);
    const token = randomUUID();
    auth.set(token, { line, expiry: now + 2 * 60 * 60_000 });
    res.json({ token });
  });

  router.use((req, _res, next) => {
    const token = req.get('authorization')?.match(/^Bearer ([a-f\d-]+)$/i)?.[1] ?? '';
    const session = auth.get(token);
    check(session && session.line === callerLine(req) && session.expiry > Date.now(), 'Sign in as a volunteer to continue.', 401);
    next();
  });

  router.post('/logout', (req, res) => {
    const token = req.get('authorization')?.match(/^Bearer ([a-f\d-]+)$/i)?.[1] ?? '';
    if (token) auth.delete(token);
    res.json({ ok: true });
  });

  const canReset = () => process.env.DEMO_RESET === '1' && usesDemoClock()
    && telephony.status().status === 'unconfigured';

  router.post('/reset', (_req, res) => {
    check(canReset(), 'The synthetic reset is unavailable.', 403);
    db.transaction(() => {
      db.exec(`DELETE FROM review_audit; DELETE FROM call_sessions; DELETE FROM call_log; DELETE FROM callbacks; DELETE FROM reminders; DELETE FROM caller_cases;
        DELETE FROM facts; DELETE FROM orders; DELETE FROM case_metadata; DELETE FROM callers; DELETE FROM cases;
        DELETE FROM settings WHERE key = 'seeded';`);
      setClock(db, DEMO_START);
      seedDatabase(db);
    })();
    calls.reset();
    res.json({ ok: true });
  });

  router.get('/', (_req, res) => {
    const callers = db.prepare(`SELECT id, name, phone_masked AS phoneMasked, shared_phone AS sharedPhone,
      consent_spoken AS consentSpoken, consent_reminders AS consentReminders, consent_alternative AS consentAlternative,
      lawyer_contact AS lawyerContact
      FROM callers ORDER BY id`).all() as Record<string, unknown>[];
    const findLinks = db.prepare('SELECT case_id AS caseId, role FROM caller_cases WHERE caller_id = ? ORDER BY case_id');
    const summary = db.prepare(`SELECT COUNT(*) AS totalTurns, COALESCE(SUM(answered), 0) AS answeredTurns,
      COALESCE(SUM(needed_repeat), 0) AS repeatTurns FROM call_log`).get() as {
      totalTurns: number; answeredTurns: number; repeatTurns: number;
    };
    const byIntent = db.prepare(`SELECT intent, COUNT(*) AS count, COALESCE(SUM(answered), 0) AS answered
      FROM call_log GROUP BY intent ORDER BY count DESC, intent ASC`).all() as {
      intent: string; count: number; answered: number;
    }[];
    const reminderStats = db.prepare(`SELECT
      COUNT(CASE WHEN delivery_state IN ('connected', 'failed') AND attempts > 0 THEN 1 END) AS totalActive,
      COUNT(CASE WHEN delivery_state = 'connected' THEN 1 END) AS totalSent
      FROM reminders`).get() as { totalActive: number | null; totalSent: number | null };
    const verified = db.prepare('SELECT COUNT(verified_answer) AS questions, SUM(verified_answer) AS grounded FROM call_log')
      .get() as { questions: number; grounded: number | null };
    const medianOf = (col: 'latency_ms' | 'stt_ms' | 'logic_ms' | 'tts_ms') => {
      const row = db.prepare(`SELECT AVG(${col}) AS median FROM (
        SELECT ${col} FROM call_log WHERE ${col} IS NOT NULL ORDER BY ${col}
        LIMIT 2 - (SELECT COUNT(${col}) % 2 FROM call_log)
        OFFSET (SELECT MAX(0, (COUNT(${col}) - 1) / 2) FROM call_log)
      )`).get() as { median: number | null };
      return row.median === null ? null : Math.round(row.median);
    };
    const callbackCount = (db.prepare('SELECT COUNT(*) AS count FROM callbacks').get() as { count: number }).count;
    const totalSessions = (db.prepare('SELECT COUNT(DISTINCT session_id) AS count FROM call_log').get() as { count: number }).count;
    const attemptHistory = db.prepare('SELECT attempt, started_at AS startedAt, result FROM reminder_attempts WHERE reminder_id = ? ORDER BY attempt');
    res.json({
      clock: nowIso(db),
      canReset: canReset(),
      realClock: !usesDemoClock(),
      usingDefaultPassword: (process.env.ADMIN_PASSWORD || 'tareekh-demo') === 'tareekh-demo',
      cases: db.prepare('SELECT id, case_no AS caseNo, cnr, court, created_at AS createdAt, plaintiff || \' v. \' || defendant AS parties FROM cases ORDER BY id').all(),
      callers: callers.map((caller) => ({
        ...caller, sharedPhone: !!caller.sharedPhone, consentSpoken: !!caller.consentSpoken,
        consentReminders: !!caller.consentReminders, consentAlternative: !!caller.consentAlternative,
        lawyerContact: typeof caller.lawyerContact === 'string' ? caller.lawyerContact : undefined,
        links: findLinks.all(caller.id),
      })),
      orders: db.prepare(`SELECT id, case_id AS caseId, order_date AS orderDate, raw_text AS rawText,
        verified, reviewer, verified_at AS verifiedAt, review_expires_at AS expiresAt
        FROM orders ORDER BY order_date DESC, id DESC`).all(),
      facts: db.prepare(`SELECT id, case_id AS caseId, source_order_id AS sourceOrderId, source_metadata_id AS sourceMetadataId,
        kind, value_json AS value, party_role AS role, status, supporting_text AS supportingText,
        superseded_at AS supersededAt FROM facts ORDER BY id DESC`).all().map((fact) => {
        const row = fact as Record<string, unknown>;
        return { ...row, value: JSON.parse(String(row.value)) };
      }),
      reminders: (listReminders(db) as {
        id: number; caller_id: number; case_id: number; caller_name: string; case_no: string;
        hearing_date: string; scheduled_for: string; kind: string; status: string; attempts: number; delivery_note: string | null; confirmed_at: string | null;
      }[]).map((row) => ({
        id: row.id, callerId: row.caller_id, caseId: row.case_id, callerName: row.caller_name, caseNo: row.case_no,
        hearingDate: row.hearing_date, scheduledFor: row.scheduled_for, kind: row.kind, status: row.status,
        attempts: row.attempts, deliveryNote: row.delivery_note ?? undefined, confirmedAt: row.confirmed_at ?? undefined,
        attemptHistory: attemptHistory.all(row.id),
      })),
      callbacks: (db.prepare(`SELECT a.id, a.caller_id AS callerId, a.case_id AS caseId, c.name AS callerName, k.case_no AS caseNo,
        a.reason, a.created_at AS createdAt, COALESCE(a.last_requested_at, a.created_at) AS lastRequestedAt, a.status, a.context_json AS contextJson
        FROM callbacks a LEFT JOIN callers c ON c.id = a.caller_id
        LEFT JOIN cases k ON k.id = a.case_id ORDER BY lastRequestedAt DESC, a.id DESC`).all() as (Record<string, unknown> & { contextJson?: string | null })[]).map(({ contextJson, ...row }) => {
        let context: unknown;
        if (typeof contextJson === 'string' && contextJson) {
          try { context = JSON.parse(contextJson); } catch { /* ignore invalid stored json */ }
        }
        return Array.isArray(context) && context.length ? { ...row, context } : row;
      }),
      telephony: telephony.status(),
      audit: verifyReviewAudit(db),
      auditEntries: db.prepare(`SELECT id, entity_type AS entityType, entity_id AS entityId, case_id AS caseId, reviewer, created_at AS createdAt
        FROM review_audit ORDER BY id DESC LIMIT 100`).all(),
      metrics: {
        ...summary,
        byIntent,
        totalSessions,
        verifiedAnswerRate: verified.questions ? Math.round((verified.grounded ?? 0) / verified.questions * 100) : null,
        repeatRate: summary.totalTurns ? Math.round(summary.repeatTurns / summary.totalTurns * 100) : null,
        medianLatencyMs: medianOf('latency_ms'),
        medianSttMs: medianOf('stt_ms'),
        medianLogicMs: medianOf('logic_ms'),
        medianTtsMs: medianOf('tts_ms'),
        callbacksPer10Calls: totalSessions ? Number(((callbackCount / totalSessions) * 10).toFixed(1)) : 0,
        reminderDeliveryRate: reminderStats.totalActive ? Math.round(((reminderStats.totalSent ?? 0) / reminderStats.totalActive) * 100) : null,
      },
    });
  });

  function optionalContact(value: unknown): string | null {
    if (value === undefined || value === null || value === '') return null;
    return clean(value, 150, 'the legal-aid contact');
  }

  router.post('/enrol', (req, res) => {
    const { name, phoneMasked, phoneNumber, pin, sharedPhone, consentSpoken, consentReminders, consentAlternative = false, caseId, role, lawyerContact } = req.body ?? {};
    const label = clean(name, 100, 'the caller name');
    const phone = clean(phoneMasked, 25, 'a masked phone label');
    const number = typeof phoneNumber === 'string' ? normalizePhone(phoneNumber) : null;
    check(!phoneNumber || number, 'Enter a valid phone number.');
    const phoneHash = number ? hashPhone(number) : null;
    const encrypted = number && (consentReminders || consentAlternative) ? encryptContact(number) : null;
    check(!number || !(consentReminders || consentAlternative) || encrypted || telephony.status().status !== 'configured',
      'The server needs a phone contact encryption key before enrolling a live call number.', 503);
    const contact = optionalContact(lawyerContact);
    check(/^[xX*•+()\d -]+$/.test(phone) && /[*xX•]/.test(phone) && (phone.match(/\d/g)?.length ?? 0) <= 4,
      'Mask the phone number and keep at most four visible digits.');
    check(typeof pin === 'string' && /^\d{4}$/.test(pin), 'Enter a four-digit PIN.');
    check([sharedPhone, consentSpoken, consentReminders, consentAlternative].every((value) => typeof value === 'boolean'), 'Record each consent separately.');
    check(roles.includes(role), 'Choose the confirmed case role.');
    const selected = id(caseId);
    check(db.prepare('SELECT id FROM cases WHERE id = ?').get(selected), 'Case unavailable.', 404);
    const enrolled = db.transaction(() => {
      const existing = db.prepare('SELECT pin_hash FROM callers').all() as { pin_hash: string }[];
      check(!existing.some(({ pin_hash }) => verifyPin(pin, pin_hash)), 'Choose a different demo PIN.', 409);
      const callerId = Number(db.prepare(`INSERT INTO callers
        (name, phone_masked, phone_hash, phone_contact, pin_hash, shared_phone, consent_spoken, consent_reminders, consent_alternative, lawyer_contact)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(label, phone, phoneHash, encrypted, hashPin(pin), Number(sharedPhone), Number(consentSpoken), Number(consentReminders), Number(consentAlternative), contact).lastInsertRowid);
      db.prepare('INSERT INTO caller_cases (caller_id, case_id, role, scope) VALUES (?, ?, ?, ?)')
        .run(callerId, selected, role, role === 'family_helper' ? 'next_date' : 'full');
      rescheduleCase(db, selected);
      return callerId;
    })();
    res.status(201).json({ id: enrolled });
  });

  router.patch('/callers/:id/consent', (req, res) => {
    const callerId = id(req.params.id);
    const caller = db.prepare('SELECT consent_spoken, consent_reminders, consent_alternative, lawyer_contact, phone_contact, phone_hash FROM callers WHERE id = ?').get(callerId) as
      { consent_spoken: number; consent_reminders: number; consent_alternative: number; lawyer_contact: string | null; phone_contact: string | null; phone_hash: string | null } | undefined;
    check(caller, 'Caller unavailable.', 404);
    const { consentSpoken = !!caller.consent_spoken, consentReminders = !!caller.consent_reminders,
      consentAlternative = !!caller.consent_alternative, lawyerContact, phoneNumber } = req.body ?? {};
    check([consentSpoken, consentReminders, consentAlternative].every((value) => typeof value === 'boolean'), 'Enter the consent choices.');
    const contact = lawyerContact === undefined ? caller.lawyer_contact : optionalContact(lawyerContact);
    const number = typeof phoneNumber === 'string' ? normalizePhone(phoneNumber) : null;
    check(!phoneNumber || number, 'Enter a valid phone number.');
    const retain = consentReminders || consentAlternative;
    const encrypted = retain ? (number ? encryptContact(number) : caller.phone_contact) : null;
    check(!number || !retain || encrypted || telephony.status().status !== 'configured',
      'The server needs a phone contact encryption key before saving a live number.', 503);
    db.transaction(() => {
      db.prepare('UPDATE callers SET consent_spoken = ?, consent_reminders = ?, consent_alternative = ?, lawyer_contact = ?, phone_hash = ?, phone_contact = ? WHERE id = ?')
        .run(Number(consentSpoken), Number(consentReminders), Number(consentAlternative), contact, number ? hashPhone(number) : caller.phone_hash, encrypted, callerId);
      rescheduleCaller(db, callerId);
    })();
    res.json({ ok: true });
  });

  router.delete('/callers/:id', (req, res) => {
    const callerId = id(req.params.id);
    db.transaction(() => {
      db.prepare('DELETE FROM callbacks WHERE caller_id = ?').run(callerId);
      check(db.prepare('DELETE FROM callers WHERE id = ?').run(callerId).changes, 'Caller unavailable.', 404);
    })();
    res.json({ ok: true });
  });

  router.post('/cases', (req, res) => {
    const { caseNo, cnr, court, plaintiff, defendant } = req.body ?? {};
    const number = clean(caseNo, 100, 'the case number').replace(/\s+/gu, ' ');
    const courtName = clean(court, 160, 'the court name');
    const plaintiffName = clean(plaintiff, 150, 'the plaintiff name');
    const defendantName = clean(defendant, 150, 'the defendant name');
    const reference = typeof cnr === 'string' ? cnr.trim().toUpperCase() : cnr;
    check(reference === undefined || reference === '' || (typeof reference === 'string' && /^[A-Z0-9]{16}$/u.test(reference)),
      'Enter a 16-character CNR using letters and digits.');
    const created = db.transaction(() => {
      check(!db.prepare('SELECT 1 FROM cases WHERE case_no = ? COLLATE NOCASE').get(number), 'This case number already exists.', 409);
      if (reference) {
        check(!db.prepare('SELECT 1 FROM cases WHERE cnr = ? COLLATE NOCASE').get(reference), 'This CNR already exists.', 409);
      }
      return db.prepare('INSERT INTO cases (case_no, cnr, court, plaintiff, defendant, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(number, reference || null, courtName, plaintiffName, defendantName, nowIso(db));
    }).immediate();
    res.status(201).json({ id: Number(created.lastInsertRowid) });
  });

  router.post('/orders', (req, res) => {
    const { caseId, orderDate, rawText } = req.body ?? {};
    const selected = id(caseId);
    check(db.prepare('SELECT id FROM cases WHERE id = ?').get(selected), 'Case unavailable.', 404);
    const recorded = date(orderDate, 'order date');
    check(recorded <= indiaDate(nowIso(db)), 'The order date cannot be in the future.');
    const created = db.transaction(() => {
      const result = db.prepare('INSERT INTO orders (case_id, order_date, raw_text) VALUES (?, ?, ?)')
        .run(selected, recorded, clean(rawText, 9000, 'the source order'));
      rescheduleCase(db, selected);
      return result;
    })();
    res.status(201).json({ id: Number(created.lastInsertRowid) });
  });

  function hasAllowedFileSignature(rawInput: string, name?: string, mimeType?: string): boolean {
    const base64 = rawInput.replace(/^data:[^;]+;base64,/iu, '').trim();
    if (!base64 || !/^[A-Za-z0-9+/=\r\n]+$/.test(base64)) return false;
    const raw = Buffer.from(base64.slice(0, 64), 'base64');
    if (raw.length === 0) return false;
    const isPdf = raw.subarray(0, 5).toString('ascii') === '%PDF-';
    const isPng = raw.length >= 8 && raw[0] === 0x89 && raw[1] === 0x50 && raw[2] === 0x4e && raw[3] === 0x47;
    const isJpeg = raw.length >= 3 && raw[0] === 0xff && raw[1] === 0xd8 && raw[2] === 0xff;
    const isWebp = raw.length >= 12 && raw.subarray(0, 4).toString('ascii') === 'RIFF' && raw.subarray(8, 12).toString('ascii') === 'WEBP';
    const lowerName = (name ?? '').toLowerCase();
    const lowerMime = (mimeType ?? '').toLowerCase();
    if (lowerName.endsWith('.pdf') || lowerMime === 'application/pdf') return isPdf;
    if (lowerName.endsWith('.png') || lowerMime === 'image/png') return isPng;
    if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg') || lowerMime === 'image/jpeg') return isJpeg;
    if (lowerName.endsWith('.webp') || lowerMime === 'image/webp') return isWebp;
    if (isPdf || isPng || isJpeg || isWebp) return true;
    if (lowerMime && !lowerMime.startsWith('text/')) return false;
    const sample = Buffer.from(base64.slice(0, 512), 'base64');
    return !sample.includes(0) && sample.subarray(0, 2).toString('ascii') !== 'MZ';
  }

  router.post('/extract-order-file', async (req, res) => {
    const { name, mimeType, contentBase64 } = req.body ?? {};
    check(typeof contentBase64 === 'string' && contentBase64.length > 0 && contentBase64.length <= 5_500_000,
      'Upload a valid order file up to 4 MB.');
    check(hasAllowedFileSignature(contentBase64, typeof name === 'string' ? name : undefined, typeof mimeType === 'string' ? mimeType : undefined),
      'Upload a valid PDF, image, or plain-text order file.');
    const outcome = await extractOrderUpload({
      name: typeof name === 'string' ? name : undefined,
      mimeType: typeof mimeType === 'string' ? mimeType : undefined,
      contentBase64,
    });
    check(outcome.ok, outcome.ok ? '' : outcome.message, 400);
    res.json({ text: outcome.text });
  });

  router.post('/orders/:id/facts', (req, res) => {
    const orderId = id(req.params.id);
    const { kind, value, role, supportingText } = req.body ?? {};
    check(factKinds.includes(kind), 'Choose a fact type.');
    const order = db.prepare('SELECT case_id, verified, raw_text FROM orders WHERE id = ?')
      .get(orderId) as { case_id: number; verified: number; raw_text: string } | undefined;
    check(order, 'Order unavailable.', 404);
    check(!order.verified, 'Create a new order review to change approved facts.', 409);
    const data = factValue(kind, value);
    const party = role || null;
    check(party === null || party === 'plaintiff' || party === 'defendant', 'Choose a party role.');
    if ('none' in data || kind === 'next_date') check(party === null, 'Select no party for this fact.');
    if ('personal' in data || 'certified' in data) check(party, 'Select who the order directs to act.');
    const evidence = supportingText ? clean(supportingText, 9000, 'the supporting words') : order.raw_text;
    check(order.raw_text.includes(evidence), 'Supporting words must appear in the source order.');
    if ('date' in data) check(dateMentioned(evidence, data.date), 'The hearing date must appear in the supporting words.');
    const created = db.transaction(() => {
      const result = db.prepare(`INSERT INTO facts
        (case_id, kind, value_json, party_role, source_order_id, supporting_text)
        VALUES (?, ?, ?, ?, ?, ?)`).run(order.case_id, kind, JSON.stringify(data), party, orderId, evidence);
      if (kind === 'next_date') rescheduleCase(db, order.case_id);
      return result;
    })();
    res.status(201).json({ id: Number(created.lastInsertRowid) });
  });

  router.post('/orders/:id/approve', (req, res) => {
    const orderId = id(req.params.id);
    const order = db.prepare('SELECT case_id FROM orders WHERE id = ?').get(orderId) as { case_id: number } | undefined;
    const now = nowIso(db);
    const expires = timestamp(req.body?.expiresAt, 'review expiry');
    const reviewer = clean(req.body?.reviewer, 100, 'the reviewer name');
    check(order, 'Order unavailable.', 404);
    check(expires > now, 'Review expiry must be after the demo clock.');
    db.transaction(() => {
      check(db.prepare('SELECT id FROM facts WHERE source_order_id = ? AND superseded_at IS NULL').get(orderId), 'Add at least one fact before approving.');
      db.prepare('UPDATE orders SET verified = 1, reviewer = ?, verified_at = ?, review_expires_at = ? WHERE id = ?')
        .run(reviewer, now, expires, orderId);
      db.prepare(`UPDATE facts SET status = 'approved', verified_at = ?, expires_at = ?
        WHERE source_order_id = ? AND superseded_at IS NULL AND status IN ('pending','approved')`).run(now, expires, orderId);
      const latest = db.prepare('SELECT id FROM orders WHERE case_id = ? ORDER BY order_date DESC, id DESC LIMIT 1')
        .get(order.case_id) as { id: number };
      if (latest.id === orderId && db.prepare("SELECT 1 FROM facts WHERE source_order_id = ? AND kind = 'next_date' AND status = 'approved' AND superseded_at IS NULL").get(orderId)) {
        db.prepare(`UPDATE facts SET superseded_at = ?
          WHERE case_id = ? AND kind = 'next_date' AND superseded_at IS NULL AND source_order_id <> ?`)
          .run(now, order.case_id, orderId);
      }
      rescheduleCase(db, order.case_id);
      appendReviewAudit(db, {
        entityType: 'order_approve',
        entityId: orderId,
        caseId: order.case_id,
        reviewer,
        createdAt: now,
        payload: { expiresAt: expires },
      });
    })();
    res.json({ ok: true });
  });

  router.post('/orders/:id/suggest', (req, res) => {
    const orderId = id(req.params.id);
    const order = db.prepare('SELECT raw_text FROM orders WHERE id = ?').get(orderId) as { raw_text: string } | undefined;
    check(order, 'Order unavailable.', 404);
    res.json(extractOrderDrafts(order.raw_text));
  });

  router.post('/cases/:id/date', async (req, res) => {
    const caseId = id(req.params.id);
    check(db.prepare('SELECT id FROM cases WHERE id = ?').get(caseId), 'Case unavailable.', 404);
    const { hearingDate, reviewer, expiresAt, reason } = req.body ?? {};
    const now = nowIso(db);
    const recorded = indiaDate(now);
    const hearing = date(hearingDate, 'hearing date');
    const expires = timestamp(expiresAt, 'review expiry');
    check(expires > now, 'Review expiry must be after the demo clock.');
    check(hearing >= recorded, 'Hearing date must be on or after the demo date.');
    const name = clean(reviewer, 100, 'the reviewer name');
    const text = `Verified next hearing: ${hearing}. ${clean(reason, 1000, 'the correction reason')}`;
    db.transaction(() => {
      const source = db.prepare(`INSERT INTO case_metadata (case_id, record_date, raw_text, verified, reviewer, verified_at, review_expires_at)
        VALUES (?, ?, ?, 1, ?, ?, ?)`).run(caseId, recorded, text, name, now, expires);
      db.prepare("UPDATE facts SET superseded_at = ? WHERE case_id = ? AND kind = 'next_date' AND superseded_at IS NULL")
        .run(now, caseId);
      db.prepare(`INSERT INTO facts (case_id, kind, value_json, source_metadata_id, supporting_text, verified_at, expires_at, status)
        VALUES (?, 'next_date', ?, ?, ?, ?, ?, 'approved')`)
        .run(caseId, JSON.stringify({ date: hearing }), source.lastInsertRowid, text, now, expires);
      rescheduleCase(db, caseId);
      scheduleDateChangedAlert(db, caseId, false);
      appendReviewAudit(db, {
        entityType: 'date_correction',
        entityId: Number(source.lastInsertRowid),
        caseId,
        reviewer: name,
        createdAt: now,
        payload: { hearingDate: hearing, expiresAt: expires },
      });
    })();
    const alertsTriggered = await dispatchReminders(db, telephony, calls.enqueue);
    res.json({ ok: true, alertsTriggered });
  });

  router.post('/clock', async (req, res) => {
    check(usesDemoClock(), 'The server uses the real clock.', 409);
    const next = timestamp(req.body?.clock, 'demo clock time');
    check(next >= nowIso(db), 'The demo clock can only advance.');
    const clock = setClock(db, next);
    const triggered = await dispatchReminders(db, telephony, calls.enqueue);
    res.json({ clock, triggered });
  });

  router.patch('/callbacks/:id', (req, res) => {
    const status = req.body?.status;
    check(status === 'resolved' || status === 'open', 'Choose an open or resolved status.');
    check(db.prepare('UPDATE callbacks SET status = ? WHERE id = ?').run(status, id(req.params.id)).changes,
      'Request unavailable.', 404);
    res.json({ ok: true });
  });

  router.post('/callbacks/:id/call', async (req, res) => {
    const callbackId = id(req.params.id);
    const row = db.prepare(`SELECT c.phone_contact FROM callbacks q LEFT JOIN callers c
      ON q.caller_id = c.id AND c.consent_alternative = 1 WHERE q.id = ? AND q.status = 'open'`)
      .get(callbackId) as { phone_contact: string | null } | undefined;
    check(row, 'Open callback request unavailable.', 404);
    const volunteer = normalizePhone(process.env.VOLUNTEER_PHONE ?? '');
    const caller = decryptContact(row.phone_contact);
    check(volunteer && caller, 'A volunteer number and a consented callback number are required.', 409);
    const outcome = await telephony.bridgeCallback(volunteer, caller);
    check(outcome.accepted, 'The carrier did not accept the callback.', 503);
    res.json({ ok: true });
  });
  return router;
}
