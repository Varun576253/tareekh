import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';

export type Db = Database.Database;
export type PartyRole = 'plaintiff' | 'defendant';
export type Role = PartyRole | 'family_helper';
export type FactKind = 'next_date' | 'direction' | 'document' | 'attendance';

export type FactValue =
  | { date: string }
  | { text: string; gloss: string }
  | { name: string; gloss: string; certified: boolean; action: 'file' | 'bring' }
  | { personal: true }
  | { none: true };

export const DEMO_START = '2026-11-27T06:30:00.000Z';

export function openDatabase(path = process.env.DB_PATH || 'data/tareekh.db'): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma('foreign_keys = ON');
  db.pragma('journal_mode = WAL');
  db.exec(`
    CREATE TABLE IF NOT EXISTS cases (
      id INTEGER PRIMARY KEY, case_no TEXT UNIQUE NOT NULL, cnr TEXT, court TEXT NOT NULL,
      plaintiff TEXT NOT NULL, defendant TEXT NOT NULL, synthetic INTEGER NOT NULL DEFAULT 1 CHECK(synthetic = 1)
    );
    CREATE TABLE IF NOT EXISTS callers (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone_masked TEXT NOT NULL, phone_hash TEXT,
      pin_hash TEXT NOT NULL, shared_phone INTEGER NOT NULL DEFAULT 0 CHECK(shared_phone IN (0,1)),
      consent_spoken INTEGER NOT NULL DEFAULT 0 CHECK(consent_spoken IN (0,1)),
      consent_reminders INTEGER NOT NULL DEFAULT 0 CHECK(consent_reminders IN (0,1)),
      consent_alternative INTEGER NOT NULL DEFAULT 0 CHECK(consent_alternative IN (0,1)),
      lawyer_contact TEXT
    );
    CREATE TABLE IF NOT EXISTS caller_cases (
      caller_id INTEGER NOT NULL REFERENCES callers(id) ON DELETE CASCADE,
      case_id INTEGER NOT NULL REFERENCES cases(id),
      role TEXT NOT NULL CHECK(role IN ('plaintiff','defendant','family_helper')),
      scope TEXT NOT NULL DEFAULT 'full' CHECK(scope IN ('full','next_date')),
      PRIMARY KEY (caller_id, case_id)
    );
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY, case_id INTEGER NOT NULL REFERENCES cases(id), order_date TEXT NOT NULL,
      raw_text TEXT NOT NULL, verified INTEGER NOT NULL DEFAULT 0 CHECK(verified IN (0,1)),
      reviewer TEXT, verified_at TEXT, review_expires_at TEXT
    );
    CREATE TABLE IF NOT EXISTS case_metadata (
      id INTEGER PRIMARY KEY, case_id INTEGER NOT NULL REFERENCES cases(id), record_date TEXT NOT NULL,
      raw_text TEXT NOT NULL, verified INTEGER NOT NULL DEFAULT 0 CHECK(verified IN (0,1)),
      reviewer TEXT, verified_at TEXT, review_expires_at TEXT
    );
    CREATE TABLE IF NOT EXISTS facts (
      id INTEGER PRIMARY KEY, case_id INTEGER NOT NULL REFERENCES cases(id),
      kind TEXT NOT NULL CHECK(kind IN ('next_date','direction','document','attendance')),
      value_json TEXT NOT NULL,
      party_role TEXT CHECK(party_role IS NULL OR party_role IN ('plaintiff','defendant')),
      source_order_id INTEGER REFERENCES orders(id), source_metadata_id INTEGER REFERENCES case_metadata(id),
      supporting_text TEXT NOT NULL DEFAULT '', verified_at TEXT, expires_at TEXT, superseded_at TEXT,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('approved','pending','conflict')),
      CHECK((source_order_id IS NULL) <> (source_metadata_id IS NULL))
    );
    CREATE TABLE IF NOT EXISTS reminders (
      id INTEGER PRIMARY KEY, caller_id INTEGER NOT NULL REFERENCES callers(id) ON DELETE CASCADE,
      case_id INTEGER NOT NULL REFERENCES cases(id), hearing_date TEXT NOT NULL, scheduled_for TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'day_before' CHECK(kind IN ('day_before','morning','date_changed')),
      status TEXT NOT NULL DEFAULT 'scheduled' CHECK(status IN ('scheduled','sent','cancelled')),
      attempts INTEGER NOT NULL DEFAULT 0, delivery_note TEXT, sent_at TEXT
    );
    CREATE TABLE IF NOT EXISTS callbacks (
      id INTEGER PRIMARY KEY, caller_id INTEGER REFERENCES callers(id) ON DELETE SET NULL,
      case_id INTEGER REFERENCES cases(id), reason TEXT NOT NULL, created_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','resolved'))
    );
    CREATE TABLE IF NOT EXISTS call_log (
      id INTEGER PRIMARY KEY, session_id TEXT NOT NULL, intent TEXT NOT NULL,
      answered INTEGER NOT NULL CHECK(answered IN (0,1)),
      needed_repeat INTEGER NOT NULL DEFAULT 0 CHECK(needed_repeat IN (0,1)), ts TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS call_sessions (
      id TEXT PRIMARY KEY,
      line TEXT NOT NULL,
      data_json TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS reminder_attempts (
      reminder_id INTEGER NOT NULL REFERENCES reminders(id) ON DELETE CASCADE,
      attempt INTEGER NOT NULL,
      started_at TEXT NOT NULL,
      result TEXT NOT NULL,
      PRIMARY KEY (reminder_id, attempt)
    );
    CREATE TABLE IF NOT EXISTS review_audit (
      id INTEGER PRIMARY KEY,
      entity_type TEXT NOT NULL CHECK(entity_type IN ('order_approve','date_correction')),
      entity_id INTEGER NOT NULL,
      case_id INTEGER NOT NULL,
      reviewer TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      prev_hash TEXT NOT NULL,
      entry_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS orders_by_case ON orders(case_id, order_date DESC, id DESC);
    CREATE INDEX IF NOT EXISTS facts_by_case ON facts(case_id, kind, superseded_at);
    CREATE INDEX IF NOT EXISTS reminders_due ON reminders(status, scheduled_for);
    INSERT OR IGNORE INTO settings (key, value) VALUES ('clock', '${DEMO_START}');
  `);
  ensureColumn(db, 'cases', 'cnr', 'TEXT');
  ensureColumn(db, 'cases', 'created_at', 'TEXT');
  ensureColumn(db, 'callbacks', 'last_requested_at', 'TEXT');
  ensureColumn(db, 'callbacks', 'context_json', 'TEXT');
  ensureColumn(db, 'call_log', 'verified_answer', 'INTEGER');
  ensureColumn(db, 'call_log', 'fallback_used', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'call_log', 'latency_ms', 'REAL');
  ensureColumn(db, 'call_log', 'stt_ms', 'REAL');
  ensureColumn(db, 'call_log', 'logic_ms', 'REAL');
  ensureColumn(db, 'call_log', 'tts_ms', 'REAL');
  ensureColumn(db, 'callers', 'phone_hash', 'TEXT');
  ensureColumn(db, 'callers', 'phone_contact', 'TEXT');
  ensureColumn(db, 'reminders', 'kind', "TEXT NOT NULL DEFAULT 'day_before'");
  ensureColumn(db, 'reminders', 'attempts', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(db, 'reminders', 'delivery_note', 'TEXT');
  ensureColumn(db, 'reminders', 'delivery_state', 'TEXT');
  ensureColumn(db, 'reminders', 'attempted_at', 'TEXT');
  ensureColumn(db, 'reminders', 'confirmed_at', 'TEXT');
  db.exec(`
    CREATE INDEX IF NOT EXISTS callers_phone_hash ON callers(phone_hash);
    CREATE INDEX IF NOT EXISTS call_sessions_expiry ON call_sessions(expires_at);
    UPDATE call_sessions SET data_json = json_remove(data_json, '$.lastQuery', '$.digits')
      WHERE json_valid(data_json) AND (json_type(data_json, '$.lastQuery') IS NOT NULL OR json_extract(data_json, '$.digits') <> '');
    INSERT OR IGNORE INTO reminder_attempts (reminder_id, attempt, started_at, result)
      SELECT id, attempts, attempted_at, CASE WHEN delivery_state = 'retry' THEN 'failed' ELSE delivery_state END
      FROM reminders WHERE attempts > 0 AND attempted_at IS NOT NULL AND delivery_state IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS live_reminder_by_kind ON reminders (caller_id, case_id, hearing_date, kind)
      WHERE status IN ('scheduled','sent');
    DROP INDEX IF EXISTS live_reminder;
  `);
  return db;
}

