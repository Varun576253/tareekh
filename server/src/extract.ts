import { inflateSync } from 'node:zlib';
import { parseDate } from './dates.js';

export type OrderDraftSuggestion = {
  date?: { value: string; quote: string };
  document?: { role: 'plaintiff' | 'defendant'; action: 'file' | 'bring'; name: string; gloss: string; certified: boolean; quote: string };
  attendance?: { role: 'plaintiff' | 'defendant'; quote: string };
  direction?: { text: string; gloss: string; quote: string };
};

const englishDate = /\b(?:List(?:ed)?|Put\s+up|Fixed(?:\s+for(?:\s+(?:PE|DE|WS|hearing|orders?|arguments?))?)?|Adjourned|Posted|Next\s+date)\s+(?:on|for|to)?\s*(?:the\s+date\s+fixed\s+i\.e\.\s*)?(\d{1,2}[./-]\d{1,2}[./-]\d{4}|\d{4}-\d{2}-\d{2}|\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?[A-Za-z]+,?\s+\d{4})(?!\d)\.?/giu;
const hindiDate = /दिनांक\s+([0-9०-९]{1,2}[./-][0-9०-९]{1,2}[./-][0-9०-९]{4}|[0-9०-९]{4}-[0-9०-९]{2}-[0-9०-९]{2}|[0-9०-९]{1,2}\s+[\p{L}\p{M}]+\s+[0-9०-९]{4})\s*(?:को\s+)?(?:(?:सुनवाई|साक्ष्य|आदेश)\s*(?:हेतु|के\s*लिए)\s*)?(?:पेश|नियत)\s*(?:हो|है|की\s+जाती\s+है)?/gu;

export function extractOrderDrafts(rawText: string): OrderDraftSuggestion {
  const suggestion: OrderDraftSuggestion = {};
  const dates = new Map<string, string>();
  for (const trigger of [...rawText.matchAll(englishDate), ...rawText.matchAll(hindiDate)]) {
    const value = parseDate(trigger[1]);
    if (value) dates.set(value, trigger[0]);
  }
  if (dates.size === 1) {
    const [value, quote] = [...dates][0];
    suggestion.date = { value, quote };
  }

  const docMatch = rawText.match(/\b(Plaintiff|Defendant)\s+(?:is\s+directed\s+to|to|shall)\s+(file|bring)\s+(certified\s+copy\s+of\s+)?([A-Za-z][A-Za-z -]{1,60})(?=[.;\n]|$)/i);
  if (docMatch) {
    const [quote, party, action, certified, doc] = docMatch;
    const cleanDoc = doc.trim();
    const hindiName = /khatauni/i.test(cleanDoc) ? 'खतौनी' : /khasra/i.test(cleanDoc) ? 'खसरा' : cleanDoc;
    suggestion.document = {
      role: party.toLowerCase() as 'plaintiff' | 'defendant',
      action: action.toLowerCase() as 'file' | 'bring',
      name: hindiName,
      gloss: cleanDoc,
      certified: Boolean(certified),
      quote,
    };
  }

  const attendMatch = rawText.match(/(?:(Plaintiff|Defendant)\s+shall\s+appear\s+in\s+person\.?)/i);
  if (attendMatch) {
    suggestion.attendance = {
      role: attendMatch[1].toLowerCase() as 'plaintiff' | 'defendant',
      quote: attendMatch[0],
    };
  }

  const sentences = rawText.trim().split(/(?<=[.।])\s+|\r?\n/u).filter(Boolean);
  const firstSentence = sentences[0];
  if (firstSentence) {
    const directionPresets: [RegExp, string, string][] = [
      [/\b(?:PE|plaintiff\s+evidence)\b/i, 'वादी के गवाह व सबूत के लिए तारीख़ लगी है।', 'Vaadi ke gawaah va saboot ke liye tareekh lagi hai.'],
      [/\b(?:DE|defendant\s+evidence)\b/i, 'प्रतिवादी के गवाह व सबूत के लिए तारीख़ लगी है।', 'Prativaadi ke gawaah va saboot ke liye tareekh lagi hai.'],
      [/\bawaited\b/i, 'अदालत में दस्तावेज़ या रिपोर्ट का इंतज़ार है।', 'Adaalat mein dastaavez ya report ka intezaar hai.'],
      [/\badjourned\b|सुनवाई आगे/u, 'मामले की सुनवाई आगे बढ़ाई गई।', 'Maamle ki sunwai aage badhai gayi.'],
    ];
    const preset = directionPresets.find(([re]) => sentences.some((sentence) => re.test(sentence)));
    suggestion.direction = {
      text: preset?.[0] ? preset[1] : '',
      gloss: preset?.[0] ? preset[2] : '',
      quote: preset ? sentences.find((sentence) => preset[0].test(sentence))! : firstSentence,
    };
  }

  return suggestion;
}

function decodePdfStrings(source: string): string {
  const pieces: string[] = [];
  let inText = false;
  for (const block of source.matchAll(/BT([\s\S]*?)ET/gu)) {
    inText = true;
    for (const lit of block[1].matchAll(/\((?:\\.|[^\\)])*\)/gu)) {
      const inner = lit[0].slice(1, -1)
        .replace(/\\n/g, '\n')
        .replace(/\\r/g, ' ')
        .replace(/\\t/g, ' ')
        .replace(/\\([()\\])/g, '$1');
      if (inner.trim()) pieces.push(inner);
    }
  }
  if (!inText) return '';
  return pieces.join(' ').replace(/\s+/gu, ' ').trim();
}

