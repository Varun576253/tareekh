import type { Db, FactKind, PartyRole, Role } from './db.js';
import { nowIso } from './db.js';
import { dateMentioned, describeDate, indiaDate, parseDate } from './dates.js';
import { findGlossaryTermsInOrder } from './glossary.js';
import type { AnswerIntent } from './intents.js';
import { phoneSafeHindi, speakCaseNumber, spokenHindiDate } from './numbers.js';

export type { AnswerIntent } from './intents.js';

export type Source = {
  kind: 'order' | 'metadata';
  date: string;
  text: string;
  reviewer: string;
  verifiedAt: string;
  expiresAt: string;
  supportingText?: string;
};
type Failure = 'missing' | 'stale' | 'conflict' | 'restricted';
export type Answer = {
  text: string;
  gloss: string;
  english: string;
  kannada?: string;
  telugu?: string;
  answered: boolean;
  source?: Source;
  reason?: Failure;
};

type OrderRow = {
  id: number;
  case_id: number;
  order_date: string;
  raw_text: string;
  verified: number;
  reviewer: string | null;
  verified_at: string | null;
  review_expires_at: string | null;
};

type FactRow = {
  id: number;
  kind: FactKind;
  value_json: string;
  party_role: PartyRole | null;
  supporting_text: string;
  source_order_id: number | null;
  source_metadata_id: number | null;
  status: 'approved' | 'pending' | 'conflict';
  verified_at: string | null;
  expires_at: string | null;
  source_case_id: number | null;
  source_date: string | null;
  source_text: string | null;
  source_reviewed: number | null;
  source_reviewer: string | null;
  source_verified_at: string | null;
  source_expires_at: string | null;
};

const factsQuery = '\n'
  + 'SELECT f.*, COALESCE(o.case_id,m.case_id) AS source_case_id, COALESCE(o.order_date,m.record_date) AS source_date,\n'
  + '  COALESCE(o.raw_text,m.raw_text) AS source_text, COALESCE(o.verified,m.verified) AS source_reviewed,\n'
  + '  COALESCE(o.reviewer,m.reviewer) AS source_reviewer, COALESCE(o.verified_at,m.verified_at) AS source_verified_at,\n'
  + '  COALESCE(o.review_expires_at,m.review_expires_at) AS source_expires_at\n'
  + 'FROM facts f LEFT JOIN orders o ON f.source_order_id = o.id LEFT JOIN case_metadata m ON f.source_metadata_id = m.id\n'
  + 'WHERE f.case_id = ? AND f.kind = ? AND f.superseded_at IS NULL\n';

function readFacts(db: Db, caseId: number, kind: FactKind, orderId?: number): FactRow[] {
  const query = factsQuery + (orderId === undefined ? '' : 'AND f.source_order_id = ? ') + 'ORDER BY f.id';
  return db.prepare(query).all(...(orderId === undefined ? [caseId, kind] : [caseId, kind, orderId])) as FactRow[];
}

function valueOf(fact: FactRow): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(fact.value_json);
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function reviewStatus(
  checked: string | null, expiry: string | null, now: string,
): 'current' | 'stale' | 'missing' {
  const checkedAt = Date.parse(checked ?? '');
  const expiresAt = Date.parse(expiry ?? '');
  const currentAt = Date.parse(now);
  if (!Number.isFinite(checkedAt) || !Number.isFinite(expiresAt) || !Number.isFinite(currentAt)
    || checkedAt > currentAt || expiresAt <= checkedAt) return 'missing';
  return expiresAt > currentAt ? 'current' : 'stale';
}

function validateFacts(facts: FactRow[], caseId: number, now: string): Failure | null {
  if (facts.some((fact) => fact.status === 'conflict')) return 'conflict';
  if (!facts.length) return 'missing';
  let stale = false;
  for (const fact of facts) {
    if (fact.status !== 'approved' || fact.source_case_id !== caseId || fact.source_reviewed !== 1
      || !fact.source_date || parseDate(fact.source_date) !== fact.source_date
      || fact.source_date > indiaDate(now) || !fact.source_text?.trim() || !fact.source_reviewer?.trim()) return 'missing';
    const factReview = reviewStatus(fact.verified_at, fact.expires_at, now);
    const sourceReview = reviewStatus(fact.source_verified_at, fact.source_expires_at, now);
    if (factReview === 'missing' || sourceReview === 'missing') return 'missing';
    stale ||= factReview === 'stale' || sourceReview === 'stale';
  }
  return stale ? 'stale' : null;
}

function sourceFromFact(fact: FactRow): Source {
  return {
    kind: fact.source_order_id !== null ? 'order' : 'metadata',
    date: fact.source_date!,
    text: fact.source_text!,
    reviewer: fact.source_reviewer!,
    verifiedAt: fact.verified_at!,
    expiresAt: Date.parse(fact.expires_at!) < Date.parse(fact.source_expires_at!) ? fact.expires_at! : fact.source_expires_at!,
    ...(fact.supporting_text ? { supportingText: fact.supporting_text } : {}),
  };
}

