import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { buildAnswer, type Answer, type Source } from '../src/answers.js';
import { openDatabase, type Role } from '../src/db.js';
import { detectIntent, type AnswerIntent } from '../src/intents.js';
import { seedDatabase } from '../src/seed.js';

type Pair = {
  caseId: number;
  role?: Role;
  scope?: 'next_date';
  question: string;
  intent: AnswerIntent;
  source?: Source['kind'];
  sourceText?: string;
  reason?: Answer['reason'];
  contains: string[];
  excludes?: string[];
};
const pairs = JSON.parse(readFileSync(new URL('./eval-pairs.json', import.meta.url), 'utf8')) as Pair[];

it('checks 30 reviewed question and record pairs for critical factual errors', () => {
  const db = openDatabase(':memory:');
  try {
    seedDatabase(db);
    const results = pairs.map((pair) => {
      const intent = detectIntent(pair.question);
      const answer = buildAnswer(db, { caseId: pair.caseId, role: pair.role ?? 'plaintiff', intent: pair.intent, scope: pair.scope });
      const errors: string[] = [];
      if (intent !== pair.intent) errors.push('wrong intent: ' + intent);
      if (answer.answered !== !pair.reason || answer.reason !== pair.reason) errors.push('wrong disclosure or deferral');
      if (answer.source?.kind !== pair.source) errors.push('wrong source');
      if (pair.sourceText && answer.source?.text !== pair.sourceText) errors.push('restricted source text');
      const gloss = answer.gloss.toLowerCase();
      for (const phrase of pair.contains) {
        if (!gloss.includes(phrase.toLowerCase())) errors.push('missing ' + phrase);
      }
      for (const phrase of pair.excludes ?? []) {
        if (gloss.includes(phrase.toLowerCase())) errors.push('disclosed ' + phrase);
      }
      const languagePresent = /[\u0900-\u097f]/u.test(answer.text) && Boolean(answer.gloss.trim());
      return { ...pair, errors, languagePresent };
    });
    const critical = results.filter((item) => item.errors.length);
    const language = results.filter((item) => item.languagePresent);
    const docs = new URL('../../docs/', import.meta.url);
    mkdirSync(docs, { recursive: true });
    writeFileSync(new URL('eval-results.md', docs), [
      '# Grounding evaluation',
      '',
      '**' + critical.length + ' critical factual errors across ' + results.length + ' synthetic question and record pairs.**',
      '',
      'Each row checks intent, disclosure, a source or deferral reason, and phrases defined in the evaluation fixture. '
        + 'Critical checks cover the hearing date and weekday, party roles, certified copies, attendance, conflicts, expiry and restricted access.',
      '',
      'The language check verifies that both Hindi speech text and a Roman-Hindi gloss are present. '
        + 'The five-person user test sheet measures listener comprehension.',
      '',
      '- Critical checks passed: ' + (results.length - critical.length) + '/' + results.length,
      '- Hindi and Roman-Hindi output present: ' + language.length + '/' + results.length,
      '',
      '| # | Case | Question | Expected record behavior | Result |',
      '| --- | --- | --- | --- | --- |',
      ...results.map((item, index) => '| ' + (index + 1) + ' | ' + item.caseId + ' | ' + item.question + ' | '
        + (item.reason ?? item.source) + ' | ' + (item.errors.join(', ') || 'Pass') + ' |'),
      '',
      'Reproduce with npm test. Question and answer expectations are in server/test/eval-pairs.json.',
      '',
      '## Public order-sheet evaluation',
      '',
      'Collect 20–30 UP district-court order sheets through the [official eCourts portal](https://services.ecourts.gov.in/ecourtindia_v6/casestatus/). Remove names, contact details, addresses, case identifiers and unrelated personal facts. Preserve the language around hearing directions and label each next hearing date independently from the extractor. Use null for orders with no unambiguous future hearing.',
      '',
      'Run `npm run evaluate -- orders <private-json-file>` on an array of objects with `text` and `hearingDate` (YYYY-MM-DD or null). Add `attendance` as `plaintiff` or `defendant` and `document` as an object with `role`, `action` (`file` or `bring`), `name` as it appears in the order, and `certified` (true or false). Set a field to null when the order contains no unambiguous directive of that type. Omit optional fields if they were not annotated. The scorer reports separate precision and recall for hearing dates, documents and personal attendance. Keep primary documents and case identifiers out of Git.',
      '',
      '### Published excerpts',
      '',
      'Five short order-sheet excerpts reproduced in Allahabad High Court decisions exercise the date parser. The extractor found the date in all four dated excerpts and returned no date for the one that referred to a date already fixed without stating it.',
      '',
      'Reproduce with `npm run evaluate -- orders server/test/order-excerpts.json`. The excerpts follow the order of these sources, with two from the first decision. [Court translation, page 5 and paragraph 24](https://elegalix.allahabadhighcourt.in/elegalix/WebDownloadOriginalHCJudgmentDocument.do?translatedJudgmentID=28880), [execution order, paragraph 6](https://elegalix.allahabadhighcourt.in/elegalix/WebDownloadOriginalHCJudgmentDocument.do?translatedJudgmentID=44800), [transfer order, page 28](https://elegalix.allahabadhighcourt.in/elegalix/WebDownloadOriginalHCJudgmentDocument.do?translatedJudgmentID=6431), [civil revision, page 21](https://elegalix.allahabadhighcourt.in/elegalix/WebDownloadOriginalHCJudgmentDocument.do?translatedJudgmentID=50590).',
      '',
      '### Complete Sitapur orders',
      '',
      'The 27 November 2026 check covered all 25 one-page orders in the 2024–2026 archive partitions for one Sitapur court complex. Partition years describe archive grouping. Each evaluated order closed or disposed of the proceeding. Earlier hearings, signature dates and same-day recesses did not count as future dates. Directions about filing the closed case in the court record room did not count as litigant document directions.',
      '',
      '| Field | Orders with a directive | False suggestions |',
      '| --- | ---: | ---: |',
      '| Future hearing date | 0/25 | 0/25 |',
      '| Litigant document direction | 0/25 | 0/25 |',
      '| Personal attendance | 0/25 | 0/25 |',
      '',
      'All three fields had no positive examples in this set, so precision and recall are undefined for these complete orders. The five excerpts above cover positive future-date examples. A sample of complete interim orders would measure performance when there are active directions. Only the aggregate results are stored here. [District court archive description](https://github.com/vanga/indian-district-court-judgments#data-structure)',
      '',
    ].join('\n'));
    expect(results).toHaveLength(30);
    expect(critical.map((item) => ({ question: item.question, errors: item.errors }))).toEqual([]);
    expect(language).toHaveLength(30);
  } finally {
    db.close();
  }
});
