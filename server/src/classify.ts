import type { Intent } from './intents.js';

const ALLOWED: Intent[] = [
  'next_date', 'last_order', 'documents', 'attendance', 'summary', 'court_info',
  'glossary', 'legal_aid', 'safety_money', 'safety_threat', 'slower', 'repeat',
  'callback', 'end', 'advice', 'menu',
];

export type ClassifierResult = { intent: Intent; confidence: number; provider: 'gemini' | 'sarvam' };

export async function classifyUnknownIntent(utterance: string): Promise<ClassifierResult | null> {
  const clean = utterance.trim();
  if (!clean || clean.length > 300) return null;

  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (geminiKey) {
    try {
      const prompt = `Classify this Indian court-call utterance into exactly one intent from ${JSON.stringify(ALLOWED)} or "unknown". Return ONLY JSON {"intent": string, "confidence": number between 0 and 1}. Never output legal facts. Utterance: ${JSON.stringify(clean)}`;
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiKey)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json', temperature: 0 },
        }),
        signal: AbortSignal.timeout(3000),
      });
      if (res.ok) {
        const data = await res.json() as { candidates?: { content?: { parts?: { text?: string }[] } }[] };
        const raw = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
        const parsed = JSON.parse(raw) as { intent?: string; confidence?: number };
        if (parsed.intent && ALLOWED.includes(parsed.intent as Intent) && typeof parsed.confidence === 'number' && parsed.confidence >= 0.75 && parsed.confidence <= 1) {
          return { intent: parsed.intent as Intent, confidence: parsed.confidence, provider: 'gemini' };
        }
      }
    } catch { /* fall through safely */ }
  }

  const sarvamKey = process.env.SARVAM_API_KEY?.trim();
  if (sarvamKey && process.env.SARVAM_CLASSIFIER === '1') {
    try {
      const res = await fetch('https://api.sarvam.ai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'api-subscription-key': sarvamKey },
        body: JSON.stringify({
          model: 'sarvam-105b',
          temperature: 0,
          max_tokens: 90,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: `Classify the user intent strictly as JSON {"intent": one of ${JSON.stringify([...ALLOWED, 'unknown'])}, "confidence": 0..1}. Never answer facts.` },
            { role: 'user', content: clean },
          ],
        }),
        signal: AbortSignal.timeout(3000),
      });
      if (res.ok) {
        const data = await res.json() as { choices?: { message?: { content?: string } }[] };
        const raw = data.choices?.[0]?.message?.content ?? '';
        const parsed = JSON.parse(raw) as { intent?: string; confidence?: number };
        if (parsed.intent && ALLOWED.includes(parsed.intent as Intent) && typeof parsed.confidence === 'number' && parsed.confidence >= 0.75 && parsed.confidence <= 1) {
          return { intent: parsed.intent as Intent, confidence: parsed.confidence, provider: 'sarvam' };
        }
      }
    } catch { /* fall through safely */ }
  }

  return null;
}
