# Tareekh

Tareekh is a Hindi and Awadhi phone-service prototype for civil litigants in Sitapur, answering next hearing dates, last orders, required papers, and personal-appearance directions from volunteer-reviewed records. When a record is missing, expired, or contradictory, the call offers a volunteer callback.

![Call simulator showing the court-diary date card and verified source](deck/assets/call-simulator.png)

## Run and rehearse

```bash
docker compose up --build
```

Open [the call simulator](http://localhost:8080) or [the volunteer desk](http://localhost:8080/admin) (demo password: `tareekh-demo`). For a local run on Node.js 22+: `npm ci && npm run build && npm start`. Set `CLOCK=demo` to rehearse with the November 2026 test clock.

1. Start a call (or click **डेमो कॉल चलाएँ** / **Watch demo call** for a 1-tap guided walkthrough, or **मिस्ड कॉल टेस्ट करें**), say **“एक दो तीन चार”** (or dial `1234`), and pick **“पहला”** (`OS 214/2019`).
2. Ask **“अगली तारीख़ कब है?”** (or Awadhi **“हमका कब जाय का है?”**) and **“क्या लाना है?”**. Tareekh reports **Friday, 4 December 2026** on the court-diary card and **a certified copy of the khatauni** for the plaintiff, with the supporting order underlined.
3. Open `/admin` with `tareekh-demo`, correct **OS 370/2021** from 6 Dec to 4 Dec, and advance the test clock to **3 Dec 2026, 6:00 pm IST**. Return to the simulator, answer the incoming reminder, and enter **5678** to hear the corrected date.
4. Start a new call with **6789**, ask for the next date, then say **“किसी से बात करनी है”** (or press `0`). The stale record triggers a volunteer callback request in the desk.

The call defaults to Hindi (replying in Devanagari Awadhi when addressed in Awadhi) and switches to English or Hindi anytime when the caller says `"English"` or `"Hindi"`. The language layer was tested with Kannada and Telugu, so other states can be added (`REPLY_LANGUAGES=hi,en` by default).

## Demo PINs and keypad

| PIN | Scenario | PIN | Scenario |
| --- | --- | --- | --- |
| `1234` | Ramkali, two cases (`OS 214/2019`, `OS 508/2022`) | `6789` | Asha, expired review |
| `2345` | Second Ramkali with her own case | `7890` | Order gives no document direction |
| `3456` | Latest order unavailable | `8901` | Explicit personal appearance |
| `4567` | Conflicting dates in order and register | `9012` | Defendant caller, plaintiff document |
| `5678` | Gulab, corrected date and reminders | `1122` | Family helper, next date only |
| `2233` | Reminder permission withdrawn | | |

Keypad during questions: `1` next date · `2` last order · `3` documents · `4` attendance · `5` full brief · `8` 15100 legal aid · `9` repeat · `0` callback · `#` hang up.

## Providers and proof

| Component | Provider | Notes |
| --- | --- | --- |
| Case-record Q&A & intent classification | Groq (`GROQ_API_KEY`) | Searches approved records/orders with passage-ID grounding; synthetic data only in demo |
| Speech STT / TTS | Sarvam Saaras `v4` & Bulbul `v3` (`SARVAM_API_KEY`) | Browser speech + keypad fallback when unconfigured or offline |
| Live phone calls | Twilio (`TELEPHONY_PROVIDER=twilio`) | Signed webhooks, `PHONE_STT=saaras`, `MachineDetection=Enable`, `15100` / `LEGAL_AID_DIAL` |

- **Automated tests**: `npm test` — **303 Vitest tests** across intents (`utterances.json`), grounding, spoken Hindi/Awadhi, UP order extraction, session flow, volunteer handoff context, and signed Twilio webhooks.
- **Browser E2E check**: `npm run test:e2e` — headless Playwright (`scripts/browser_check.mjs`) verifying a full simulator call (`1234` → `OS 214/2019` → next date) and `/admin` login with zero page errors.
- **Evaluations & docs**: [Automated evaluation report](docs/EVAL.md) (`npm run evaluate` — 100% intent accuracy across 152 utterances, 100% ambient-chatter robustness, 100% garbled-ASR accuracy, 100% PIN redaction), [grounding evaluation](docs/eval-results.md) (0 critical errors across 30 pairs), [speech evaluation](docs/speech-eval.md), [demo script](docs/DEMO_SCRIPT.md), and [five-user test sheet](docs/user-test-sheet.md).
- **Wispr Flow**: The repository has no confirmed usage records to report yet; teammates should add only verified usage numbers before final submission.

## Architecture & Voice-First Safeguards

1. **Deterministic State Machine + Grounded Q&A (`server/src/session.ts`, `server/src/answers.ts`)**: All PIN authentication, case selection, and record answers are verified against volunteer-reviewed SQLite records (`cases`, `orders`, `reminders`, `callbacks`). When Groq LLM Q&A is enabled, responses are strictly grounded to passage IDs and re-verified against live evidence snapshots before speaking.
2. **Read-back Confirmation Gate**: Medium/low-confidence spoken requests for state-changing actions (`callback`, `confirm_date`) are staged and read back aloud for explicit confirmation (*"हाँ / नहीं"*) before committing, preventing accidental bookings from courtroom background chatter.
3. **Ambient Chatter Stripping & Live Mic Noise Guard (`server/src/numbers.ts`, `web/src/pages/CallSimulator.tsx`)**: Conversational lead-ins (*"अरे भाई एक मिनट रुकना, हाँ..."*) are stripped on fallback intent/case-choice parsing, while the simulator displays a live **Quiet / Clear / Noisy** mic quality indicator and warns callers when background noise is sustained.
4. **Privacy-Safe Volunteer Handoff, Callback Status & Two-Way Monitor (`server/src/db.ts`, `web/src/pages/AdminActivity.tsx`, `web/src/components/LiveCallPanel.tsx`)**: Callbacks store up to 6 recent caller/AI turns (`context_json`) with PINs/OTPs/codes redacted (`maskSensitiveNumbers`), and callers asking *"मेरा कॉलबैक कब आएगा?"* hear their live `open`/`done` callback status without creating duplicate requests.
5. **Accessible Outputs & 1-Tap Demo (`web/src/components/SourcePanel.tsx`, `web/src/pages/AdminRecords.tsx`, `web/src/pages/CallSimulator.tsx`)**: Callers can print a clean **Take-Home Hearing Slip** (`@media print` hides simulator chrome), volunteers can dictate court order updates directly into `/admin`, and judges can replay a 4-turn call in one click.

## Limits

Tareekh uses synthetic case records, a manually advanced test clock, a single demo volunteer password, and simulated reminder/callback delivery when telephony credentials are absent. A real pilot requires a legal-aid partner, per-case access controls, encrypted consented contact storage, and India-hosted or record-only inference for sensitive filings.