export type CasePassage = { kind: FactKind | 'order_record' | 'record_metadata' | 'case_register'; text: string; source?: Source; current?: boolean };

const listingText = /\b(?:list(?:ed)?\s+(?:on|for)|put up on|adjourned to|next\s+(?:hearing|date)|(?:hearing|listed)\s+scheduled|fixed for\s+\d)|अगली\s+(?:तारीख|सुनवाई)|दिनांक.{0,32}(?:पेश|नियत)/iu;

function recordPassages(text: string) {
  return text.split(/(?<=[.?!।])\s+|\r?\n/gu).flatMap((line) =>
    line.trim().match(/\S.{0,749}(?=\s|$)|\S{1,750}/gu) ?? [],
  );
}

export function caseEvidence(db: Db, caseId: number, scope: 'full' | 'next_date') {
  const now = nowIso(db);
  const next = getVerifiedNextDate(db, caseId, now);
  const evidence: CasePassage[] = [];
  if (next.ok) {
    const text = 'Verified next hearing date: ' + next.date + ' (' + describeDate(next.date).latin + ').';
    evidence.push({
      kind: 'next_date', text,
      source: scope === 'next_date' ? { ...next.source, text, supportingText: undefined } : next.source,
    });
  }
  if (scope === 'next_date') return evidence;

  const register = db.prepare('SELECT case_no, cnr, court FROM cases WHERE id = ?').get(caseId) as { case_no: string; cnr: string | null; court: string } | undefined;
  if (register) {
    evidence.push({ kind: 'case_register', text: 'Case number: ' + register.case_no + '. Court: ' + register.court
      + (register.cnr ? '. Case reference (CNR): ' + register.cnr : '') + '.' });
  }
  if (next.ok && next.source.kind === 'metadata') {
    for (const text of recordPassages(next.source.text)) {
      if (!listingText.test(text)) evidence.push({
        kind: 'record_metadata', text, source: { ...next.source, supportingText: text }, current: true,
      });
    }
  }

  const latest = db.prepare('SELECT id FROM orders WHERE case_id = ? ORDER BY order_date DESC, id DESC LIMIT 1')
    .get(caseId) as { id: number } | undefined;
  if (!latest) return evidence;
  for (const kind of ['direction', 'document', 'attendance'] as const) {
    const facts = readFacts(db, caseId, kind, latest.id);
    if (validateFacts(facts, caseId, now)) continue;
    if (kind !== 'direction') {
      const noDirection = facts.filter((fact) => valueOf(fact).none === true);
      if (noDirection.length) {
        if (noDirection.length === facts.length && noDirection.every((fact) => fact.party_role === null)) {
          const text = kind === 'document'
            ? 'The reviewed order does not specify any documents to bring or file.'
            : 'The reviewed order does not specify a personal appearance requirement.';
          const source = sourceFromFact(noDirection[0]);
          evidence.push({ kind, text, source: { ...source, supportingText: undefined } });
        }
        continue;
      }
    }
    for (const fact of facts) {
      if (valueOf(fact).none === true) continue;
      const excerpt = fact.supporting_text?.trim();
      if (!excerpt || !fact.source_text!.includes(excerpt) || evidence.some((item) => item.text === excerpt)) continue;
      for (const text of recordPassages(excerpt)) {
        if (listingText.test(text)) continue;
        evidence.push({ kind, text, source: { ...sourceFromFact(fact), supportingText: text } });
      }
    }
  }
  const records = db.prepare(
    'SELECT id, order_date, raw_text, verified, reviewer, verified_at, review_expires_at FROM orders WHERE case_id = ? ORDER BY order_date DESC, id DESC',
  ).all(caseId) as OrderRow[];
  for (const record of records) {
    if (record.verified !== 1 || !record.reviewer || record.order_date > indiaDate(now)
      || reviewStatus(record.verified_at, record.review_expires_at, now) !== 'current') continue;
    if (db.prepare("SELECT 1 FROM facts WHERE source_order_id = ? AND superseded_at IS NULL AND status IN ('conflict','pending')").get(record.id)) continue;
    const source: Source = { kind: 'order', date: record.order_date, text: record.raw_text,
      reviewer: record.reviewer, verifiedAt: record.verified_at!, expiresAt: record.review_expires_at! };
    const current = record.id === latest.id;
    const metadata = 'Court order dated ' + describeDate(record.order_date).latin + ', reviewed on ' + describeDate(indiaDate(source.verifiedAt)).latin + '.';
    evidence.push({ kind: 'record_metadata', text: metadata, source, current });
    for (const text of recordPassages(record.raw_text)) {
      // Current listing instructions come exclusively from the conflict-checked date fact.
      if (listingText.test(text)) continue;
      if (current && evidence.some((item) => item.source?.kind === 'order' && item.source.date === source.date && item.text === text)) continue;
      evidence.push({ kind: 'order_record', text, source: { ...source, supportingText: text }, current });
    }
  }
  return evidence;
}

