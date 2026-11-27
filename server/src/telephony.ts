import { createHmac, timingSafeEqual } from 'node:crypto';

type TelephonyStatus = { status: 'unconfigured' } | { status: 'stub' | 'configured'; provider: string };
type DispatchResult = { accepted: boolean; reason: 'unconfigured' | 'failed' | 'dispatched' };

export interface TelephonyAdapter {
  status(): TelephonyStatus;
  placeReminder(dispatch: { reminderId: number; toPhone: string; attempt: number }): Promise<DispatchResult>;
  placeMissedCallRingback(toPhone: string): Promise<DispatchResult>;
  bridgeCallback(volunteer: string, caller: string): Promise<DispatchResult>;
}

function envConfig() {
  const provider = process.env.TELEPHONY_PROVIDER?.trim().toLowerCase() ?? '';
  const accountId = process.env.TELEPHONY_ACCOUNT_ID?.trim() ?? '';
  const token = process.env.TELEPHONY_API_TOKEN?.trim() ?? '';
  const fromNumber = process.env.TELEPHONY_FROM_NUMBER?.trim() ?? '';
  const publicBaseUrl = process.env.PUBLIC_BASE_URL?.trim().replace(/\/+$/, '') ?? '';
  return { provider, accountId, token, fromNumber, publicBaseUrl };
}

export function createTelephony(): TelephonyAdapter {
  function status(): TelephonyStatus {
    const { provider, accountId, token, fromNumber, publicBaseUrl } = envConfig();
    if (!provider) return { status: 'unconfigured' };
    return provider === 'twilio' && accountId && token && /^\+[1-9]\d{7,14}$/.test(fromNumber)
      && /^https:\/\/[^/?#]+$/i.test(publicBaseUrl)
      ? { status: 'configured', provider } : { status: 'stub', provider };
  }

  async function placeCall(toPhone: string, options: Record<string, string>): Promise<DispatchResult> {
    if (status().status !== 'configured') return { accepted: false, reason: 'unconfigured' };
    const { accountId, token, fromNumber } = envConfig();
    try {
      const auth = Buffer.from(accountId + ':' + token).toString('base64');
      const response = await fetch('https://api.twilio.com/2010-04-01/Accounts/' + encodeURIComponent(accountId) + '/Calls.json', {
        method: 'POST',
        headers: { Authorization: 'Basic ' + auth, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ To: toPhone, From: fromNumber, ...options }),
        signal: AbortSignal.timeout(8000),
      });
      return response.ok ? { accepted: true, reason: 'dispatched' } : { accepted: false, reason: 'failed' };
    } catch {
      return { accepted: false, reason: 'failed' };
    }
  }

  return {
    status,
    placeReminder: ({ reminderId, toPhone, attempt }) => {
      const { publicBaseUrl } = envConfig();
      return placeCall(toPhone, {
        Url: publicBaseUrl + '/api/call/voice-webhook?reminderId=' + reminderId,
        StatusCallback: publicBaseUrl + '/api/call/reminder-status?reminderId=' + reminderId + '&attempt=' + attempt,
        Method: 'POST', Timeout: '30', StatusCallbackMethod: 'POST', StatusCallbackEvent: 'completed',
      });
    },
    placeMissedCallRingback: (toPhone) => placeCall(toPhone, {
      Url: envConfig().publicBaseUrl + '/api/call/voice-webhook?missedCall=1', Method: 'POST',
    }),
    bridgeCallback: (volunteer, caller) => placeCall(volunteer, {
      Twiml: '<Response><Dial><Number>' + escapeXml(caller) + '</Number></Dial></Response>',
    }),
  };
}

export function verifyTwilioSignature(authToken: string, url: string, params: Record<string, unknown>, signature: string): boolean {
  if (!authToken || !signature) return false;
  const keys = Object.keys(params).sort();
  let payload = url;
  for (const key of keys) {
    const value = params[key];
    const values = Array.isArray(value) ? [...new Set(value.map(String))].sort() : [String(value ?? '')];
    for (const entry of values) payload += key + entry;
  }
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
  if (turn.stage === 'ended' || turn.stage === 'locked') {
    return `<?xml version="1.0" encoding="UTF-8"?><Response>${promptTag}<Hangup/></Response>`;
  }
  const gatherAttrs = turn.stage === 'pin'
    ? 'numDigits="4" timeout="8" actionOnEmptyResult="true"'
    : 'numDigits="1" finishOnKey="" timeout="6" actionOnEmptyResult="true"';
  const action = escapeXml(`${actionUrl}?sessionId=${encodeURIComponent(turn.sessionId)}`);
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Gather input="dtmf speech" language="hi-IN" speechTimeout="auto" ${gatherAttrs} action="${action}" method="POST">${promptTag}</Gather></Response>`;
}

export function renderRejectXml() {
  return '<?xml version="1.0" encoding="UTF-8"?><Response><Reject/></Response>';
}
