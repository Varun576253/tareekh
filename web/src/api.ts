import type { Language } from './i18n';

export async function api<T>(path: string, options: RequestInit = {}, token?: string): Promise<T> {
  const headers = new Headers(options.headers);
  if (options.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const response = await fetch(`/api${path}`, { ...options, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new ApiError(response.status, data.error ?? data.message ?? `Request failed (${response.status}).`);
  return data as T;
}

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export type Stage = 'language' | 'pin' | 'pick' | 'questions' | 'locked' | 'ended';
export type InputKind = 'speech' | 'text' | 'key' | 'silence' | 'end';

export interface Source {
  kind: 'order' | 'metadata';
  date: string;
  text: string;
  reviewer: string;
  verifiedAt: string;
  expiresAt: string;
  supportingText?: string;
}

export interface CallReply {
  sessionId: string;
  stage: Stage;
  language: Language;
  text: string;
  gloss: string;
  intent?: string;
  answered?: boolean;
  confirmableDate?: boolean;
  dateConfirmed?: boolean;
  pace?: number;
  caseLabel?: string;
  court?: string;
  hearingDate?: string;
  dialNumber?: string;
  source?: Source;
  cases?: { number: number; label: string }[];
  event?: 'reminder' | 'callback' | 'missed_call' | 'transfer_15100';
}

export interface Status {
  sarvam: { status: 'key not set' | 'configured' };
  stt?: { status: 'key not set' | 'configured' };
  telephony: { status: 'unconfigured' | 'stub' | 'configured'; provider?: string };
  synthetic: boolean;
  usingDefaultPassword?: boolean;
  liveCalls?: boolean;
  clock: string;
}

const localeByLanguage: Record<Language, string> = { hi: 'hi-IN', en: 'en-IN', kn: 'kn-IN', te: 'te-IN' };

export function formatDate(value: string, language: Language = 'en', withTime: boolean | 'seconds' = false) {
  const date = new Date(value);
  if (!value || Number.isNaN(date.valueOf())) return '—';
  return new Intl.DateTimeFormat(localeByLanguage[language] ?? 'en-IN', {
    timeZone: 'Asia/Kolkata', day: 'numeric', month: language === 'hi' && !withTime ? 'long' : 'short', year: 'numeric',
    ...(withTime ? { hour: 'numeric', minute: '2-digit', ...(withTime === 'seconds' && { second: '2-digit' }) } : {}),
  }).format(date);
}
