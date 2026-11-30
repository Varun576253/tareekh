export type Role = 'plaintiff' | 'defendant' | 'family_helper';
export type FactKind = 'next_date' | 'direction' | 'document' | 'attendance';

export interface AdminCase {
  id: number;
  caseNo: string;
  cnr?: string;
  court: string;
  parties: string;
  createdAt?: string | null;
}

export interface AdminCaller {
  id: number;
  name: string;
  phoneMasked: string;
  sharedPhone: boolean;
  consentSpoken: boolean;
  consentReminders: boolean;
  consentAlternative: boolean;
  lawyerContact?: string;
  links: { caseId: number; role: Role }[];
}

export interface Order {
  id: number;
  caseId: number;
  orderDate: string;
  rawText: string;
  verified: boolean;
  reviewer?: string;
  verifiedAt?: string;
  expiresAt?: string;
}

export interface Fact {
  id: number;
  caseId: number;
  sourceOrderId?: number;
  kind: FactKind;
  value: Record<string, string | boolean>;
  role?: Role;
  status: 'approved' | 'pending' | 'conflict';
  supersededAt?: string;
}

export interface Reminder {
  id: number;
  callerId: number;
  callerName: string;
  caseId: number;
  caseNo: string;
  hearingDate: string;
  scheduledFor: string;
  kind?: string;
  status: 'scheduled' | 'sent' | 'cancelled';
  attempts?: number;
  attemptHistory?: { attempt: number; startedAt: string; result: string }[];
  deliveryNote?: string;
  confirmedAt?: string;
}

export interface CallbackTurn {
  role: 'caller' | 'ai';
  text: string;
  intent?: string;
}

export interface Callback {
  id: number;
  callerId?: number;
  callerName?: string;
  caseId?: number;
  caseNo?: string;
  reason: string;
  createdAt: string;
  lastRequestedAt: string;
  status: 'open' | 'resolved';
  context?: CallbackTurn[];
}

export interface AuditEntry {
  id: number;
  entityType: 'order_approve' | 'date_correction';
  entityId: number;
  caseId: number;
  reviewer: string;
  createdAt: string;
}

export interface AdminData {
  clock: string;
  canReset?: boolean;
  realClock?: boolean;
  usingDefaultPassword?: boolean;
  cases: AdminCase[];
  callers: AdminCaller[];
  orders: Order[];
  facts: Fact[];
  reminders: Reminder[];
  callbacks: Callback[];
  telephony: { status: string };
  audit?: { valid: boolean; entries: number; latestHash: string | null };
  auditEntries?: AuditEntry[];
  metrics?: {
    totalTurns: number;
    answeredTurns: number;
    repeatTurns: number;
    totalSessions?: number;
    callbacksPer10Calls?: number;
    reminderDeliveryRate?: number | null;
    verifiedAnswerRate?: number | null;
    repeatRate?: number | null;
    medianLatencyMs?: number | null;
    medianSttMs?: number | null;
    medianLogicMs?: number | null;
    medianTtsMs?: number | null;
    byIntent: { intent: string; count: number; answered: number }[];
  };
}

export type AdminMutationResult = { id?: number; triggered?: number; text?: string };
export type AdminMutation = (path: string, method: string, body: object | undefined, success: string | ((data: AdminMutationResult) => string)) => Promise<AdminMutationResult | false>;

export const factNames: Record<FactKind, string> = { next_date: 'Hearing date', direction: 'Previous order summary', document: 'Document direction', attendance: 'Personal attendance' };
export const roleNames: Record<Role, string> = { plaintiff: 'Plaintiff', defendant: 'Defendant', family_helper: 'Authorised family helper' };

export const reviewExpiry = (date: string) => new Date(`${date}T23:59:59+05:30`).toISOString();
export const futureDate = (clock: string) => new Date(new Date(clock).valueOf() + 14 * 86400000).toISOString().slice(0, 10);
