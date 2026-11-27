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
        Url: publicBaseUrl + '/api/call/voice-webhook?reminderId=' + reminderId + '&attempt=' + attempt,
        StatusCallback: publicBaseUrl + '/api/call/reminder-status?reminderId=' + reminderId + '&attempt=' + attempt,
        Method: 'POST', Timeout: '30', MachineDetection: 'Enable',
        StatusCallbackMethod: 'POST', StatusCallbackEvent: 'completed',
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

export function phoneSttMode(): 'saaras' | 'twilio' {
  const configured = process.env.PHONE_STT?.trim().toLowerCase();
  if (configured === 'twilio') return 'twilio';
  if (configured === 'saaras') return 'saaras';
  return process.env.SARVAM_API_KEY?.trim() ? 'saaras' : 'twilio';
}

function isAllowedTwilioRecordingUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && (parsed.hostname === 'api.twilio.com' || parsed.hostname.endsWith('.twilio.com'));
  } catch {
    return false;
  }
}

export async function fetchTwilioRecording(recordingUrl: string): Promise<Buffer | null> {
  const { accountId, token } = envConfig();
  if (!accountId || !token || !isAllowedTwilioRecordingUrl(recordingUrl)) return null;
  const auth = 'Basic ' + Buffer.from(accountId + ':' + token).toString('base64');
  const cleanUrl = recordingUrl.replace(/\.wav$|\.mp3$|\.json$/i, '') + '.wav';
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(cleanUrl, {
        headers: { Authorization: auth },
        signal: AbortSignal.timeout(4000),
      });
      if (res.ok) return Buffer.from(await res.arrayBuffer());
    } catch { /* retry */ }
    if (i < 2) await new Promise((resolve) => setTimeout(resolve, 300));
  }
  return null;
}

export async function deleteTwilioRecording(recordingUrl: string): Promise<void> {
  const { accountId, token } = envConfig();
  if (!accountId || !token || !isAllowedTwilioRecordingUrl(recordingUrl)) return;
  const auth = 'Basic ' + Buffer.from(accountId + ':' + token).toString('base64');
  const cleanUrl = recordingUrl.replace(/\.wav$|\.mp3$|\.json$/i, '') + '.json';
  try {
    await fetch(cleanUrl, {
      method: 'DELETE',
      headers: { Authorization: auth },
      signal: AbortSignal.timeout(4000),
    });
  } catch { /* ignore cleanup failures */ }
}

export function renderVoiceXml(
  turn: { text: string; stage: string; sessionId: string; dialNumber?: string },
  actionUrl = '/api/call/voice-webhook',
  options?: { audioUrl?: string; phoneStt?: 'saaras' | 'twilio' },
) {
  const spoken = escapeXml(turn.text);
  const sayVoice = escapeXml(process.env.SAY_VOICE?.trim() || 'Polly.Aditi');
  const promptTag = options?.audioUrl
    ? `<Play>${escapeXml(options.audioUrl)}</Play>`
    : `<Say language="hi-IN" voice="${sayVoice}">${spoken}</Say>`;
  if (turn.dialNumber) {
    const legalAidDial = process.env.LEGAL_AID_DIAL?.trim();
    if (legalAidDial) {
      const from = process.env.TELEPHONY_FROM_NUMBER?.trim();
      const callerAttr = from ? ` callerId="${escapeXml(from)}"` : '';
      const dialAction = escapeXml(`/api/call/dial-status?sessionId=${encodeURIComponent(turn.sessionId)}`);
      return `<?xml version="1.0" encoding="UTF-8"?><Response>${promptTag}<Dial${callerAttr} timeout="20" action="${dialAction}" method="POST">${escapeXml(turn.dialNumber)}</Dial></Response>`;
    }
    return `<?xml version="1.0" encoding="UTF-8"?><Response>${promptTag}<Dial>${escapeXml(turn.dialNumber)}</Dial></Response>`;
  }
  if (turn.stage === 'ended') {
    return `<?xml version="1.0" encoding="UTF-8"?><Response>${promptTag}<Hangup/></Response>`;
  }
  const action = escapeXml(`${actionUrl}?sessionId=${encodeURIComponent(turn.sessionId)}`);
  const stt = options?.phoneStt ?? phoneSttMode();
  if (turn.stage === 'questions' && stt === 'saaras') {
    return `<?xml version="1.0" encoding="UTF-8"?><Response>${promptTag}<Record maxLength="8" timeout="2" playBeep="false" trim="trim-silence" finishOnKey="0123456789*#" action="${action}" method="POST"/><Redirect method="POST">${action}</Redirect></Response>`;
  }
  const gatherAttrs = turn.stage === 'pin'
    ? 'numDigits="4" timeout="8" actionOnEmptyResult="true" hints="0,1,2,3,4,5,6,7,8,9,एक,दो,तीन,चार,पाँच,छह,सात,आठ,नौ,शून्य"'
    : 'numDigits="1" finishOnKey="" timeout="6" actionOnEmptyResult="true"';
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Gather input="dtmf speech" language="hi-IN" speechTimeout="auto" ${gatherAttrs} action="${action}" method="POST">${promptTag}</Gather></Response>`;
}

export function renderRejectXml() {
  return '<?xml version="1.0" encoding="UTF-8"?><Response><Reject/></Response>';
}