const MAX_PDF_STREAMS = 100;
const MAX_INFLATE_BYTES = 2 * 1024 * 1024;

export function extractPdfText(buffer: Buffer): string {
  const raw = buffer.toString('latin1');
  const chunks: string[] = [];
  let streamCount = 0;
  for (const streamMatch of raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)) {
    if (++streamCount > MAX_PDF_STREAMS) break;
    const start = (streamMatch.index ?? 0) + streamMatch[0].indexOf(streamMatch[1]);
    const slice = buffer.subarray(start, start + streamMatch[1].length);
    for (const candidate of [
      () => inflateSync(slice, { maxOutputLength: MAX_INFLATE_BYTES }).toString('utf8'),
      () => slice.toString('utf8'),
    ]) {
      try {
        const text = decodePdfStrings(candidate());
        if (text) { chunks.push(text); break; }
      } catch { /* try uncompressed */ }
    }
  }
  if (!chunks.length) {
    const plain = decodePdfStrings(raw);
    if (plain) chunks.push(plain);
  }
  return chunks.join('\n').trim().slice(0, 8000);
}

export async function extractOrderUpload(input: {
  name?: string; mimeType?: string; contentBase64: string;
}): Promise<{ ok: true; text: string } | { ok: false; reason: 'empty' | 'vision_unavailable' | 'invalid'; message: string }> {
  const name = (input.name ?? '').toLowerCase();
  const mime = (input.mimeType ?? '').toLowerCase();
  const base64 = input.contentBase64.replace(/^data:[^;]+;base64,/iu, '').trim();
  if (!base64 || !/^[A-Za-z0-9+/=\r\n]+$/.test(base64)) {
    return { ok: false, reason: 'invalid', message: 'Upload a valid base64 order file.' };
  }
  const buffer = Buffer.from(base64, 'base64');
  if (!buffer.length) return { ok: false, reason: 'empty', message: 'The uploaded file is empty.' };
  if (buffer.length > 4 * 1024 * 1024) {
    return { ok: false, reason: 'invalid', message: 'Decoded file exceeds the 4 MB limit.' };
  }

  if (mime === 'text/plain' || mime === 'text/html' || name.endsWith('.txt') || name.endsWith('.html') || name.endsWith('.htm')) {
    let raw: string;
    try {
      raw = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    } catch {
      return { ok: false, reason: 'invalid', message: 'Text order files must be valid UTF-8.' };
    }
    const cleaned = (mime === 'text/html' || name.endsWith('.html') || name.endsWith('.htm'))
      ? raw.replace(/<style[\s\S]*?<\/style>/giu, ' ').replace(/<script[\s\S]*?<\/script>/giu, ' ').replace(/<[^>]+>/gu, ' ')
      : raw;
    const text = cleaned.replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').trim().slice(0, 8000);
    return text ? { ok: true, text } : { ok: false, reason: 'empty', message: 'No readable text found in that file.' };
  }

  if (mime === 'application/pdf' || name.endsWith('.pdf') || buffer.subarray(0, 4).toString('latin1') === '%PDF') {
    const text = extractPdfText(buffer);
    return text
      ? { ok: true, text }
      : { ok: false, reason: 'empty', message: 'No selectable text found in that PDF. If it is a scanned image PDF, paste the order text or upload a text order.' };
  }

  if (mime.startsWith('image/') || /\.(?:png|jpe?g|webp)$/i.test(name)) {
    const key = process.env.GROQ_API_KEY?.trim();
    const model = process.env.GROQ_VISION_MODEL?.trim();
    if (!key || !model) {
      return {
        ok: false,
        reason: 'vision_unavailable',
        message: 'Image OCR needs GROQ_VISION_MODEL configured alongside GROQ_API_KEY. Upload a .txt or digital PDF order, or paste the verbatim order text.',
      };
    }
    try {
      const mediaType = mime.startsWith('image/') ? mime : 'image/jpeg';
      const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({
          model,
          temperature: 0,
          max_completion_tokens: 1500,
          messages: [{
            role: 'user',
            content: [
              { type: 'text', text: 'Transcribe the verbatim text of this court order cleanly without adding commentary or guessing unreadable words.' },
              { type: 'image_url', image_url: { url: `data:${mediaType};base64,${base64}` } },
            ],
          }],
        }),
      });
      if (!response.ok) return { ok: false, reason: 'vision_unavailable', message: 'Image OCR could not read this photo. Paste the order text manually.' };
      const payload = await response.json() as { choices?: { message?: { content?: string } }[] };
      const text = payload.choices?.[0]?.message?.content?.trim().slice(0, 8000) ?? '';
      return text ? { ok: true, text } : { ok: false, reason: 'empty', message: 'No readable text extracted from the image.' };
    } catch {
      return { ok: false, reason: 'vision_unavailable', message: 'Image OCR timed out. Paste the order text manually.' };
    }
  }

  return { ok: false, reason: 'invalid', message: 'Unsupported file type. Upload a .txt, .html, digital .pdf, or image order.' };
}