type VerifiedDate = { ok: true; date: string; source: Source } | { ok: false; reason: Failure };

export function getVerifiedNextDate(db: Db, caseId: number, now = nowIso(db)): VerifiedDate {
  const latestOrder = db.prepare('SELECT id,order_date FROM orders WHERE case_id = ? ORDER BY order_date DESC,id DESC LIMIT 1')
    .get(caseId) as Pick<OrderRow, 'id' | 'order_date'> | undefined;
  const facts = readFacts(db, caseId, 'next_date').filter((fact) =>
    !latestOrder || fact.source_order_id === latestOrder.id
    || (fact.source_metadata_id !== null && fact.source_date !== null && fact.source_date >= latestOrder.order_date),
  );
  const failure = validateFacts(facts, caseId, now);
  if (failure) return { ok: false, reason: failure };
  const dates = facts.map((fact) => {
    const value = valueOf(fact).date;
    const evidence = fact.supporting_text || fact.source_text!;
    return typeof value === 'string' && parseDate(value) === value
      && fact.source_text!.includes(evidence) && dateMentioned(evidence, value) ? value : null;
  });
  if (new Set(dates.filter(Boolean)).size > 1) return { ok: false, reason: 'conflict' };
  if (dates.some((date) => !date) || dates[0]! < indiaDate(now)) return { ok: false, reason: 'missing' };
  const newest = facts.sort((a, b) => Date.parse(b.verified_at!) - Date.parse(a.verified_at!) || b.id - a.id)[0];
  return { ok: true, date: dates[0]!, source: sourceFromFact(newest) };
}

const failures: Record<Failure, [string, string]> = {
  missing: [
    'इस सवाल का जवाब जाँचे हुए रिकॉर्ड में अभी नहीं मिला। स्वयंसेवक से बात करने के लिए शून्य दबाइए या कॉलबैक बोलिए।',
    'Is sawaal ka jawaab jaanche hue record mein abhi nahi mila. Swayamsevak se baat karne ke liye zero dabaiye ya callback boliye.',
  ],
  stale: [
    'रिकॉर्ड पुराना है। दोबारा जाँच के बाद ही जानकारी दी जा सकती है। स्वयंसेवक से बात करने के लिए शून्य दबाइए या कॉलबैक बोलिए।',
    'Record purana hai. Dobara jaanch ke baad hi jaankari di ja sakti hai. Swayamsevak se baat karne ke liye zero dabaiye ya callback boliye.',
  ],
  conflict: [
    'रिकॉर्ड में अलग-अलग जानकारी है। स्वयंसेवक से जाँच करवाने के लिए शून्य दबाइए या कॉलबैक बोलिए।',
    'Record mein alag-alag jaankari hai. Swayamsevak se jaanch karwane ke liye zero dabaiye ya callback boliye.',
  ],
  restricted: [
    'इस नंबर पर सिर्फ़ अगली तारीख बताने की अनुमति है। मदद के लिए शून्य दबाइए या कॉलबैक बोलिए।',
    'Is number par sirf agli tareekh batane ki anumati hai. Madad ke liye zero dabaiye ya callback boliye.',
  ],
};

const englishFailures = {
  missing: 'I could not find an answer in the verified record. Press zero or say callback for volunteer help.',
  stale: 'The record needs to be checked again. Press zero or say callback for volunteer help.',
  conflict: 'The records disagree. Press zero or say callback to ask a volunteer to check.',
  restricted: 'Your access covers the next hearing date. Press zero or say callback for help.',
};

const kannadaFailures: Record<Failure, string> = {
  missing: 'ಪರಿಶೀಲಿಸಿದ ದಾಖಲೆಯಲ್ಲಿ ಈ ಪ್ರಶ್ನೆಗೆ ಉತ್ತರ ಸಿಗಲಿಲ್ಲ. ಸ್ವಯಂಸೇವಕರ ಸಹಾಯಕ್ಕಾಗಿ ಸೊನ್ನೆ ಒತ್ತಿರಿ.',
  stale: 'ಈ ದಾಖಲೆಯನ್ನು ಮತ್ತೆ ಪರಿಶೀಲಿಸಬೇಕಾಗಿದೆ. ಸ್ವಯಂಸೇವಕರ ಸಹಾಯಕ್ಕಾಗಿ ಸೊನ್ನೆ ಒತ್ತಿರಿ.',
  conflict: 'ದಾಖಲೆಗಳಲ್ಲಿ ಭಿನ್ನ ಮಾಹಿತಿ ಇದೆ. ಪರಿಶೀಲನೆಗಾಗಿ ಸೊನ್ನೆ ಒತ್ತಿರಿ.',
  restricted: 'ಈ ಸಂಖ್ಯೆಗೆ ಮುಂದಿನ ವಿಚಾರಣೆ ದಿನಾಂಕವನ್ನು ಮಾತ್ರ ತಿಳಿಸಲು ಅನುಮತಿ ಇದೆ. ಸಹಾಯಕ್ಕಾಗಿ ಸೊನ್ನೆ ಒತ್ತಿರಿ.',
};

