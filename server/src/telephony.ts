import { createHmac, timingSafeEqual } from 'node:crypto';

type TelephonyStatus = { status: 'unconfigured' } | { status: 'stub' | 'configured'; provider: string };

export interface ReminderDispatch {
  reminderId: number;
  toPhone?: string;
  kind?: string;
}

export interface TelephonyAdapter {
  status(): TelephonyStatus;
  placeReminder(dispatch?: ReminderDispatch): Promise<{ delivered: boolean; reason: 'unconfigured' | 'stub' | 'dispatched' | 'failed' }>;
  placeMissedCallRingback(toPhone: string): Promise<{ delivered: boolean; reason: string }>;
}

const supportedProviders = new Set(['exotel', 'twilio', 'vobiz']);

function envConfig() {
  const provider = process.env.TELEPHONY_PROVIDER?.trim().toLowerCase() ?? '';
  const accountId = process.env.TELEPHONY_ACCOUNT_ID?.trim() ?? '';
  const token = process.env.TELEPHONY_API_TOKEN?.trim() ?? '';
  const fromNumber = process.env.TELEPHONY_FROM_NUMBER?.trim() ?? '';
  const publicBaseUrl = process.env.PUBLIC_BASE_URL?.trim().replace(/\/+$/, '') ?? '';
  return { provider, accountId, token, fromNumber, publicBaseUrl };
}

async function placeOutboundCall(toPhone: string, webhookPath: string): Promise<{ delivered: boolean; reason: 'unconfigured' | 'stub' | 'dispatched' | 'failed' }> {
  const { provider, accountId, token, fromNumber, publicBaseUrl } = envConfig();
  if (!supportedProviders.has(provider) || !accountId || !token) return { delivered: false, reason: 'unconfigured' };
  if (!fromNumber || !publicBaseUrl || !toPhone) return { delivered: false, reason: 'stub' };

  const callbackUrl = `${publicBaseUrl}${webhookPath}`;
  try {
    if (provider === 'twilio') {
      const auth = Buffer.from(`${accountId}:${token}`).toString('base64');
      const body = new URLSearchParams({ To: toPhone, From: fromNumber, Url: callbackUrl, Method: 'POST' });
      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountId)}/Calls.json`, {
        method: 'POST',
        headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
        signal: AbortSignal.timeout(8000),
      });
      return res.ok ? { delivered: true, reason: 'dispatched' } : { delivered: false, reason: 'failed' };
    }
    if (provider === 'exotel') {
      const apiKey = process.env.EXOTEL_API_KEY?.trim() || accountId;
      const auth = Buffer.from(`${apiKey}:${token}`).toString('base64');
      const body = new URLSearchParams({ From: toPhone, CallerId: fromNumber, Url: callbackUrl });
      const res = await fetch(`https://api.exotel.com/v1/Accounts/${encodeURIComponent(accountId)}/Calls/connect.json`, {
        method: 'POST',
        headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
        signal: AbortSignal.timeout(8000),
      });
      return res.ok ? { delivered: true, reason: 'dispatched' } : { delivered: false, reason: 'failed' };
    }
    return { delivered: false, reason: 'stub' };
  } catch {
    return { delivered: false, reason: 'failed' };
  }
}

export function createTelephony(): TelephonyAdapter {
  return {
    status: () => {
      const { provider, accountId, token, fromNumber, publicBaseUrl } = envConfig();
      if (!supportedProviders.has(provider) || !accountId || !token) return { status: 'unconfigured' };
      return fromNumber && publicBaseUrl ? { status: 'configured', provider } : { status: 'stub', provider };
    },
    placeReminder: async (dispatch) => {
      const toPhone = dispatch?.toPhone || process.env.DEMO_CALLER_PHONE?.trim() || '';
      const suffix = dispatch?.reminderId ? `?reminderId=${dispatch.reminderId}` : '?reminder=1';
      return placeOutboundCall(toPhone, `/api/call/voice-webhook${suffix}`);
    },
    placeMissedCallRingback: async (toPhone) => placeOutboundCall(toPhone, '/api/call/voice-webhook?missedCall=1'),
  };
}

export function verifyTwilioSignature(authToken: string, url: string, params: Record<string, unknown>, signature: string): boolean {
  if (!authToken || !signature) return false;
  const keys = Object.keys(params).sort();
  let payload = url;
  for (const key of keys) payload += key + String(params[key] ?? '');
  const expected = createHmac('sha1', authToken).update(payload).digest('base64');
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}

function escapeXml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function renderVoiceXml(
  turn: { text: string; stage: string; sessionId: string; dialNumber?: string },
  actionUrl = '/api/call/voice-webhook',
  options?: { audioUrl?: string },
) {
  const spoken = escapeXml(turn.text);
  const promptTag = options?.audioUrl
    ? `<Play>${escapeXml(options.audioUrl)}</Play>`
    : `<Say language="hi-IN">${spoken}</Say>`;
  if (turn.dialNumber) {
    return `<?xml version="1.0" encoding="UTF-8"?><Response>${promptTag}<Dial>${escapeXml(turn.dialNumber)}</Dial></Response>`;
  }
  if (turn.stage === 'ended') {
    return `<?xml version="1.0" encoding="UTF-8"?><Response>${promptTag}<Hangup/></Response>`;
  }
  const gatherAttrs = turn.stage === 'pin'
    ? 'numDigits="4" timeout="8"'
    : 'numDigits="1" finishOnKey="" timeout="6" actionOnEmptyResult="true"';
  const action = escapeXml(`${actionUrl}?sessionId=${encodeURIComponent(turn.sessionId)}`);
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Gather input="dtmf speech" language="hi-IN" speechTimeout="auto" bargeIn="true" ${gatherAttrs} action="${action}" method="POST">${promptTag}</Gather></Response>`;
}

export function renderRejectXml() {
  return '<?xml version="1.0" encoding="UTF-8"?><Response><Reject/></Response>';
}
