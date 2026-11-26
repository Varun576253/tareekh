type TelephonyStatus = { status: 'unconfigured' } | { status: 'stub'; provider: string };

export interface TelephonyAdapter {
  status(): TelephonyStatus;
  placeReminder(): Promise<{ delivered: false; reason: 'unconfigured' | 'stub' }>;
}

export function createTelephony(): TelephonyAdapter {
  const provider = process.env.TELEPHONY_PROVIDER?.trim().toLowerCase();
  const configured = (provider === 'exotel' || provider === 'twilio')
    && !!process.env.TELEPHONY_ACCOUNT_ID && !!process.env.TELEPHONY_API_TOKEN;
  return {
    status: () => configured ? { status: 'stub', provider } : { status: 'unconfigured' },
    placeReminder: async () => ({ delivered: false, reason: configured ? 'stub' : 'unconfigured' }),
  };
}
