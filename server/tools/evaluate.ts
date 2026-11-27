import { readFileSync } from 'node:fs';
import { extractOrderDrafts } from '../src/extract.js';
import { detectIntent } from '../src/intents.js';
import { parsePin } from '../src/numbers.js';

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

type SpeechTrial = {
  speaker: string;
  language: string;
  reference: string;
  expected: string;
  hypothesis: string;
  recognizer: string;
  latencyMs: number;
};

function speech(rows: SpeechTrial[]) {
  const results = Object.create(null) as Record<string, unknown>;
  for (const recognizer of new Set(rows.map((row) => row.recognizer))) {
    const trials = rows.filter((row) => row.recognizer === recognizer);
    const latencies = trials.map((row) => row.latencyMs).sort((a, b) => a - b);
    const middle = Math.floor(latencies.length / 2);
    const expectedWords = trials.reduce((total, row) => total + words(row.reference).length, 0);
    const wordErrors = trials.reduce((total, row) => total + edits(words(row.reference), words(row.hypothesis)), 0);
    function accuracy(group: SpeechTrial[]) {
      const correct = group.filter(({ expected, hypothesis }) =>
        /^\d{4}$/.test(expected) ? parsePin(hypothesis) === expected : detectIntent(hypothesis) === expected).length;
      return score(correct, group.length);
    }
    results[recognizer] = {
      utterances: trials.length,
      speakers: new Set(trials.map((row) => row.speaker)).size,
      wordErrorRatePercent: score(wordErrors, expectedWords),
      pinAccuracyPercent: accuracy(trials.filter((row) => /^\d{4}$/.test(row.expected))),
      intentAccuracyPercent: accuracy(trials.filter((row) => !/^\d{4}$/.test(row.expected))),
      awadhiIntentAccuracyPercent: accuracy(trials.filter((row) => row.language === 'Awadhi')),
      medianTurnLatencyMs: latencies.length % 2 ? latencies[middle] : (latencies[middle - 1] + latencies[middle]) / 2,
    };
  }
  return results;
}

type OrderTrial = { text: string; hearingDate: string | null };

function orders(rows: OrderTrial[]) {
  let proposed = 0;
  let expected = 0;
  let correct = 0;
  for (const row of rows) {
    const guess = extractOrderDrafts(row.text).date?.value;
    if (guess) proposed++;
    if (row.hearingDate) expected++;
    if (guess && guess === row.hearingDate) correct++;
  }
  return { orders: rows.length, proposed, expected, correct, precisionPercent: score(correct, proposed), recallPercent: score(correct, expected) };
}

const [mode, filename] = process.argv.slice(2);
if (!filename || (mode !== 'speech' && mode !== 'orders')) {
  throw new Error('Usage: npm run evaluate -- <speech|orders> <private-json-file>');
}
const data: unknown = JSON.parse(readFileSync(filename, 'utf8'));
if (!Array.isArray(data) || !data.length) throw new Error('Supply a nonempty JSON array of annotated trials.');
const strings = (keys: string[], row: Record<string, unknown>) => keys.every((key) => typeof row[key] === 'string');
if (mode === 'speech') {
  if (!data.every((row) => row && strings(['speaker', 'language', 'reference', 'expected', 'hypothesis', 'recognizer'], row)
    && Number.isFinite(row.latencyMs) && row.latencyMs >= 0 && words(row.reference).length)) {
    throw new Error('Speech trial fields are invalid. See docs/speech-eval.md.');
  }
  console.log(JSON.stringify(speech(data), null, 2));
} else {
  if (!data.every((row) => row && typeof row.text === 'string'
    && (row.hearingDate === null || typeof row.hearingDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(row.hearingDate)))) {
    throw new Error('Order trial fields are invalid. See docs/eval-results.md.');
  }
  console.log(JSON.stringify(orders(data), null, 2));
}