const teluguFailures: Record<Failure, string> = {
  missing: 'పరిశీలించిన రికార్డులో ఈ ప్రశ్నకు సమాధానం లభించలేదు. స్వయంసేవకుడి సహాయం కోసం సున్నా నొక్కండి.',
  stale: 'ఈ రికార్డును మళ్ళీ తనిఖీ చేయాలి. స్వయంసేవకుడి సహాయం కోసం సున్నా నొక్కండి.',
  conflict: 'రికార్డులలో వేర్వేరు వివరాలు ఉన్నాయి. తనిఖీ కోసం సున్నా నొక్కండి.',
  restricted: 'ఈ నంబరుకు తదుపరి విచారణ తేదీని మాత్రమే చెప్పడానికి అనుమతి ఉంది. సహాయం కోసం సున్నా నొక్కండి.',
};

function unavailable(reason: Failure): Answer {
  const [text, gloss] = failures[reason];
  return { text, gloss, english: englishFailures[reason], kannada: kannadaFailures[reason], telugu: teluguFailures[reason], answered: false, reason };
}

function dateAnswer(date: string, source: Source, restricted: boolean, phone = false): Answer {
  const hearing = describeDate(date);
  const checked = describeDate(indiaDate(source.verifiedAt));
  const sourceDate = describeDate(source.date);
  const hearingHi = phone ? spokenHindiDate(date) : hearing.hindi;
  const checkedHi = phone ? spokenHindiDate(indiaDate(source.verifiedAt)) : checked.hindi;
  const sourceDateHi = phone ? spokenHindiDate(source.date) : sourceDate.hindi;
  const origin = source.kind === 'order' ? 'आदेश' : 'केस रिकॉर्ड';
  const originGloss = source.kind === 'order' ? 'aadesh' : 'case record';
  const originKn = source.kind === 'order' ? 'ಆದೇಶದಿಂದ' : 'ಪ್ರಕರಣದ ದಾಖಲೆಯಿಂದ';
  const originTe = source.kind === 'order' ? 'ఆదేశం నుండి' : 'కేసు రికార్డు నుండి';
  const rawText = 'अगली तारीख ' + hearingHi + ', ' + hearing.weekdayHindi + ' है। यह ' + sourceDateHi
    + ' के ' + origin + ' से है, ' + checkedHi + ' को जाँचा गया। फिर से: ' + hearingHi + '।';
  return {
    answered: true,
    english: 'Your next hearing is on ' + hearing.latin + '. The ' + (source.kind === 'order' ? 'order' : 'case record') + ' is dated ' + sourceDate.latin + ' and was checked on ' + checked.latin + '.',
    kannada: `ಮುಂದಿನ ವಿಚಾರಣೆ ದಿನಾಂಕ ${hearing.kannada}, ${hearing.weekdayKannada}. ಇದು ${sourceDate.kannada} ರ ${originKn} ಬಂದಿದೆ ಮತ್ತು ${checked.kannada} ರಂದು ಪರಿಶೀಲಿಸಲಾಗಿದೆ. ಮತ್ತೊಮ್ಮೆ: ${hearing.kannada}.`,
    telugu: `తదుపరి విచారణ తేదీ ${hearing.telugu}, ${hearing.weekdayTelugu}. ఇది ${sourceDate.telugu} నాటి ${originTe} వచ్చింది, ${checked.telugu} న తనిఖీ చేయబడింది. మళ్ళీ: ${hearing.telugu}.`,
    text: phone ? phoneSafeHindi(rawText) : rawText,
    gloss: 'Agli tareekh ' + hearing.latin + ', ' + hearing.weekdayLatin + ' hai. Yeh ' + sourceDate.latin
      + ' ke ' + originGloss + ' se hai, ' + checked.latin + ' ko jaancha gaya. Phir se: ' + hearing.latin + '.',
    source: restricted ? { ...source, text: 'Verified hearing date: ' + hearing.latin, supportingText: undefined } : source,
  };
}

type SpokenLine = { text: string; gloss: string; english: string; kannada: string; telugu: string };

