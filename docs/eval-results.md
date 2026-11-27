# Grounding evaluation

**0 critical factual errors across 30 synthetic question and record pairs.**

Each row checks intent, disclosure, a source or deferral reason, and phrases defined in the evaluation fixture. Critical checks cover the hearing date and weekday, party roles, certified copies, attendance, conflicts, expiry and restricted access.

The language check verifies that both Hindi speech text and a Roman-Hindi gloss are present. The five-person user test sheet measures listener comprehension.

- Critical checks passed: 30/30
- Hindi and Roman-Hindi output present: 30/30

| # | Case | Question | Expected record behavior | Result |
| --- | --- | --- | --- | --- |
| 1 | 1 | Agli tareekh kab hai? | order | Pass |
| 2 | 1 | पिछली बार क्या हुआ? | order | Pass |
| 3 | 1 | Kya lana hai? | order | Pass |
| 4 | 1 | मुझे खुद जाना है? | order | Pass |
| 5 | 2 | Agli peshi kab hai? | order | Pass |
| 6 | 2 | last hearing | order | Pass |
| 7 | 3 | next date | order | Pass |
| 8 | 3 | pichli baar kya hua | order | Pass |
| 9 | 4 | अगली तारीख? | missing | Pass |
| 10 | 4 | What happened? | missing | Pass |
| 11 | 4 | Which documents should I bring? | missing | Pass |
| 12 | 5 | peshi kab hai? | conflict | Pass |
| 13 | 5 | Pichhli baar kya hua? | order | Pass |
| 14 | 6 | When is my hearing? | metadata | Pass |
| 15 | 6 | last hearing | order | Pass |
| 16 | 7 | तारीख़ कब है? | stale | Pass |
| 17 | 7 | पिछले आदेश में क्या है? | stale | Pass |
| 18 | 7 | क्या लेकर आना है? | stale | Pass |
| 19 | 7 | Do I need to attend? | stale | Pass |
| 20 | 8 | kaunse kagaz? | order | Pass |
| 21 | 8 | Last order? | order | Pass |
| 22 | 9 | Mujhe khud jaana hai? | order | Pass |
| 23 | 9 | pichhli baar kya hua? | order | Pass |
| 24 | 10 | Kya lana hai? | order | Pass |
| 25 | 10 | Last order | order | Pass |
| 26 | 11 | अगली तारीख कब है? | order | Pass |
| 27 | 11 | Kaunsa kagaz? | restricted | Pass |
| 28 | 11 | Pichhli baar kya hua? | restricted | Pass |
| 29 | 12 | next date | order | Pass |
| 30 | 12 | क्या कागज़ लाना है? | order | Pass |

Reproduce with npm test. Question and answer expectations are in server/test/eval-pairs.json.

## Public order-sheet evaluation

Collect 20–30 UP district-court order sheets through the [official eCourts portal](https://services.ecourts.gov.in/ecourtindia_v6/casestatus/). Remove names, contact details, addresses, case identifiers and unrelated personal facts. Preserve the language around hearing directions and label each next hearing date independently from the extractor. Use null for orders with no unambiguous future hearing.

Run `npm run evaluate -- orders <private-json-file>` on an array of objects with `text` and `hearingDate` (YYYY-MM-DD or null). Add `attendance` as `plaintiff` or `defendant` and `document` as an object with `role`, `action` (`file` or `bring`), `name` as it appears in the order, and `certified` (true or false). Set a field to null when the order contains no unambiguous directive of that type. Omit optional fields if they were not annotated. The scorer reports separate precision and recall for hearing dates, documents and personal attendance. Keep primary documents and case identifiers out of Git.

### Published excerpts

Five short order-sheet excerpts reproduced in Allahabad High Court decisions exercise the date parser. The extractor found the date in all four dated excerpts and returned no date for the one that referred to a date already fixed without stating it.

Reproduce with `npm run evaluate -- orders server/test/order-excerpts.json`. The excerpts follow the order of these sources, with two from the first decision. [Court translation, page 5 and paragraph 24](https://elegalix.allahabadhighcourt.in/elegalix/WebDownloadOriginalHCJudgmentDocument.do?translatedJudgmentID=28880), [execution order, paragraph 6](https://elegalix.allahabadhighcourt.in/elegalix/WebDownloadOriginalHCJudgmentDocument.do?translatedJudgmentID=44800), [transfer order, page 28](https://elegalix.allahabadhighcourt.in/elegalix/WebDownloadOriginalHCJudgmentDocument.do?translatedJudgmentID=6431), [civil revision, page 21](https://elegalix.allahabadhighcourt.in/elegalix/WebDownloadOriginalHCJudgmentDocument.do?translatedJudgmentID=50590).

### Complete Sitapur orders

The 27 November 2026 check covered all 25 one-page orders in the 2024–2026 archive partitions for one Sitapur court complex. Partition years describe archive grouping. Each evaluated order closed or disposed of the proceeding. Earlier hearings, signature dates and same-day recesses did not count as future dates. Directions about filing the closed case in the court record room did not count as litigant document directions.

| Field | Orders with a directive | False suggestions |
| --- | ---: | ---: |
| Future hearing date | 0/25 | 0/25 |
| Litigant document direction | 0/25 | 0/25 |
| Personal attendance | 0/25 | 0/25 |

All three fields had no positive examples in this set, so precision and recall are undefined for these complete orders. The five excerpts above cover positive future-date examples. A sample of complete interim orders would measure performance when there are active directions. Only the aggregate results are stored here. [District court archive description](https://github.com/vanga/indian-district-court-judgments#data-structure)
