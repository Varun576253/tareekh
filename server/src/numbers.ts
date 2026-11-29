import { latinDigits, monthHindi } from './dates.js';

const digitWords = [
  ['zero', 'oh', 'shunya', 'sifar', 'शून्य', 'जीरो', 'ज़ीरो', 'सिफर'],
  ['one', 'ek', 'eik', 'एक', 'वन'],
  ['two', 'do', 'dou', 'दो', 'टू'],
  ['three', 'teen', 'tin', 'तीन', 'थ्री'],
  ['four', 'char', 'chaar', 'car', 'चार', 'फोर'],
  ['five', 'panch', 'paanch', 'पांच', 'पाँच', 'फाइव'],
  ['six', 'chhe', 'che', 'chhah', 'chha', 'छह', 'छः', 'छे', 'सिक्स'],
  ['seven', 'sat', 'saat', 'सात', 'सेवन'],
  ['eight', 'aath', 'ath', 'आठ', 'एट'],
  ['nine', 'nau', 'nav', 'नौ', 'नाइन'],
];
const digits = new Map(digitWords.flatMap((variants, digit) => variants.map((word) => [word, String(digit)] as const)));
const pairs = new Map([
  ['ten', '10'], ['das', '10'], ['दस', '10'],
  ['gyarah', '11'], ['gyaarah', '11'], ['ग्यारह', '11'], ['eleven', '11'],
  ['barah', '12'], ['baarah', '12'], ['bara', '12'], ['baarha', '12'], ['बारह', '12'], ['बारहा', '12'], ['twelve', '12'],
  ['thirteen', '13'], ['terah', '13'], ['तेरह', '13'],
  ['fourteen', '14'], ['chaudah', '14'], ['चौदह', '14'],
  ['fifteen', '15'], ['pandrah', '15'], ['पंद्रह', '15'],
  ['sixteen', '16'], ['solah', '16'], ['सोलह', '16'],
  ['seventeen', '17'], ['satrah', '17'], ['सत्रह', '17'],
  ['eighteen', '18'], ['atharah', '18'], ['अठारह', '18'],
  ['nineteen', '19'], ['unnis', '19'], ['उन्नीस', '19'],
  ['teis', '23'], ['teyis', '23'], ['तेईस', '23'],
  ['chauntis', '34'], ['chautees', '34'], ['chautis', '34'], ['चौंतीस', '34'], ['चौतीस', '34'],
  ['paintalis', '45'], ['पैंतालीस', '45'],
  ['chhappan', '56'], ['chappan', '56'], ['छप्पन', '56'],
  ['sadsath', '67'], ['sarsath', '67'], ['सड़सठ', '67'], ['सरसठ', '67'],
  ['athattar', '78'], ['अठहत्तर', '78'],
  ['navasi', '89'], ['nawasi', '89'], ['नवासी', '89'],
  ['nabbe', '90'], ['नब्बे', '90'],
  ['baais', '22'], ['bais', '22'], ['बाईस', '22'], ['बाइस', '22'],
  ['teintis', '33'], ['तैंतीस', '33'],
]);
const tens = new Map([
  ['twenty', '2'], ['thirty', '3'], ['forty', '4'], ['fifty', '5'],
  ['sixty', '6'], ['seventy', '7'], ['eighty', '8'], ['ninety', '9'],
]);
const ordinal = new Map([
  ['first', 1], ['pehla', 1], ['pahla', 1], ['pehli', 1], ['पहला', 1], ['पहली', 1],
  ['second', 2], ['doosra', 2], ['dusra', 2], ['doosri', 2], ['दूसरा', 2], ['दूसरी', 2],
  ['third', 3], ['teesra', 3], ['tisra', 3], ['तीसरा', 3],
  ['fourth', 4], ['chautha', 4], ['चौथा', 4],
  ['fifth', 5], ['paanchva', 5], ['पाँचवाँ', 5], ['पांचवां', 5],
]);

function words(text: string): string[] {
  return latinDigits(text.normalize('NFC').toLowerCase()).match(/[\p{L}\p{M}\d]+/gu) ?? [];
}

export function parsePin(text: string): string | null {
  const all = words(text);
  const leadIn = new Set(['mera', 'meri', 'मेरा', 'मेरी', 'my', 'pin', 'पिन', 'code', 'कोड', 'number', 'नंबर', 'is', 'hai', 'है']);
  let start = 0;
  let end = all.length;
  while (leadIn.has(all[start])) start++;
  while (end > start && (all[end - 1] === 'है' || all[end - 1] === 'hai')) end--;
  const tokens = all.slice(start, end);
  const result: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token === 'double' || token === 'डबल') {
      const next = tokens[++i];
      const digit = next && (/^\d$/u.test(next) ? next : digits.get(next));
      if (!digit) return null;
      result.push(digit, digit);
      continue;
    }
    const tenDigit = tens.get(token);
    if (tenDigit !== undefined) {
      const next = tokens[i + 1];
      const unitDigit = next && (/^[1-9]$/u.test(next) ? next : digits.get(next));
      if (unitDigit && unitDigit !== '0') {
        i++;
        result.push(tenDigit, unitDigit);
      } else {
        result.push(tenDigit, '0');
      }
      continue;
    }
    const mapped = /^\d+$/u.test(token) ? token : digits.get(token) ?? pairs.get(token);
    if (mapped === undefined) return null;
    result.push(mapped);
  }
  const compact = result.join('');
  return /^\d{4}$/u.test(compact) ? compact : null;
}

