# Phone speech evaluation

Use five consenting speakers and 20 utterances each. Use synthetic PINs and records. Capture the same 8 kHz phone audio for each recognizer. Include PINs, ten core questions and at least four Awadhi phrases per speaker. Add separate native-speaker trials if the Awadhi and Hinglish subset has fewer than 40 utterances.

Record the human transcript, intended action and each recognizer's transcript. Preserve failed recognition as an empty hypothesis. Measure wall-clock time from the end of the utterance to the start of the reply audio. For this benchmark, keep recordings, transcripts and individual results in private storage.

Run the following on adjudicated transcripts for Saaras and the phone provider:

```sh
npm run evaluate -- speech <private-json-file>
```

Example row shape with synthetic values:

```json
[
  {
    "speaker": "P01",
    "language": "Awadhi",
    "reference": "हमका कब जाय का है",
    "expected": "next_date",
    "hypothesis": "हमका कब जाय का है",
    "recognizer": "Saaras",
    "latencyMs": 1200
  }
]
```

Use the four-digit reference PIN string as `expected` for PIN trials. The grader applies Tareekh's deterministic intent and PIN parsers to the hypothesis. The reported word-error rate is substitutions, deletions and insertions divided by reference words, so it can exceed 100%. Report utterance counts, intent and PIN accuracy, word-error rates and median turn latency for each recognizer. The targets are at least 90% intent accuracy and median latency below 2.5 seconds.

Separately, ask five listeners to repeat the date after hearing it once on a real phone. Use the [five-user test sheet](user-test-sheet.md) for the date-and-document task.

## Run Saaras on recordings

Use an 8 kHz mono WAV under 30 seconds for each utterance. In the manifest, replace `hypothesis`, `recognizer`, and `latencyMs` with an `audio` field containing a path relative to the manifest. Set `SARVAM_API_KEY` in the shell and run:

```sh
npm run evaluate -- speech-audio <private-json-file>
```

The command submits the clips to Saaras and prints aggregate figures, including the combined Awadhi and Hinglish subset. The recognition request time covers the upload and response. Measure complete turn latency separately from the end of the utterance to the start of the reply audio.

## Synthetic Sarvam integration check

On 27 November 2026, Bulbul generated four 8 kHz mono WAV samples. The local, authenticated speech endpoint sent those clips to Saaras and fed the transcripts through the call service. All four produced the expected intent after the Awadhi spelling fix. The optional Sarvam classifier also resolved one separate, unrecognized phrasing to the verified hearing date.

| Synthetic prompt | Expected and observed intent | Bulbul request | Saaras endpoint |
| --- | --- | ---: | ---: |
| अगली तारीख कब है? | Next date | 697 ms | 352 ms |
| हमका कब जाय का है? | Next date | 508 ms | 238 ms |
| कौन से कागज़ लाने हैं? | Documents | 463 ms | 203 ms |
| मुझे कुछ समझ नहीं आया। | Slow repeat | 533 ms | 232 ms |

These times measure individual requests using synthetic audio. Real callers, the carrier's recognizer and complete turn latency still need the benchmark above.

## Forty-prompt regression check

Bulbul generated one 8 kHz mono clip for each of 23 authored Awadhi prompts and 17 authored Hinglish prompts. Saaras transcribed all 40 clips. The intent matcher at commit `31412c2` classified 24 correctly. After extending the matcher for the observed forms, all 40 of the same transcripts classified correctly. This is an in-sample regression check. The median Saaras request took 249 ms.

The [prompt fixture](../server/test/synthetic-speech-prompts.json) covers date, last order, documents, attendance, repeat, slower speech, callbacks, case summaries, court information, glossary, and OTP safety. The automated suite checks the typed prompts and representative recognition variants. Native-speaker accuracy and end-to-end caller recall still require participant sessions.

The v2 recheck used fresh Bulbul recordings for the original four prompts and ten dialect-marked rows from [the broader text corpus](../server/test/utterances.json). Saaras produced the expected intent for **9 of 14** clips. The five misses were transcription substitutions, including Hindi and Roman-script inputs. The 40-prompt results above use the same saved transcripts before and after matcher changes.