function partyLabel(party: PartyRole | null, role: Role): SpokenLine {
  if (party === role) return { text: 'आपको', gloss: 'Aapko', english: 'You', kannada: 'ನೀವು', telugu: 'మీరు' };
  if (party === 'plaintiff') return { text: 'वादी को', gloss: 'Vaadi ko', english: 'The plaintiff', kannada: 'ಫಿರ್ಯಾದುದಾರರು', telugu: 'వాది' };
  if (party === 'defendant') return { text: 'प्रतिवादी को', gloss: 'Prativaadi ko', english: 'The defendant', kannada: 'ಪ್ರತಿವಾದಿಗಳು', telugu: 'ప్రతివాది' };
  return { text: '', gloss: '', english: '', kannada: '', telugu: '' };
}

function documentLine(fact: FactRow, role: Role): SpokenLine | null {
  const value = valueOf(fact);
  if (!fact.party_role || typeof value.name !== 'string' || !value.name.trim() || typeof value.gloss !== 'string' || !value.gloss.trim()
    || typeof value.certified !== 'boolean' || (value.action !== 'file' && value.action !== 'bring')) return null;
  const party = partyLabel(fact.party_role, role);
  const noun = value.name.trim() + (value.certified ? ' की प्रमाणित प्रति' : '');
  const gloss = value.gloss.trim() + (value.certified ? ' ki pramanit prati' : '');
  const action = value.action === 'file' ? 'दाखिल करनी है' : 'लानी है';
  const actionGloss = value.action === 'file' ? 'daakhil karni hai' : 'laani hai';
  const docName = value.gloss.trim();
  const knAction = value.action === 'file' ? 'ನ್ಯಾಯಾಲಯದಲ್ಲಿ ಸಲ್ಲಿಸಬೇಕು.' : 'ವಿಚಾರಣೆಗೆ ತರಬೇಕು.';
  const teAction = value.action === 'file' ? 'కోర్టులో దాఖలు చేయాలి.' : 'విచారణకు తీసుకురావాలి.';
  return {
    text: party.text + ' ' + noun + ' ' + action + '।',
    gloss: party.gloss + ' ' + gloss + ' ' + actionGloss + '.',
    english: party.english + ' must ' + value.action + ' ' + (value.certified ? 'a certified copy of ' : '') + docName + '.',
    kannada: `${party.kannada} ${value.certified ? 'ದೃಢೀಕೃತ ಪ್ರತಿಯಾಗಿ ' : ''}${docName} ಅನ್ನು ${knAction}`,
    telugu: `${party.telugu} ${value.certified ? 'ధృవీకృత ప్రతిగా ' : ''}${docName} ను ${teAction}`,
  };
}

function attendanceLine(fact: FactRow, role: Role): SpokenLine | null {
  if (!fact.party_role || valueOf(fact).personal !== true) return null;
  const party = partyLabel(fact.party_role, role);
  return {
    text: 'आदेश के मुताबिक ' + party.text + ' खुद हाज़िर होना है।',
    english: party.english + ' must appear in person, according to the order.',
    kannada: `ಆದೇಶದ ಪ್ರಕಾರ ${party.kannada} ಸ್ವತಃ ನ್ಯಾಯಾಲಯಕ್ಕೆ ಹಾಜರಾಗಬೇಕು.`,
    telugu: `ఆదేశం ప్రకారం ${party.telugu} స్వయంగా కోర్టుకు హాజరు కావాలి.`,
    gloss: 'Aadesh ke mutabik ' + party.gloss.toLowerCase() + ' khud haazir hona hai.',
  };
}

function directionLine(fact: FactRow, role: Role): SpokenLine | null {
  const value = valueOf(fact);
  if (typeof value.text !== 'string' || !value.text.trim() || typeof value.gloss !== 'string' || !value.gloss.trim()) return null;
  if (fact.party_role !== role && (/आप(?:को|का|की|के|से|\s|$)/u.test(value.text) || /\b(?:you|your|aap\w*)\b/i.test(value.gloss))) {
    return null;
  }
  const supporting = fact.supporting_text.trim();
  const english = /[\u0900-\u097f]/u.test(supporting)
    ? 'The reviewed direction is recorded in Hindi. Press zero for help from a volunteer.'
    : supporting;
  return {
    text: value.text.trim(),
    gloss: value.gloss.trim(),
    english,
    kannada: /[\u0900-\u097f]/u.test(supporting) ? value.text.trim() : `${supporting} (${value.gloss.trim()})`,
    telugu: /[\u0900-\u097f]/u.test(supporting) ? value.text.trim() : `${supporting} (${value.gloss.trim()})`,
  };
}