/** Removes common conversational lead-ins and rural ambient chatter before a question. */
export function stripAmbientChatter(text: string): string {
  return text
    .normalize('NFC')
    .replace(/(?:(?:^|[,।!?]\s*)(?:अरे|अच्छा|हाँ\s*तो|हां\s*तो|सुनो|सुनिए|एक\s*मिनट(?:\s*रुक(?:ो|िए|ना))?|रुक(?:ो|िए|ना)|भाई|भैया|दीदी|मैडम|सर|देखो|देखिए|चुप\s*रह[ोिए]|hello|excuse me|one minute|wait(?:\s+a\s+minute)?|ok(?:ay)?|achha|accha|arey|haan\s*to|suno|bhaiya)(?:\s+(?:भाई|भैया|दीदी|मैडम|सर|एक\s*मिनट|रुक(?:ो|िए|ना)|चुप\s*रह[ोिए]|तो))*[,।!?\s]*)+/giu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Masks PIN/OTP digits and long numeric identifiers while leaving case/year numbers intact. */
export function maskSensitiveNumbers(text: string): string {
  return latinDigits(text)
    .replace(/(?:\b(?:pin|otp|code|passcode)\b|पिन|ओटीपी|कोड)\s*(?:है|is|:|=)?\s*(?:\d[\s-]*){3,6}/giu, (m) => m.replace(/\d/g, '•'))
    .replace(/(?:\d[\s-]*){3,6}(?=\s*(?:\b(?:pin|otp|code|passcode)\b|पिन|ओटीपी|कोड))/giu, (m) => m.replace(/\d/g, '•'))
    .replace(/\b\d{6,}\b/g, (m) => '•'.repeat(m.length));
}

export function parseCaseChoice(text: string): number | null {
  const cleaned = stripAmbientChatter(text);
  const tokens = words(cleaned);
  const nonCaseContext = new Set([
    'order', 'आदेश', 'section', 'धारा', 'december', 'दिसंबर', 'january', 'जनवरी',
    'november', 'नवंबर', 'rupees', 'रुपये', 'rs', 'page', 'पृष्ठ', 'notice', 'नोटिस',
  ]);
  if (tokens.some((token) => nonCaseContext.has(token))) return null;
  const ignored = new Set([
    'case', 'केस', 'मुकदमा', 'maamla', 'mamla', 'मामला', 'number', 'नंबर',
    'option', 'विकल्प', 'wala', 'waala', 'वाला', 'वाली', 'choose', 'दबाइए', 'dabaiye', 'dabaaiye',
    'is', 'this', 'my', 'the', 'please', 'open', 'select', 'pick', 'tell',
    'इस', 'यह', 'ये', 'वह', 'वो', 'मेरा', 'मेरी', 'अपना', 'खोलो', 'खोलिए', 'चुनिए', 'बताओ', 'बताइए', 'सुनाओ', 'सुनना', 'है', 'करो',
    'haan', 'han', 'ji', 'ok', 'okay', 'achha', 'accha', 'arey', 'bhaiya', 'bhai', 'madam', 'sir', 'bata', 'batana', 'dijiye', 'kar', 'kijiye',
    'हाँ', 'हां', 'जी', 'अच्छा', 'अरे', 'भाई', 'भैया', 'दीदी', 'मैडम', 'सर', 'बता', 'दीजिए', 'कर', 'कीजिए', 'का', 'की', 'के', 'को', 'में', 'से',
  ]);
  const remaining = tokens.filter((word) => !ignored.has(word));
  if (remaining.length !== 1) return null;
  const word = remaining[0];
  const value = ordinal.get(word) ?? Number(digits.get(word) ?? word);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

const hindiDigits = ['शून्य', 'एक', 'दो', 'तीन', 'चार', 'पाँच', 'छह', 'सात', 'आठ', 'नौ'];
const latinDigitNames = ['shunya', 'ek', 'do', 'teen', 'chaar', 'paanch', 'chhe', 'saat', 'aath', 'nau'];
const devanagariLetters: Record<string, string> = {
  A: 'ए', B: 'बी', C: 'सी', D: 'डी', E: 'ई', F: 'एफ़', G: 'जी', H: 'एच', I: 'आई',
  J: 'जे', K: 'के', L: 'एल', M: 'एम', N: 'एन', O: 'ओ', P: 'पी', Q: 'क्यू', R: 'आर',
  S: 'एस', T: 'टी', U: 'यू', V: 'वी', W: 'डब्ल्यू', X: 'एक्स', Y: 'वाई', Z: 'ज़ेड',
};

const hindiUnderHundred = [
  'शून्य', 'एक', 'दो', 'तीन', 'चार', 'पाँच', 'छह', 'सात', 'आठ', 'नौ',
  'दस', 'ग्यारह', 'बारह', 'तेरह', 'चौदह', 'पंद्रह', 'सोलह', 'सत्रह', 'अठारह', 'उन्नीस',
  'बीस', 'इक्कीस', 'बाईस', 'तेईस', 'चौबीस', 'पच्चीस', 'छब्बीस', 'सत्ताईस', 'अट्ठाईस', 'उनतीस',
  'तीस', 'इकतीस', 'बत्तीस', 'तैंतीस', 'चौंतीस', 'पैंतीस', 'छत्तीस', 'सैंतीस', 'अड़तीस', 'उनतालीस',
  'चालीस', 'इकतालीस', 'बयालीस', 'तैंतालीस', 'चौवालीस', 'पैंतालीस', 'छियालीस', 'सैंतालीस', 'अड़तालीस', 'उनचास',
  'पचास', 'इक्यावन', 'बावन', 'तिरेपन', 'चौवन', 'पचपन', 'छप्पन', 'सत्तावन', 'अट्ठावन', 'उनसठ',
  'साठ', 'इकसठ', 'बासठ', 'तिरेसठ', 'चौंसठ', 'पैंसठ', 'छियासठ', 'सड़सठ', 'अड़सठ', 'उनहत्तर',
  'सत्तर', 'इकहत्तर', 'बहत्तर', 'तिहत्तर', 'चौहत्तर', 'पचहत्तर', 'छियत्तर', 'सतहत्तर', 'अठहत्तर', 'उनासी',
  'अस्सी', 'इक्यासी', 'बयासी', 'तिरासी', 'चौरासी', 'पचासी', 'छियासी', 'सत्तासी', 'अट्ठासी', 'नवासी',
  'नब्बे', 'इक्यानवे', 'बानवे', 'तिरानवे', 'चौरानवे', 'पचानवे', 'छियानवे', 'सत्तानवे', 'अट्ठानवे', 'निन्यानवे',
];

export function toSpokenHindi(n: number): string {
  if (!Number.isInteger(n) || n < 0) return String(n);
  if (n < 100) return hindiUnderHundred[n];
  if (n === 100) return 'सौ';
  if (n < 1000) {
    const h = Math.floor(n / 100);
    const rem = n % 100;
    return `${hindiUnderHundred[h]} सौ${rem ? ' ' + toSpokenHindi(rem) : ''}`;
  }
  if (n < 100_000) {
    const k = Math.floor(n / 1000);
    const rem = n % 1000;
    return `${toSpokenHindi(k)} हज़ार${rem ? ' ' + toSpokenHindi(rem) : ''}`;
  }
  return String(n).split('').map((d) => hindiDigits[Number(d)]).join(' ');
}

export function spokenHindiDate(iso: string): string {
  const date = new Date(iso + 'T00:00:00Z');
  const day = date.getUTCDate();
  const month = date.getUTCMonth();
  const year = date.getUTCFullYear();
  return `${toSpokenHindi(day)} ${monthHindi[month]}, ${toSpokenHindi(year)}`;
}

export function speakDigitsHindi(value: string): string {
  return latinDigits(value).replace(/\D/g, '').split('').map((d) => hindiDigits[Number(d)]).join(' ');
}

export function phoneSafeHindi(text: string): string {
  const normalized = latinDigits(text)
    .replace(/Civil Judge \(Sr\. Div\.\), Sitapur/gi, 'सिविल जज सीनियर डिवीज़न, सीतापुर')
    .replace(/\b(\d{4})\b/g, (_, y) => toSpokenHindi(Number(y)))
    .replace(/\b\d+\b/g, (num) => {
      const val = Number(num);
      return num.length <= 2 && val <= 100 ? toSpokenHindi(val) : speakDigitsHindi(num);
    })
    .replace(/[A-Za-z]+/g, (word) => word.toUpperCase().split('').map((c) => devanagariLetters[c] ?? '').join(' '))
    .replace(/\//g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return normalized;
}

export function speakCaseNumber(caseNo: string): { hindi: string; gloss: string } {
  const spaced = caseNo.trim().replace(/\//g, ' ');
  const tokens = spaced.split(/\s+/);
  const hiParts: string[] = [];
  const laParts: string[] = [];
  for (const token of tokens) {
    if (/^[A-Za-z]+$/.test(token)) {
      hiParts.push(token.toUpperCase().split('').map((c) => devanagariLetters[c] ?? c).join(' '));
      laParts.push(token.toUpperCase().split('').join(' '));
    } else if (/^\d+$/.test(token)) {
      hiParts.push(token.split('').map((d) => hindiDigits[Number(d)]).join(' '));
      laParts.push(token.split('').map((d) => latinDigitNames[Number(d)]).join(' '));
    } else {
      hiParts.push(token);
      laParts.push(token);
    }
  }
  return { hindi: hiParts.join(', '), gloss: laParts.join(', ') };
}
