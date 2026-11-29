import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { extractOrderDrafts } from '../src/extract.js';
import { detectIntent } from '../src/intents.js';
import { maskSensitiveNumbers, parsePin } from '../src/numbers.js';
import { sarvamStatus, transcribe } from '../src/sarvam.js';

const score = (hits: number, total: number) => total ? Number((hits * 100 / total).toFixed(1)) : null;

function words(text: string) {
  return text.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
}

function edits(reference: string[], hypothesis: string[]) {
  let previous = Array.from({ length: hypothesis.length + 1 }, (_, index) => index);
  for (const [index, word] of reference.entries()) {
    const row = [index + 1];
    for (const [column, value] of hypothesis.entries()) {
      row.push(Math.min(row[column] + 1, previous[column + 1] + 1, previous[column] + Number(word !== value)));
    }
    previous = row;
  }
  return previous[hypothesis.length];
}

type Prompt = {
  speaker: string;
  language: string;
  reference: string;
  expected: string;
};

type SpeechTrial = Prompt & {
  hypothesis: string;
};

type CarrierTrial = SpeechTrial & { recognizer: string; latencyMs: number };
type AudioTrial = Prompt & { audio: string };

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function speechScore(trials: SpeechTrial[]) {
  const expectedWords = trials.reduce((total, row) => total + words(row.reference).length, 0);
  const wordErrors = trials.reduce((total, row) => total + edits(words(row.reference), words(row.hypothesis)), 0);
  const isPin = ({ expected }: Prompt) => /^\d{4}$/.test(expected);
  function accuracy(group: SpeechTrial[]) {
    const correct = group.filter((row) => isPin(row)
      ? parsePin(row.hypothesis) === row.expected : detectIntent(row.hypothesis) === row.expected).length;
    return score(correct, group.length);
  }
  const intentTrials = trials.filter((row) => !isPin(row));
  const awadhi = intentTrials.filter(({ language }) => language.toLowerCase() === 'awadhi');
  const awadhiHinglish = intentTrials.filter(({ language }) => /^(awadhi|hinglish)$/i.test(language));
  return {
    utterances: trials.length,
    speakers: new Set(trials.map((row) => row.speaker)).size,
    wordErrorRatePercent: score(wordErrors, expectedWords),
    pinAccuracyPercent: accuracy(trials.filter(isPin)),
    intentAccuracyPercent: accuracy(intentTrials),
    awadhiIntentTrials: awadhi.length,
    awadhiIntentAccuracyPercent: accuracy(awadhi),
    awadhiHinglishIntentTrials: awadhiHinglish.length,
    awadhiHinglishIntentAccuracyPercent: accuracy(awadhiHinglish),
  };
}

function speech(rows: CarrierTrial[]) {
  const results = Object.create(null) as Record<string, unknown>;
  for (const recognizer of new Set(rows.map((row) => row.recognizer))) {
    const trials = rows.filter((row) => row.recognizer === recognizer);
    results[recognizer] = {
      ...speechScore(trials),
      medianTurnLatencyMs: median(trials.map((row) => row.latencyMs)),
    };
  }
  return results;
}

function isPhoneWav(wav: Buffer) {
  if (wav.length > 2 * 1024 * 1024 || wav.toString('ascii', 0, 4) !== 'RIFF'
    || wav.toString('ascii', 8, 12) !== 'WAVE') return false;
  let byteRate = 0;
  let dataSize = 0;
  for (let offset = 12; offset + 8 <= wav.length;) {
    const length = wav.readUInt32LE(offset + 4);
    const start = offset + 8;
    if (start + length > wav.length) return false;
    const kind = wav.toString('ascii', offset, offset + 4);
    if (kind === 'fmt ' && length >= 16) {
      if (wav.readUInt16LE(start + 2) !== 1 || wav.readUInt32LE(start + 4) !== 8000) return false;
      byteRate = wav.readUInt32LE(start + 8);
    }
    if (kind === 'data') dataSize += length;
    offset = start + length + (length % 2);
  }
  return byteRate > 0 && dataSize > 0 && dataSize < 30 * byteRate;
}

async function audio(rows: AudioTrial[], directory: string) {
  if (sarvamStatus().status !== 'configured') throw new Error('Set SARVAM_API_KEY in your environment.');
  const paths = rows.map(({ audio: filename }, index) => {
    const path = resolve(directory, filename);
    if (statSync(path).size > 2 * 1024 * 1024 || !isPhoneWav(readFileSync(path))) {
      throw new Error(`Audio row ${index + 1} needs an 8 kHz mono WAV under 30 seconds.`);
    }
    return path;
  });
  const transcripts: SpeechTrial[] = [];
  const requestTimes: number[] = [];
  for (const [index, row] of rows.entries()) {
    const wav = readFileSync(paths[index]);
    const start = performance.now();
    const { text } = await transcribe(wav, 'audio/wav').catch(() => {
      throw new Error(`Saaras request failed for audio row ${index + 1}.`);
    });
    requestTimes.push(performance.now() - start);
    transcripts.push({ ...row, hypothesis: text });
  }
  return { Saaras: { ...speechScore(transcripts), medianRecognitionRequestMs: Math.round(median(requestTimes)) } };
}