const noDocument: SpokenLine = {
  text: 'इस रिकॉर्ड में किसी कागज़ का ज़िक्र नहीं है।',
  english: 'The reviewed record does not specify any documents.',
  kannada: 'ಪರಿಶೀಲಿಸಿದ ದಾಖಲೆಯಲ್ಲಿ ಯಾವುದೇ ದಾಖಲೆಗಳನ್ನು ತರಲು ಹೇಳಿಲ್ಲ.',
  telugu: 'పరిశీలించిన రికార్డులో ఏ పత్రాలు తీసుకురావాలో పేర్కొనలేదు.',
  gloss: 'Is record mein kisi kagaz ka zikr nahi hai.',
};
const noAttendance: SpokenLine = {
  text: 'इस आदेश में आपके खुद हाज़िर होने के बारे में कुछ नहीं लिखा। वकील से पुष्टि करें।',
  english: 'The order does not say whether you must appear in person. Please confirm with your lawyer.',
  kannada: 'ನೀವು ಸ್ವತಃ ಹಾಜರಾಗಬೇಕೇ ಎಂಬುದರ ಬಗ್ಗೆ ಆದೇಶದಲ್ಲಿ ಉಲ್ಲೇಖವಿಲ್ಲ. ದಯವಿಟ್ಟು ನಿಮ್ಮ ವಕೀಲರನ್ನು ಕೇಳಿ.',
  telugu: 'మీరు స్వయంగా హాజరు కావాలా వద్దా అనే దాని గురించి ఆదేశంలో లేదు. దయచేసి మీ న్యాయవాదిని అడగండి.',
  gloss: 'Is order mein aapke khud hazir hone ke baare mein kuch nahi likha. Vakil se pushti karein.',
};

export function buildAnswer(db: Db, options: {
  caseId: number; role: Role; intent: AnswerIntent; now?: string; scope?: 'full' | 'next_date'; phone?: boolean;
}): Answer {
  const { caseId, role, intent, now = nowIso(db), scope = 'full', phone = false } = options;
  if (scope === 'next_date' && intent !== 'next_date') return unavailable('restricted');
  if (intent === 'next_date') {
    const next = getVerifiedNextDate(db, caseId, now);
    return next.ok ? dateAnswer(next.date, next.source, scope === 'next_date', phone) : unavailable(next.reason);
  }

  const latest = db.prepare('SELECT * FROM orders WHERE case_id = ? ORDER BY order_date DESC, id DESC LIMIT 1')
    .get(caseId) as OrderRow | undefined;
  if (!latest) return unavailable('missing');
  const kind: FactKind = intent === 'documents' ? 'document' : intent === 'last_order' ? 'direction' : 'attendance';
  const facts = readFacts(db, caseId, kind, latest.id);
  const failure = validateFacts(facts, caseId, now);
  if (failure) return unavailable(failure);
  const source = sourceFromFact(facts[0]);
  const date = describeDate(source.date);
  const dateHi = phone ? spokenHindiDate(source.date) : date.hindi;
  let lines: (SpokenLine | null)[];
  if (intent === 'last_order') {
    lines = [{
      text: dateHi + ' के आदेश में यह लिखा है।',
      gloss: date.latin + ' ke aadesh mein yeh likha hai.',
      english: 'The order dated ' + date.latin + ' says:',
      kannada: `${date.kannada} ರ ಆದೇಶದಲ್ಲಿ ಹೀಗೆ ಬರೆಯಲಾಗಿದೆ:`,
      telugu: `${date.telugu} నాటి ఆదేశంలో ఇలా ఉంది:`,
    }];
    lines.push(...facts.map((fact) => directionLine(fact, role)));
    for (const relatedKind of ['document', 'attendance'] as const) {
      const related = readFacts(db, caseId, relatedKind, latest.id);
      if (!validateFacts(related, caseId, now) && related.every((fact) => valueOf(fact).none !== true)) {
        const reviewedLines = related.map((fact) => relatedKind === 'document' ? documentLine(fact, role) : attendanceLine(fact, role));
        if (reviewedLines.every(Boolean)) lines.push(...reviewedLines);
      }
    }
    const nextDate = getVerifiedNextDate(db, caseId, now);
    if (nextDate.ok && readFacts(db, caseId, 'next_date', latest.id).some((fact) => valueOf(fact).date === nextDate.date)) {
      const hearing = describeDate(nextDate.date);
      const hearingHi = phone ? spokenHindiDate(nextDate.date) : hearing.hindi;
      lines.push({
        text: 'आदेश में अगली तारीख ' + hearingHi + ' दर्ज है।',
        english: 'The order lists ' + hearing.latin + ' as the next hearing date.',
        kannada: `ಆದೇಶದಲ್ಲಿ ಮುಂದಿನ ವಿಚಾರಣೆ ದಿನಾಂಕ ${hearing.kannada} ಎಂದು ದಾಖಲಾಗಿದೆ.`,
        telugu: `ఆదేశంలో తదుపరి విచారణ తేదీ ${hearing.telugu} గా నమోదైంది.`,
        gloss: 'Aadesh mein agli tareekh ' + hearing.latin + ' darj hai.',
      });
    }
    const terms = findGlossaryTermsInOrder(source.text);
    if (terms.length) {
      lines.push({
        english: 'You can ask me to explain ' + terms[0].labelLatin + '.',
        kannada: `“${terms[0].labelLatin} ಅರ್ಥ ಏನು?” ಎಂದು ನೀವು ಕೇಳಬಹುದು.`,
        telugu: `“${terms[0].labelLatin} అర్థం ఏమిటి?” అని మీరు అడగవచ్చు.`,
        text: `मतलब पूछने के लिए बोलिए, “${terms[0].labelHindi} का मतलब क्या है?”`,
        gloss: `Matlab poochhne ke liye boliye, “${terms[0].labelLatin} ka matlab kya hai?”`,
      });
    }
  } else {
    const absent = facts.filter((fact) => valueOf(fact).none === true && fact.party_role === null);
    if (absent.length && absent.length !== facts.length) return unavailable('conflict');
    if (absent.length) {
      lines = [intent === 'documents' ? noDocument : noAttendance];
    } else if (intent === 'documents') {
      lines = facts.map((fact) => documentLine(fact, role));
    } else {
      lines = facts.map((fact) => attendanceLine(fact, role));
      if (role !== 'family_helper' && !facts.some((fact) => fact.party_role === role)) lines.push(noAttendance);
    }
  }
  if (lines.some((line) => !line)) return unavailable('missing');
  const joined = lines.map((line) => line!.text).join(' ');
  return {
    text: phone ? phoneSafeHindi(joined) : joined,
    gloss: lines.map((line) => line!.gloss).join(' '),
    english: lines.map((line) => line!.english).filter(Boolean).join(' '),
    kannada: lines.map((line) => line!.kannada).filter(Boolean).join(' '),
    telugu: lines.map((line) => line!.telugu).filter(Boolean).join(' '),
    answered: true,
    source,
  };
}

