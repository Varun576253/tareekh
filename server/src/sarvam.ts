const api = 'https://api.sarvam.ai';
const key = () => process.env.SARVAM_API_KEY?.trim();

export function sarvamStatus() {
  return { status: key() ? 'configured' as const : 'key not set' as const };
}

async function request(path: string, body: FormData | string, timeoutMs = 8500) {
  const secret = key();
  if (!secret) throw new Error('Speech provider key not set');
  const response = await fetch(api + path, {
    method: 'POST',
    headers: { 'api-subscription-key': secret, ...(typeof body === 'string' && { 'Content-Type': 'application/json' }) },
    body,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error('Speech provider unavailable');
  return response.json();
}

export async function transcribe(audio: Buffer, mime: string, timeoutMs = 8500, language: 'hi-IN' | 'en-IN' | 'unknown' = 'hi-IN') {
  const form = new FormData();
  const extension = mime.includes('ogg') ? 'ogg' : mime.includes('wav') ? 'wav' : mime.includes('mp4') ? 'mp4' : 'webm';
  form.set('file', new Blob([new Uint8Array(audio)], { type: mime }), 'utterance.' + extension);
  form.set('language_code', language);
  form.set('model', 'saaras:v4');
  form.set('mode', 'transcribe');
  const result = await request('/speech-to-text', form, timeoutMs) as { transcript?: unknown };
  if (typeof result.transcript !== 'string') throw new Error('Speech provider returned an invalid transcript');
  return { text: result.transcript.trim() };
}

export async function synthesize(text: string, pace = 0.9, sampleRate?: 8000, timeoutMs = 8500, language: 'hi' | 'en' | 'kn' | 'te' = 'hi') {
  const safePace = Math.min(1.15, Math.max(0.65, Number.isFinite(pace) ? pace : 0.9));
  const languageCode = { hi: 'hi-IN', en: 'en-IN', kn: 'kn-IN', te: 'te-IN' }[language];
  const result = await request('/text-to-speech', JSON.stringify({
    text, language_code: languageCode, model: 'bulbul:v3', speaker: language === 'en' ? 'aditya' : 'kavya', pace: safePace,
    ...(sampleRate && { speech_sample_rate: sampleRate, output_audio_codec: 'wav' }),
  }), timeoutMs) as { audios?: unknown };
  if (!Array.isArray(result.audios) || typeof result.audios[0] !== 'string') {
    throw new Error('Speech provider returned invalid audio');
  }
  return Buffer.from(result.audios[0], 'base64');
}
