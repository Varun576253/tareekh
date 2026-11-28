export const monthHindi = [
  'जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून',
  'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर',
];
const monthKannada = [
  'ಜನವರಿ', 'ಫೆಬ್ರವರಿ', 'ಮಾರ್ಚ್', 'ಏಪ್ರಿಲ್', 'ಮೇ', 'ಜೂನ್',
  'ಜುಲೈ', 'ಆಗಸ್ಟ್', 'ಸೆಪ್ಟೆಂಬರ್', 'ಅಕ್ಟೋಬರ್', 'ನವೆಂಬರ್', 'ಡಿಸೆಂಬರ್',
];
const monthTelugu = [
  'జనవరి', 'ఫిబ్రవరి', 'మార్చి', 'ఏప్రిల్', 'మే', 'జూన్',
  'జులై', 'ఆగస్టు', 'సెప్టెంబర్', 'అక్టోబర్', 'నవంబర్', 'డిసెంబర్',
];
const monthLatin = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
export const weekdayHindi = ['रविवार', 'सोमवार', 'मंगलवार', 'बुधवार', 'गुरुवार', 'शुक्रवार', 'शनिवार'];
const weekdayKannada = ['ಭಾನುವಾರ', 'ಸೋಮವಾರ', 'ಮಂಗಳವಾರ', 'ಬುಧವಾರ', 'ಗುರುವಾರ', 'ಶುಕ್ರವಾರ', 'ಶನಿವಾರ'];
const weekdayTelugu = ['ఆదివారం', 'సోమవారం', 'మంగళవారం', 'బుధవారం', 'గురువారం', 'శుక్రవారం', 'శనివారం'];
const weekdayLatin = ['Ravivaar', 'Somvaar', 'Mangalvaar', 'Budhvaar', 'Guruvaar', 'Shukravaar', 'Shanivaar'];

export function latinDigits(text: string): string {
  return text.replace(/[०-९]/g, (character) => String(character.charCodeAt(0) - 0x0966));
}

function canonicalDate(year: number, month: number, day: number): string | null {
  if (year < 1900 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

export function parseDate(text: string): string | null {
  const normalized = latinDigits(text.trim().normalize('NFC'));
  const iso = normalized.match(/^(\d{4})-(\d{2})-(\d{2})$/u);
  if (iso) return canonicalDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const dayFirst = normalized.match(/^(\d{1,2})([./-])(\d{1,2})\2(\d{4})$/u);
  if (dayFirst) return canonicalDate(Number(dayFirst[4]), Number(dayFirst[3]), Number(dayFirst[1]));
  const dayNamed = normalized.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([\p{L}\p{M}]+),?\s+(\d{4})$/iu);
  const monthNamed = normalized.match(/^([\p{L}\p{M}]+)\s+(\d{1,2}),?\s+(\d{4})$/u);
  if (!dayNamed && !monthNamed) return null;
  const monthName = (dayNamed ? dayNamed[2] : monthNamed![1]).toLowerCase();
  const month = monthLatin.findIndex((name, index) =>
    name.toLowerCase() === monthName || name.toLowerCase().slice(0, 3) === monthName
    || monthHindi[index].replace(/\u093c/g, '') === monthName.replace(/\u093c/g, ''),
  );
  return canonicalDate(Number(dayNamed?.[3] ?? monthNamed![3]), month + 1, Number(dayNamed?.[1] ?? monthNamed![2]));
}

export function dateMentioned(text: string, iso: string): boolean {
  const candidates = latinDigits(text).match(
    /(?<![\p{L}\d])(?:\d{4}-\d{2}-\d{2}|\d{1,2}[./-]\d{1,2}[./-]\d{4}|\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?[\p{L}\p{M}]+,?\s+\d{4}|[\p{L}\p{M}]+\s+\d{1,2},?\s+\d{4})(?![\p{L}\d])/giu,
  );
  return candidates?.some((candidate) => parseDate(candidate) === iso) ?? false;
}

export function describeDate(iso: string) {
  const date = new Date(iso + 'T00:00:00Z');
  const day = date.getUTCDate();
  const month = date.getUTCMonth();
  const year = date.getUTCFullYear();
  const weekday = date.getUTCDay();
  return {
    hindi: day + ' ' + monthHindi[month] + ' ' + year,
    kannada: day + ' ' + monthKannada[month] + ' ' + year,
    telugu: day + ' ' + monthTelugu[month] + ' ' + year,
    latin: day + ' ' + monthLatin[month] + ' ' + year,
    weekdayHindi: weekdayHindi[weekday],
    weekdayKannada: weekdayKannada[weekday],
    weekdayTelugu: weekdayTelugu[weekday],
    weekdayLatin: weekdayLatin[weekday],
  };
}

export function indiaDate(instant: string): string {
  const indiaOffset = 330 * 60_000;
  return new Date(Date.parse(instant) + indiaOffset).toISOString().slice(0, 10);
}

export function reminderTime(hearingDate: string): string {
  const previousDay = new Date(Date.parse(hearingDate + 'T00:00:00Z') - 86_400_000).toISOString().slice(0, 10);
  return new Date(previousDay + 'T18:00:00+05:30').toISOString();
}
