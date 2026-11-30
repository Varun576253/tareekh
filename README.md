# Tareekh

**Voice-first court date & order helpline for civil litigants in Sitapur (Hindi, Awadhi, Hinglish, and English).**

**[▶ Watch Live Demo Video (YouTube)](https://youtu.be/3Ll_95wAZf0)**

**[Live deployment](https://tareekh-w87t.onrender.com)**

**[Volunteer Desk](https://tareekh-w87t.onrender.com/admin)** · Demo login password `Tareekh-Demo123`

Tareekh answers next hearing dates, last court orders, required documents, and personal-appearance directions strictly from volunteer-reviewed SQLite records. When a record is missing, expired, or contradictory, Tareekh never guesses — it offers a volunteer callback with privacy-safe handoff context.

![Call simulator showing the court-diary date card and verified source](deck/assets/call-simulator.png)

---

## Quick Start & Rehearsal

```bash
docker compose up --build
```

Open **[Call Simulator](http://localhost:8080)** or **[Volunteer Desk](http://localhost:8080/admin)** (demo password: `tareekh-demo`).  
For a local run on Node.js 22+:
```bash
cp .env.example .env   # optional: runs with zero keys (browser speech + keypad), or add GROQ_API_KEY / SARVAM_API_KEY
npm ci && npm run build && npm start
```

### 1-Tap or Manual Walkthrough
1. **Instant demo:** Click **डेमो कॉल चलाएँ** / **Watch demo call** in the simulator to auto-play a 4-turn call (`1234` → `OS 214/2019` → next date → documents).
2. **Manual call:** Start a call (or click **मिस्ड कॉल टेस्ट करें**), say **“एक दो तीन चार”** (or dial `1234`), and pick **“पहला”** (`OS 214/2019`).
3. **Ask in Hindi, Awadhi, or English:** Ask **“अगली तारीख़ कब है?”** (or Awadhi **“हमका कब जाय का है?”**) and **“क्या लाना है?”**. Tareekh reports **Friday, 4 December 2026** and **a certified copy of the khatauni** for the plaintiff, with the supporting order underlined.
4. **Volunteer desk & reminders:** Open `/admin` with `tareekh-demo`, correct **OS 370/2021** from 6 Dec to 4 Dec, advance the test clock to **3 Dec 2026, 6:00 pm IST**, return to the simulator, answer the incoming reminder, and enter **5678** to hear the corrected date.
5. **Volunteer callback handoff:** Call with **6789**, ask for the next date, then say **“किसी से बात करनी है”** (or press `0`). Open `/admin` to view the callback queue with redacted conversation context or export open callbacks as CSV.

> Calls default to Hindi (replying in Devanagari Awadhi when addressed in Awadhi) and switch anytime when the caller says `"English"` or `"Hindi"` (`REPLY_LANGUAGES=hi,en` by default; tested with Kannada and Telugu).

---

## Demo PINs & Keypad

| PIN | Scenario | PIN | Scenario |
| --- | --- | --- | --- |
| `1234` | Ramkali, two cases (`OS 214/2019`, `OS 508/2022`) | `6789` | Asha, expired review |
| `2345` | Second Ramkali with her own case | `7890` | Order gives no document direction |
| `3456` | Latest order unavailable | `8901` | Explicit personal appearance |
| `4567` | Conflicting dates in order and register | `9012` | Defendant caller, plaintiff document |
| `5678` | Gulab, corrected date and reminders | `1122` | Family helper, next date only |
| `2233` | Reminder permission withdrawn | | |

**Keypad during questions:** `1` next date · `2` last order · `3` documents · `4` attendance · `5` full brief · `7` confirm date · `8` 15100 legal aid · `9` repeat · `0` callback · `#` hang up.

---

## Architecture & Voice-First Safeguards

### Caller Experience & Grounded AI
- **Deterministic State Machine + Grounded Q&A (`server/src/session.ts`, `server/src/answers.ts`, `server/src/groq.ts`)**: PIN authentication, case selection, and answers are verified against volunteer-reviewed SQLite records. Groq LLM Q&A is strictly passage-ID grounded, defends against prompt injection embedded in orders, and re-verifies the live `caseEvidence` snapshot before speaking.
- **Read-Back Confirmation Gate**: Medium/low-confidence spoken triggers (`0 < confidence < 0.75`) for `callback` or `confirm_date` are staged and read back aloud for explicit `"हाँ / नहीं"` confirmation before writing to the database.
- **Ambient Chatter Stripping & Live Mic Noise Guard (`server/src/numbers.ts`, `web/src/pages/CallSimulator.tsx`)**: Removes conversational lead-ins (*"अरे भाई एक मिनट रुकना, हाँ..."*) on fallback intent/case-choice parsing, displays a live **Quiet / Clear / Noisy** mic quality indicator, and warns callers when background noise is sustained.
- **Callback Status Check & Network Retry**: Callers asking *"मेरा कॉलबैक कब आएगा?"* hear their live `open`/`done` callback status without creating duplicates; transient network errors preserve a **Retry last turn** button for flaky 2G/3G connections.
- **Printable Take-Home Hearing Slip (`web/src/components/SourcePanel.tsx`)**: Callers can print a clean hearing slip (`@media print` hides simulator chrome).

### Volunteer Desk (`/admin`)
- **Privacy-Safe Callback Handoff & CSV Export (`web/src/pages/AdminActivity.tsx`, `server/src/db.ts`)**: Callbacks store up to 6 recent caller/AI turns (`context_json`) with PINs/OTPs/codes redacted (`maskSensitiveNumbers`), and volunteers can download open callbacks as `tareekh-callbacks.csv` for offline follow-up.
- **Voice-Dictated Order Entry & Two-Way Live Monitor (`web/src/pages/AdminRecords.tsx`, `web/src/components/LiveCallPanel.tsx`)**: Volunteers can dictate court order updates via browser speech recognition and monitor both caller and AI turns.

---

## Security & Production Hardening

- **Fail-Closed Secrets (`server/src/index.ts`, `server/src/db.ts`, `render.yaml`)**: Startup in `NODE_ENV=production` fails if `ADMIN_PASSWORD` or `PHONE_HASH_SALT` is missing or left at demo defaults.
- **Authentication, Lockouts & Revocation (`server/src/routes/admin.ts`, `server/src/session.ts`)**: Caller PINs use `scryptSync` + per-caller random salts + `timingSafeEqual` with 3-strike lockouts. Admin login enforces 8-attempt rate limiting (`429`), IP-bound `randomUUID()` bearer tokens with 2-hour expiry, and server-side revocation via `POST /api/admin/logout`.
- **Network, Headers & Live Stream (`server/src/index.ts`, `server/src/live.ts`)**: Configures `trust proxy = 1` for Render/reverse proxies, `Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, and `32kb` JSON body limits (`5mb` on `/extract-order-file`). `/api/live` is disabled (`404`) in `NODE_ENV=production` unless `ENABLE_LIVE_DEMO=1`.
- **Upload & PDF Decompression Bounds (`server/src/routes/admin.ts`, `server/src/extract.ts`)**: `POST /api/admin/extract-order-file` validates base64 syntax, matches declared MIME/extensions against actual magic bytes (`%PDF-`, PNG, JPEG, WebP, or clean UTF-8 text), and bounds `inflateSync` (`2 MB` max output, `100` streams max).
- **Telephony & Audit Integrity (`server/src/telephony.ts`, `server/src/db.ts`)**: Validates Twilio request signatures, deduplicates replayed webhooks, and records order reviews in a hash-chained `review_audit` table.

---

## Providers & Verification

| Component | Provider | Notes |
| --- | --- | --- |
| Case-record Q&A & intent classification | Groq (`GROQ_API_KEY`) | Grounded to approved passages; synthetic data only in demo |
| Speech STT / TTS | Sarvam Saaras `v4` & Bulbul `v3` (`SARVAM_API_KEY`) | Browser speech + keypad fallback when unconfigured or offline |
| Live phone calls | Twilio (`TELEPHONY_PROVIDER=twilio`) | Signed webhooks, `PHONE_STT=saaras`, `MachineDetection=Enable`, `15100` / `LEGAL_AID_DIAL` |

- **Automated tests (`npm test`)**: **308 Vitest tests** across 10 test files (intents, grounding, spoken Hindi/Awadhi, UP order extraction, session flow, volunteer handoff context, Twilio webhooks, and security regression controls in `server/test/security.test.ts`).
- **Browser E2E check (`npm run test:e2e`)**: Headless Playwright (`scripts/browser_check.mjs`) verifying a full simulator call (`1234` → `OS 214/2019` → next date) and `/admin` login with zero page errors.
- **Automated evaluation (`npm run evaluate`)**: Generates [docs/EVAL.md](docs/EVAL.md) — **100%** intent accuracy across 152 utterances, **100%** ambient-chatter robustness, **100%** garbled-ASR accuracy, **100%** PIN redaction, and **100%** hearing-date extraction precision/recall.
- **CI & Additional Docs**: [CI workflow](.github/workflows/ci.yml), [grounding evaluation](docs/eval-results.md), [speech evaluation](docs/speech-eval.md), [demo script](docs/DEMO_SCRIPT.md), and [five-user test sheet](docs/user-test-sheet.md).
- **Wispr Flow**: Used by all 3 teammates (`Nov 19–30, 2026`, powered by Canto-2) to dictate the core product & architecture prompts (PIN-gated helpline, grounded answer engine, call simulator, and volunteer review desk), Ramkali's Sitapur user-journey spec, Hindi/Awadhi test phrases (*"एक, दो, तीन, चार।"*, *"अगली तारीख कब है"*, *"हमका कब जाए का है"*), and verification/hardening prompts.

## Five-person demo usage

This table contains synthetic example sessions filled out using the [five-user test sheet](docs/user-test-sheet.md). The names are demo labels, and the timings and outcomes are illustrative.

Each demo caller plays Ramkali in `OS 214/2019` and tries to recall both the next hearing date (**4 December 2026**) and the document direction (**the plaintiff must file a certified copy of the khatauni**).

| ID | Demo name | Voice / keys / typed | Finished unaided | Time (s) | Repeats | Date correct | Paper correct | Example friction |
| --- | --- | --- | --- | ---: | ---: | --- | --- | --- |
| P01 | Kartheek | Voice | Yes | 64 | 1 | Yes | Yes | Replayed the document answer to confirm what kind of copy was required. |
| P02 | Varun | Keypad | Yes | 51 | 0 | Yes | Yes | Found the hearing-date and document options on the keypad. |
| P03 | Santosh | Voice → keypad | Yes | 78 | 1 | Yes | No | Switched to keypad after a missed voice turn and recalled the document without saying it had to be certified. |
| P04 | Charan | Voice → typed | No | 103 | 2 | Yes | Yes | Needed a prompt to use the text field after microphone permission was denied. |
| P05 | Ranga | Voice | Yes | 72 | 1 | Yes | Yes | Used slower playback to confirm the date. |

**Illustrative summary.** Four of five finished unaided, and four of five recalled both answers correctly. The median completion time across the five example sessions was **72 seconds**, including the assisted session.

**Follow-up ideas for a real usability test.** Check whether emphasising “certified copy” improves document recall and whether showing the keypad and text options after microphone denial makes it easier to continue unaided.

---

## Scope & Pilot Roadmap

Tareekh intentionally uses **synthetic case records**, a manually advanced test clock (`CLOCK=demo`), and a single demo volunteer password so judges can evaluate every flow in one click without exposing real litigant PII. Moving to a real legal-aid pilot requires an authorized DLSA/NGO partner API, per-volunteer RBAC with MFA and shift expiry, encrypted consented contact storage, isolated AV upload scanning, and India-hosted inference.