type Role = 'plaintiff' | 'defendant';
type DocumentDirection = { role: Role; action: 'file' | 'bring'; name: string; certified: boolean };
type OrderTrial = {
  text: string;
  hearingDate: string | null;
  document?: DocumentDirection | null;
  attendance?: Role | null;
};

function fieldScore<T>(pairs: { actual: T | undefined; expected: T | null }[], equal: (a: T, b: T) => boolean) {
  const proposed = pairs.filter(({ actual }) => actual !== undefined).length;
  const expected = pairs.filter(({ expected }) => expected !== null).length;
  const correct = pairs.filter((pair) => pair.actual !== undefined && pair.expected !== null && equal(pair.actual, pair.expected)).length;
  return { annotated: pairs.length, proposed, expected, correct, precisionPercent: score(correct, proposed), recallPercent: score(correct, expected) };
}

function orders(rows: OrderTrial[]) {
  const annotated = rows.map((row) => ({ row, draft: extractOrderDrafts(row.text) }));
  return {
    orders: rows.length,
    hearingDate: fieldScore(annotated.map(({ row, draft }) => ({ actual: draft.date?.value, expected: row.hearingDate })), (a, b) => a === b),
    document: fieldScore<DocumentDirection>(annotated.flatMap(({ row, draft }) => row.document === undefined ? []
      : [{ actual: draft.document && { ...draft.document, name: draft.document.gloss }, expected: row.document }]),
    (a, b) => a.role === b.role && a.action === b.action && a.certified === b.certified
      && words(a.name).join(' ') === words(b.name).join(' ')),
    attendance: fieldScore(annotated.flatMap(({ row, draft }) => row.attendance === undefined ? []
      : [{ actual: draft.attendance?.role, expected: row.attendance }]), (a, b) => a === b),
  };
}

