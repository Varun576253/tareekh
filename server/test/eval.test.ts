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
    ].join('\n'));
    expect(results).toHaveLength(30);
    expect(critical.map((item) => ({ question: item.question, errors: item.errors }))).toEqual([]);
    expect(language).toHaveLength(30);
  } finally {
    db.close();
  }
});
