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
