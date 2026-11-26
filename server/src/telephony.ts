type TelephonyStatus = { status: 'unconfigured' } | { status: 'stub'; provider: string };

export interface TelephonyAdapter {
  status(): TelephonyStatus;
  placeReminder(): Promise<{ delivered: false; reason: 'unconfigured' | 'stub' }>;
}

const supportedProviders = new Set(['exotel', 'twilio', 'vobiz']);

export function createTelephony(): TelephonyAdapter {
  const provider = process.env.TELEPHONY_PROVIDER?.trim().toLowerCase() ?? '';
  const configured = supportedProviders.has(provider)
    && !!process.env.TELEPHONY_ACCOUNT_ID && !!process.env.TELEPHONY_API_TOKEN;
  return {
    status: () => configured ? { status: 'stub', provider } : { status: 'unconfigured' },
    placeReminder: async () => ({ delivered: false, reason: configured ? 'stub' : 'unconfigured' }),
  };
}

function escapeXml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function renderVoiceXml(turn: { text: string; stage: string; sessionId: string }, actionUrl = '/api/call/voice-webhook') {
  const spoken = escapeXml(turn.text);
  if (turn.stage === 'ended') {
    return `<?xml version="1.0" encoding="UTF-8"?><Response><Say language="hi-IN">${spoken}</Say><Hangup/></Response>`;
  }
  const numDigits = turn.stage === 'pin' ? ' numDigits="4"' : ' numDigits="1"';
  const action = escapeXml(`${actionUrl}?sessionId=${encodeURIComponent(turn.sessionId)}`);
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Gather input="dtmf speech" language="hi-IN" speechTimeout="auto"${numDigits} action="${action}" method="POST"><Say language="hi-IN">${spoken}</Say></Gather></Response>`;
}
