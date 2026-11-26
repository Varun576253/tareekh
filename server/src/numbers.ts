import { latinDigits } from './dates.js';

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
  ['gyarah', '11'], ['gyaarah', '11'], ['ग्यारह', '11'], ['eleven', '11'],
  ['barah', '12'], ['baarah', '12'], ['bara', '12'], ['baarha', '12'], ['बारह', '12'], ['बारहा', '12'], ['twelve', '12'],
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
    const mapped = /^\d+$/u.test(token) ? token : digits.get(token) ?? pairs.get(token);
    if (mapped === undefined) return null;
    result.push(mapped);
  }
  const compact = result.join('');
  return /^\d{4}$/u.test(compact) ? compact : null;
}

export function parseCaseChoice(text: string): number | null {
  const ignored = new Set([
    'case', 'केस', 'मुकदमा', 'maamla', 'mamla', 'मामला', 'number', 'नंबर',
    'option', 'विकल्प', 'wala', 'waala', 'वाला', 'वाली', 'choose', 'दबाइए', 'dabaiye', 'dabaaiye',
  ]);
  const tokens = words(text).filter((word) => !ignored.has(word));
  if (tokens.length !== 1) return null;
  const word = tokens[0];
  const value = ordinal.get(word) ?? Number(digits.get(word) ?? word);
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}