export function buildDirectionAnswers(db: Db, caseId: number, role: Role): Answer[] {
  const latest = db.prepare('SELECT id FROM orders WHERE case_id = ? ORDER BY order_date DESC, id DESC LIMIT 1')
    .get(caseId) as { id: number } | undefined;
  if (!latest) return [];
  const facts = readFacts(db, caseId, 'direction', latest.id);
  if (validateFacts(facts, caseId, nowIso(db))) return [];
  return facts.flatMap((fact) => {
    const line = directionLine(fact, role);
    return line ? [{ ...line, answered: true, source: sourceFromFact(fact) }] : [];
  });
}

export function buildSummaryAnswer(db: Db, options: {
  caseId: number; role: Role; now?: string; scope?: 'full' | 'next_date'; phone?: boolean;
}): Answer {
  const { caseId, role, now = nowIso(db), scope = 'full', phone = false } = options;
  if (scope === 'next_date') return unavailable('restricted');
  const next = buildAnswer(db, { caseId, role, intent: 'next_date', now, scope, phone });
  if (!next.answered) return next;
  const order = buildAnswer(db, { caseId, role, intent: 'last_order', now, scope, phone });
  if (!order.answered) return order;
  const text = `${next.text} ${order.text}`;
  return {
    text: phone ? phoneSafeHindi(text) : text,
    gloss: `${next.gloss} ${order.gloss}`,
    answered: true,
    english: next.english + ' ' + order.english,
    kannada: [next.kannada, order.kannada].filter(Boolean).join(' '),
    telugu: [next.telugu, order.telugu].filter(Boolean).join(' '),
    source: order.source ?? next.source,
  };
}

