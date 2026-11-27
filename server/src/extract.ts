import { parseDate } from './dates.js';

export type OrderDraftSuggestion = {
  date?: { value: string; quote: string };
  document?: { role: 'plaintiff' | 'defendant'; action: 'file' | 'bring'; name: string; gloss: string; certified: boolean; quote: string };
  attendance?: { role: 'plaintiff' | 'defendant'; quote: string };
  direction?: { text: string; gloss: string; quote: string };
};

const dateTriggerRe = /(?:(?:List|Put\s+up|Fixed|Adjourned|Posted|Next\s+date)\s+(?:on|for|to)\s+|दिनांक\s+)(\d{1,2}[./-]\d{1,2}[./-]\d{4}|\d{4}-\d{2}-\d{2}|[०-९]{1,2}[./-][०-९]{1,2}[./-][०-९]{4})(?:\s*को\s*पेश\s*हो)?\.?/iu;

export function extractOrderDrafts(rawText: string): OrderDraftSuggestion {
  const suggestion: OrderDraftSuggestion = {};
  const trigger = rawText.match(dateTriggerRe);
  if (trigger) {
    const parsed = parseDate(trigger[1]);
    if (parsed) suggestion.date = { value: parsed, quote: trigger[0] };
  } else {
    const anyDate = rawText.match(/\b(\d{4}-\d{2}-\d{2}|\d{1,2}[./-]\d{1,2}[./-]\d{4})\b/);
    if (anyDate) {
      const parsed = parseDate(anyDate[1]);
      if (parsed) suggestion.date = { value: parsed, quote: anyDate[0] };
    }
  }

  const docMatch = rawText.match(/(?:(Plaintiff|Defendant)\s+to\s+(file|bring)\s+(certified\s+copy\s+of\s+)?([A-Za-z][A-Za-z\s-]{1,40})\.?)/i);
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

  const firstSentence = rawText.split(/(?<=[.।])\s+/)[0]?.trim();
  if (firstSentence) {
    const directionPresets: [RegExp, string, string][] = [
      [/\b(?:PE|plaintiff\s+evidence)\b/i, 'वादी के गवाह व सबूत के लिए तारीख़ लगी है।', 'Vaadi ke gawaah va saboot ke liye tareekh lagi hai.'],
      [/\b(?:DE|defendant\s+evidence)\b/i, 'प्रतिवादी के गवाह व सबूत के लिए तारीख़ लगी है।', 'Prativaadi ke gawaah va saboot ke liye tareekh lagi hai.'],
      [/\bawaited\b/i, 'अदालत में दस्तावेज़ या रिपोर्ट का इंतज़ार है।', 'Adaalat mein dastaavez ya report ka intezaar hai.'],
      [/\badjourned\b|सुनवाई आगे/u, 'मामले की सुनवाई आगे बढ़ाई गई।', 'Maamle ki sunwai aage badhai gayi.'],
    ];
    const preset = directionPresets.find(([re]) => re.test(rawText));
    suggestion.direction = {
      text: preset?.[0] ? preset[1] : '',
      gloss: preset?.[0] ? preset[2] : '',
      quote: firstSentence,
    };
  }

  return suggestion;
}