function runBuiltInSuite() {
  const root = resolve(dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../..');
  const utterances = JSON.parse(readFileSync(resolve(root, 'server/test/utterances.json'), 'utf8')) as { utterance: string; intent: string }[];
  const byIntent = new Map<string, { total: number; hit: number; misses: string[] }>();
  let totalHits = 0;
  for (const row of utterances) {
    const predicted = detectIntent(row.utterance);
    const bucket = byIntent.get(row.intent) ?? { total: 0, hit: 0, misses: [] };
    bucket.total += 1;
    if (predicted === row.intent) {
      bucket.hit += 1;
      totalHits += 1;
    } else {
      bucket.misses.push(`"${row.utterance}" -> ${predicted}`);
    }
    byIntent.set(row.intent, bucket);
  }

  // Adversarial ambient chatter + PIN masking checks
  const chatterCases = [
    { text: 'अरे भाई एक मिनट रुकना, हाँ तो अगली तारीख़ कब है?', expected: 'next_date' },
    { text: 'अच्छा भैया सुनिए, पिछली बार क्या हुआ था', expected: 'last_order' },
    { text: 'जरा रुकना दीदी, कौन से कागज़ लाने हैं?', expected: 'documents' },
    { text: 'हाँ जी एक सेकंड, क्या मुझे ख़ुद आना होगा?', expected: 'attendance' },
    { text: 'अरे सुनिए, स्वयंसेवक से बात करवानी है', expected: 'callback' },
  ];
  const chatterHits = chatterCases.filter((c) => detectIntent(c.text) === c.expected).length;

  // Garbled / phonetic-ASR variants common in noisy village recordings
  const garbledCases = [
    { text: 'agali tarikh kab he', expected: 'next_date' },
    { text: 'kagaj kya lana hai', expected: 'documents' },
    { text: 'jaj sahab ne kya bola pichli baar', expected: 'last_order' },
    { text: 'kya mujhe khud hajir hona padega', expected: 'attendance' },
    { text: 'swayamsevak se baat karwao', expected: 'callback' },
    { text: 'kaun si kachahari mein case hai', expected: 'court_info' },
    { text: 'sab kuchh bataiye case ke baare mein', expected: 'summary' },
    { text: 'ek baar phir se bolna', expected: 'repeat' },
  ];
  const garbledMisses: string[] = [];
  let garbledHits = 0;
  for (const g of garbledCases) {
    const pred = detectIntent(g.text);
    if (pred === g.expected) garbledHits += 1;
    else garbledMisses.push(`"${g.text}" expected ${g.expected}, got ${pred}`);
  }

  const pinLeakCases = ['मेरा पिन 4567 है', 'PIN 1234', 'code 9876 hai'];
  const pinMaskHits = pinLeakCases.filter((t) => !/\d{4}/.test(maskSensitiveNumbers(t))).length;

  const orderExcerpts = JSON.parse(readFileSync(resolve(root, 'server/test/order-excerpts.json'), 'utf8')) as OrderTrial[];
  const orderReport = orders(orderExcerpts);

  const lines = [
    '# Tareekh Automated Evaluation Report',
    '',
    `Generated by \`npm run evaluate\` (${new Date().toISOString().slice(0, 10)}).`,
    '',
    '## 1. Multilingual / Dialect Intent Recognition (`utterances.json`)',
    '',
    `- **Overall Intent Accuracy:** **${score(totalHits, utterances.length)}%** (${totalHits}/${utterances.length} utterances across Hindi, Awadhi, Bhojpuri, Hinglish, and English)`,
    `- **Adversarial Ambient Chatter Accuracy:** **${score(chatterHits, chatterCases.length)}%** (${chatterHits}/${chatterCases.length})`,
    `- **Garbled / Phonetic ASR Accuracy:** **${score(garbledHits, garbledCases.length)}%** (${garbledHits}/${garbledCases.length})${garbledMisses.length ? ` (misses: ${garbledMisses.join('; ')})` : ''}`,
    `- **PIN Redaction Safety:** **${score(pinMaskHits, pinLeakCases.length)}%** (${pinMaskHits}/${pinLeakCases.length} masked before logging/handoff)`,
    '',
    '| Intent | Total | Correct | Accuracy |',
    '| :--- | ---: | ---: | ---: |',
    ...[...byIntent.entries()].map(([intent, b]) => `| \`${intent}\` | ${b.total} | ${b.hit} | ${score(b.hit, b.total)}% |`),
    '',
    '## 2. Court Order Field Extraction (`order-excerpts.json`)',
    '',
    `- **Orders evaluated:** ${orderReport.orders}`,
    `- **Hearing Date:** Precision ${orderReport.hearingDate.precisionPercent ?? 'N/A'}%, Recall ${orderReport.hearingDate.recallPercent ?? 'N/A'}%`,
    `- **Document Direction:** Precision ${orderReport.document.precisionPercent ?? 'N/A'}%, Recall ${orderReport.document.recallPercent ?? 'N/A'}%`,
    `- **Attendance Direction:** Precision ${orderReport.attendance.precisionPercent ?? 'N/A'}%, Recall ${orderReport.attendance.recallPercent ?? 'N/A'}%`,
    '',
  ];
  mkdirSync(resolve(root, 'docs'), { recursive: true });
  writeFileSync(resolve(root, 'docs/EVAL.md'), lines.join('\n'), 'utf8');

  return {
    intentAccuracyPercent: score(totalHits, utterances.length),
    utterances: utterances.length,
    chatterAccuracyPercent: score(chatterHits, chatterCases.length),
    garbledAsrAccuracyPercent: score(garbledHits, garbledCases.length),
    pinMaskingPercent: score(pinMaskHits, pinLeakCases.length),
    orders: orderReport,
    reportPath: 'docs/EVAL.md',
  };
}

const [mode, filename] = process.argv.slice(2);
if (!mode || mode === 'suite') {
  console.log(JSON.stringify(runBuiltInSuite(), null, 2));
  process.exit(0);
}
if (!filename || !['speech', 'speech-audio', 'orders'].includes(mode)) {
  throw new Error('Usage: npm run evaluate [-- suite | <speech|speech-audio|orders> <private-json-file>]');
}
const data: unknown = JSON.parse(readFileSync(filename, 'utf8'));
if (!Array.isArray(data) || !data.length) throw new Error('Supply a nonempty JSON array of annotated trials.');
const strings = (keys: string[], row: Record<string, unknown>) => keys.every((key) => typeof row[key] === 'string');
function validPrompt(row: unknown): row is Prompt {
  if (typeof row !== 'object' || row === null) return false;
  const fields = row as Record<string, unknown>;
  return ['speaker', 'language', 'expected'].every((key) => typeof fields[key] === 'string' && fields[key].trim())
    && typeof fields.reference === 'string' && words(fields.reference).length > 0;
}
if (mode === 'speech') {
  if (!data.every((row) => strings(['hypothesis', 'recognizer'], row ?? {})
    && row.recognizer.trim() && Number.isFinite(row.latencyMs) && row.latencyMs >= 0 && validPrompt(row))) {
    throw new Error('Speech trial fields are invalid. See docs/speech-eval.md.');
  }
  console.log(JSON.stringify(speech(data), null, 2));
} else if (mode === 'speech-audio') {
  if (!data.every((row) => typeof row?.audio === 'string' && row.audio.trim() && validPrompt(row))) {
    throw new Error('Audio trial fields are invalid. See docs/speech-eval.md.');
  }
  console.log(JSON.stringify(await audio(data, dirname(resolve(filename))), null, 2));
} else {
  const roles = ['plaintiff', 'defendant'];
  if (!data.every((row) => row && typeof row.text === 'string'
    && (row.hearingDate === null || typeof row.hearingDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.hearingDate))
    && (row.attendance == null || roles.includes(row.attendance))
    && (row.document == null || roles.includes(row.document.role) && ['file', 'bring'].includes(row.document.action)
      && typeof row.document.name === 'string' && row.document.name.trim() && typeof row.document.certified === 'boolean'))) {
    throw new Error('Order trial fields are invalid. See docs/eval-results.md.');
  }
  console.log(JSON.stringify(orders(data), null, 2));
}