function ensureColumn(db: Db, table: string, column: string, definition: string) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((col) => col.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function normalizePhone(phone: string): string | null {
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`;
  if (digits.length >= 10 && digits.length <= 15) return `+${digits}`;
  return null;
}

export function hashPhone(phone: string): string | null {
  const normalized = normalizePhone(phone);
  if (!normalized) return null;
  const secret = process.env.PHONE_HASH_SALT?.trim()
    || (process.env.NODE_ENV === 'production' ? '' : 'tareekh-synthetic-phone-salt');
  if (!secret) throw new Error('PHONE_HASH_SALT must be set in production.');
  return createHmac('sha256', secret).update(normalized).digest('hex');
}

function scryptCost(): number {
  const raw = Number(process.env.PIN_SCRYPT_COST);
  return Number.isInteger(raw) && raw >= 16 && (raw & (raw - 1)) === 0 ? raw : 16384;
}

export function hashPin(pin: string): string {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(pin, salt, 32, { N: scryptCost() }).toString('hex')}`;
}

export function verifyPin(pin: string, hash: string): boolean {
  const [salt, digest] = hash.split(':');
  if (!/^[0-9]{4}$/.test(pin) || !/^[a-f\d]{32}$/.test(salt ?? '') || !/^[a-f\d]{64}$/.test(digest ?? '')) {
    return false;
  }
  return timingSafeEqual(scryptSync(pin, salt, 32, { N: scryptCost() }), Buffer.from(digest, 'hex'));
}

export function usesDemoClock(): boolean {
  return process.env.CLOCK === 'demo';
}

export function nowIso(db: Db): string {
  if (!usesDemoClock()) return new Date().toISOString();
  const row = db.prepare("SELECT value FROM settings WHERE key = 'clock'").get() as { value: string };
  return row.value;
}

export function setClock(db: Db, iso: string): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) throw new Error('Enter a valid time.');
  const value = date.toISOString();
  db.prepare("UPDATE settings SET value = ? WHERE key = 'clock'").run(value);
  return value;
}

