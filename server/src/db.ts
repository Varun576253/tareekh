import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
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
      id INTEGER PRIMARY KEY, case_no TEXT UNIQUE NOT NULL, court TEXT NOT NULL,
      plaintiff TEXT NOT NULL, defendant TEXT NOT NULL, synthetic INTEGER NOT NULL DEFAULT 1 CHECK(synthetic = 1)
    );
    CREATE TABLE IF NOT EXISTS callers (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone_masked TEXT NOT NULL,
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
      status TEXT NOT NULL DEFAULT 'scheduled' CHECK(status IN ('scheduled','sent','cancelled')), sent_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS live_reminder ON reminders (caller_id, case_id, hearing_date)
      WHERE status IN ('scheduled','sent');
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
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS orders_by_case ON orders(case_id, order_date DESC, id DESC);
    CREATE INDEX IF NOT EXISTS facts_by_case ON facts(case_id, kind, superseded_at);
    CREATE INDEX IF NOT EXISTS reminders_due ON reminders(status, scheduled_for);
    INSERT OR IGNORE INTO settings (key, value) VALUES ('clock', '${DEMO_START}');
  `);
  return db;
}

export function hashPin(pin: string): string {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(pin, salt, 32).toString('hex')}`;
}

export function verifyPin(pin: string, hash: string): boolean {
  const [salt, digest] = hash.split(':');
  if (!/^[0-9]{4}$/.test(pin) || !/^[a-f\d]{32}$/.test(salt ?? '') || !/^[a-f\d]{64}$/.test(digest ?? '')) {
    return false;
  }
  return timingSafeEqual(scryptSync(pin, salt, 32), Buffer.from(digest, 'hex'));
}

export function nowIso(db: Db): string {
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