export function buildCourtInfoAnswer(db: Db, caseId: number, scope: 'full' | 'next_date' = 'full', phone = false): Answer {
  if (scope === 'next_date') return unavailable('restricted');
  const row = db.prepare('SELECT case_no, cnr, court, plaintiff, defendant FROM cases WHERE id = ?')
    .get(caseId) as { case_no: string; cnr: string | null; court: string; plaintiff: string; defendant: string } | undefined;
  if (!row) return unavailable('missing');
  const spoken = speakCaseNumber(row.case_no);
  const english = 'Your case number is ' + row.case_no + '. It is listed at ' + row.court + '.' + (row.cnr ? ' The CNR is ' + row.cnr + '.' : '');
  const kannada = `ನಿಮ್ಮ ಪ್ರಕರಣ ಸಂಖ್ಯೆ ${row.case_no}. ಇದು ${row.court} ನ್ಯಾಯಾಲಯದಲ್ಲಿ ನಡೆಯುತ್ತಿದೆ.${row.cnr ? ` ಸಿಎನ್ಆರ್ ಸಂಖ್ಯೆ ${row.cnr}.` : ''}`;
  const telugu = `మీ కేసు నంబర్ ${row.case_no}. ఇది ${row.court} కోర్టులో విచారణలో ఉంది.${row.cnr ? ` సిఎన్‌ఆర్ నంబర్ ${row.cnr}.` : ''}`;
  if (phone) {
    const cnrNote = row.cnr ? ` सी एन आर ${speakCaseNumber(row.cnr).hindi} है।` : '';
    const cnrGloss = row.cnr ? ` CNR ${row.cnr} hai.` : '';
    return {
      answered: true,
      english,
      kannada,
      telugu,
      text: phoneSafeHindi(`आपका मामला ${spoken.hindi} है। यह ${row.court} में चल रहा है।${cnrNote}`),
      gloss: `Aapka maamla ${spoken.gloss} (${row.case_no}) hai. Yeh ${row.court} mein chal raha hai.${cnrGloss}`,
    };
  }
  const cnrNote = row.cnr ? ` सी एन आर ${row.cnr} है।` : '';
  const cnrGloss = row.cnr ? ` CNR ${row.cnr} hai.` : '';
  return {
    answered: true,
    english,
    kannada,
    telugu,
    text: `आपका मामला ${spoken.hindi} (${row.case_no}) है। यह ${row.court} में चल रहा है।${cnrNote}`,
    gloss: `Aapka maamla ${spoken.gloss} (${row.case_no}) hai. Yeh ${row.court} mein chal raha hai.${cnrGloss}`,
  };
}

export function buildShortAnswer(db: Db, options: {
  caseId: number; role: Role; intent: AnswerIntent | 'summary' | 'court_info'; now?: string; scope?: 'full' | 'next_date'; phone?: boolean;
}): Answer {
  const { caseId, role, intent, now = nowIso(db), scope = 'full', phone = false } = options;
  if (intent === 'next_date') {
    const next = getVerifiedNextDate(db, caseId, now);
    if (!next.ok) return unavailable(next.reason);
    const hearing = describeDate(next.date);
    const hearingHi = phone ? spokenHindiDate(next.date) : hearing.hindi;
    const text = `अगली तारीख ${hearingHi}, ${hearing.weekdayHindi} है। फिर से: ${hearingHi}।`;
    return {
      answered: true,
      text: phone ? phoneSafeHindi(text) : text,
      gloss: `Agli tareekh ${hearing.latin}, ${hearing.weekdayLatin} hai. Phir se: ${hearing.latin}.`,
      english: 'Your next hearing is on ' + hearing.latin + '.',
      kannada: `ಮುಂದಿನ ವಿಚಾರಣೆ ದಿನಾಂಕ ${hearing.kannada}, ${hearing.weekdayKannada}.`,
      telugu: `తదుపరి విచారణ తేదీ ${hearing.telugu}, ${hearing.weekdayTelugu}.`,
      source: scope === 'next_date' ? { ...next.source, text: 'Verified hearing date: ' + hearing.latin, supportingText: undefined } : next.source,
    };
  }
  if (intent === 'summary') {
    const next = getVerifiedNextDate(db, caseId, now);
    if (!next.ok) return unavailable(next.reason);
    const hearing = describeDate(next.date);
    const hearingHi = phone ? spokenHindiDate(next.date) : hearing.hindi;
    const docs = buildAnswer(db, { caseId, role, intent: 'documents', now, scope, phone });
    const docText = docs.answered && !docs.text.includes('किसी कागज़ का ज़िक्र नहीं') ? ` ${docs.text}` : '';
    const docGloss = docs.answered && !docs.gloss.includes('kisi kagaz ka zikr nahi') ? ` ${docs.gloss}` : '';
    const docKn = docs.answered && docs.kannada ? ` ${docs.kannada}` : '';
    const docTe = docs.answered && docs.telugu ? ` ${docs.telugu}` : '';
    const text = `अगली तारीख ${hearingHi}, ${hearing.weekdayHindi} है।${docText} फिर से: ${hearingHi}।`;
    return {
      answered: true,
      text: phone ? phoneSafeHindi(text) : text,
      gloss: `Agli tareekh ${hearing.latin}, ${hearing.weekdayLatin} hai.${docGloss} Phir se: ${hearing.latin}.`,
      english: 'Your next hearing is on ' + hearing.latin + '.' + (docs.answered ? ' ' + docs.english : ''),
      kannada: `ಮುಂದಿನ ವಿಚಾರಣೆ ದಿನಾಂಕ ${hearing.kannada}, ${hearing.weekdayKannada}.${docKn}`,
      telugu: `తదుపరి విచారణ తేదీ ${hearing.telugu}, ${hearing.weekdayTelugu}.${docTe}`,
      source: docs.source ?? next.source,
    };
  }
  if (intent === 'court_info') return buildCourtInfoAnswer(db, caseId, scope, phone);
  return buildAnswer(db, { caseId, role, intent, now, scope, phone });
}