export function appendReviewAudit(
  db: Db,
  entry: { entityType: 'order_approve' | 'date_correction'; entityId: number; caseId: number; reviewer: string; payload: Record<string, unknown>; createdAt: string },
): string {
  const prev = db.prepare('SELECT entry_hash FROM review_audit ORDER BY id DESC LIMIT 1').get() as { entry_hash: string } | undefined;
  const prevHash = prev?.entry_hash ?? 'GENESIS';
  const payloadJson = JSON.stringify({
    entityType: entry.entityType,
    entityId: entry.entityId,
    caseId: entry.caseId,
    reviewer: entry.reviewer,
    createdAt: entry.createdAt,
    payload: entry.payload,
  });
  const entryHash = createHash('sha256').update(`${prevHash}:${payloadJson}`).digest('hex');
  db.prepare(`INSERT INTO review_audit (entity_type, entity_id, case_id, reviewer, payload_json, prev_hash, entry_hash, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(
    entry.entityType, entry.entityId, entry.caseId, entry.reviewer, payloadJson, prevHash, entryHash, entry.createdAt,
  );
  return entryHash;
}

export function verifyReviewAudit(db: Db): { valid: boolean; entries: number; latestHash: string | null } {
  const rows = db.prepare('SELECT prev_hash, payload_json, entry_hash FROM review_audit ORDER BY id ASC')
    .all() as { prev_hash: string; payload_json: string; entry_hash: string }[];
  let expectedPrev = 'GENESIS';
  for (const row of rows) {
    if (row.prev_hash !== expectedPrev) return { valid: false, entries: rows.length, latestHash: row.entry_hash };
    const recomputed = createHash('sha256').update(`${row.prev_hash}:${row.payload_json}`).digest('hex');
    if (recomputed !== row.entry_hash) return { valid: false, entries: rows.length, latestHash: row.entry_hash };
    expectedPrev = row.entry_hash;
  }
  return { valid: true, entries: rows.length, latestHash: rows.length ? expectedPrev : null };
}
