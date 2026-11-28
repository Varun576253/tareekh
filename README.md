# Tareekh

Tareekh is a multi-lingual (Hindi, English, Kannada, Telugu) phone-service prototype for civil litigants in Sitapur. A caller uses a private PIN and asks when their case is listed, what happened last time, what papers the order names, or whether it explicitly directs them to appear. Each answer comes from a volunteer-reviewed fact with a dated source (combining deterministic verified responses with optional Groq grounded open-ended case Q&A). When the record is missing, expired, or contradictory, the call offers a volunteer callback. The browser simulator uses twelve synthetic cases.

![Call simulator showing the verified hearing date and its source](deck/assets/call-simulator.png)

## Run the demo (works with zero API keys)

```bash
docker compose up --build
```

Open [the call simulator](http://localhost:8080) or [the volunteer desk](http://localhost:8080/admin). **No `.env` file or secret API keys are required**—the core verified court-date simulator, closed-loop hearing confirmation, volunteer desk (`tareekh-demo`), and browser voice synthesis/recognition run locally out of the box (StatusBar displays a zero-key ready indicator whenever external speech keys are unset). Compose seeds a SQLite volume on the first boot, and its health endpoint is `/api/health`.

For a local run with Node.js 22 or newer, use `npm ci`, `npm run build`, then `npm start`. The local database is `data/tareekh.db` by default. For a fresh rehearsal alongside your existing run, set `DB_PATH` to a new writable file and `PORT` to a free port. Both runs use the server’s current time by default and display timestamps in IST. Set `CLOCK=demo` explicitly to rehearse with the November 2026 test clock.

## The first minute

1. Start a call—or click **Try missed-call ringback** (`मिस्ड कॉल टेस्ट करें`) to simulate a zero-balance missed-call callback. Use Chrome or Edge on localhost or HTTPS. Allow microphone access when prompted, then say **“Ek do teen chaar”** (spoken `"double"` digits and `"twelve thirty four"` also work). You can also enter `1234` using the keypad or typed fallback.
2. Choose **हिंदी**, **English**, **ಕನ್ನಡ**, or **తెలుగు** for call replies (and optionally switch the entire site language from the top header toggle), then say **“Pehla”** or **“Pehla maamla”** to choose **OS 214/2019** (shown in the active case pill). Ask **“Agli tareekh kab hai?”**, Awadhi **“Hamka kab jaay ka hai?”**, Kannada **“ಮುಂದಿನ ದಿನಾಂಕ ಯಾವಾಗ?”**, Telugu **“తదుపరి విచారణ తేదీ ఎప్పుడు?”**, or tap a quick prompt chip. The sample answer is **Friday, 4 December 2026**—plus a one-tap / keypad **7** **Confirm I noted this date** loop that logs `"Confirmed by caller"` on the volunteer reminder queue. The source panel highlights the exact supporting words in the 20 November order.
3. Ask **“Pichhli baar kya hua?”**, **“Kya lana hai?”**, **“Poori jaankari batao”** (keypad **5**) for a combined pre-hearing brief, or **“Warrant kya hota hai?”** for plain-Hindi legal glossary explainers. You can also ask **“Kaun sa court hai?”** (reads the 16-character CNR) or **“Kya poochh sakte hain?”**.
4. Say **“Dheere bolo”** / **“Mujhe kuch samajh nahi aaya”** (or toggle **0.75× Slow voice**) for a shorter, slower repeat, **“Case jeetungi?”** or press **8** for **15100** free NALSA legal aid, test safety replies (`"Paise maang rahe hain"` / `"Mujhe dhamki mil rahi hai"` → `112`), and **“Kisi se baat karni hai”** to queue a callback. Say **“Band karo”** or press **#** to hang up.

The keypad uses **1** for the next date, **2** for the last order, **3** for documents, **4** for personal attendance, **5** for the full pre-hearing brief, **7** to confirm you noted the hearing date, **8** for 15100 legal aid, **9** to repeat, and **0** for help/callback (also available while picking a case). The transcript shows answers in Hindi, English, Kannada, or Telugu and includes Roman Hindi for Hindi answers.

| PIN | Synthetic scenario |
| --- | --- |
| `1234` | Ramkali, two authorised case choices |
| `2345` | A different Ramkali with her own case |
| `3456` | Latest order unavailable |
| `4567` | Conflicting dates in order and case register |
| `5678` | Gulab, corrected date and reminder history |
| `6789` | Asha, verification expired |
| `7890` | Reviewed order gives no document direction |
| `8901` | Explicit personal appearance |
| `9012` | Defendant caller, document belongs to plaintiff |
| `1122` | Family helper authorised to hear the date only |
| `2233` | Reminder permission withdrawn |

### Rehearse the date correction

To enter a new case, open **Case records** in the volunteer desk and choose **Add a case record**. Once saved, add the court order—either by pasting verbatim text or uploading a `.txt`, `.html`, or digital `.pdf` order file (plus optional image OCR via `GROQ_VISION_MODEL`)—and follow the review steps before its facts are available to callers.

For the fixed-date rehearsal, run with `CLOCK=demo`. In the volunteer desk, choose **Case records**, select **OS 370/2021**, and correct the date from **6 December** to **4 December 2026**. Enter a reviewer, expiry after 4 December, and the evidence for the correction. Check the previous row is cancelled and the new one is scheduled for **3 December, 6:00 pm IST**.

In **Reminders**, advance the test clock to **3 December 2026, 6:00 pm IST**. On the simulator, answer the incoming reminder and enter **5678**. Choose a reply language to hear the corrected date. The fresh dataset also has Ramkali's reminder due at that time. Use **1234** if answering that one.

## How it works

```text
Browser mic / typed input / keypad
              │
              ▼
Call state → PIN + consent → reply language → authorised case → question
                                                │
                                                ▼
                                Reviewed fact + source + expiry
                                          │                     │
                      Hindi, English, Kannada or Telugu reply  Callback offer
                                          │
                        Closed-loop date confirmation → Reminders log

Volunteer desk → reviewed order or correction → SQLite → consented reminders
```

TypeScript runs in both the React simulator and the Express server. The server keeps case orders separate from case-register updates, computes weekdays, and answers in the selected language. The call can combine facts or retrieve a specific direction from the reviewed order. Try “Was the other side’s lawyer there?” or “When should I go back to court and what paperwork should I file?” The review status, source date, party role and expiry gate the answer—including full pre-hearing briefs (`summary`), 16-character CNR court info (`court_info`), a 20-term Hindi legal glossary, 15100 NALSA handoff, and money/OTP/112 safety replies. Logs record recognised intent and outcome without storing audio, PINs or utterance text, and surface anonymised **Call activity & grounding** metrics in the volunteer desk. Volunteers can record consent separately, store a reviewed legal-aid contact per caller, use server-assisted UP order-sheet extraction (`Suggest from order` supporting `Put up on`, `Fixed for`, `PE/DE`, and Hindi `दिनांक ... को पेश हो`) before manual approval, trigger immediate `date_changed` alerts, cancel reminders by withdrawing consent, and delete a synthetic enrolment.

## Integrations and validation

- Set `GROQ_API_KEY` to enable case-record conversations. Tareekh searches approved facts and reviewed orders linked to the caller’s authorised case. The model receives the relevant passages and up to three recent question-and-answer turns. It retries incomplete or empty answers with a second Groq model and uses passage IDs to attach the original source. Use synthetic records when testing with cloud model APIs.

The glossary uses the Code of Civil Procedure's distinction between preliminary and final decrees and its description of adjournment. The eCourts guide describes the CNR as a 16-character case identifier. [Code of Civil Procedure, section 2(2) and Order XVII](https://www.indiacode.nic.in/bitstream/123456789/2191/1/eng.pdf) · [eCourts Services guide](https://services.ecourts.gov.in/App/apphelp.html)

- The browser provides speech recognition and synthesis where supported, with live voice-bar feedback, manual stop-to-send interim capture, and adjustable `0.75×` / `0.95×` playback pacing. Chrome and Edge differ by installed voices, permissions, network and operating system. Recognition may use the browser vendor's service. Use the keypad for a private PIN and typed fallback or quick prompt chips for rehearsal when microphone access fails.
- Optional `SARVAM_API_KEY` enables server-side Saaras `v4` transcription after sign-in (with live RMS mic level metering) and Bulbul `v3` spoken responses (plus disk-cached fixed prompts under `data/audio` and per-turn `/api/audio/:turnId.wav` playback with a 2.5 s timeout and `<Record>` Saaras transcription on the phone path when `PHONE_STT=saaras`). After PIN verification, choose Hindi (`hi-IN`), English (`en-IN`), Kannada (`kn-IN`), or Telugu (`te-IN`) for replies. The microphone detects the spoken language with Sarvam. With browser-only recognition, choose the microphone language separately. For unfamiliar questions, Sarvam can select relevant record fields from the question text. The app assembles the reply from reviewed facts and offers a volunteer callback when it cannot verify an answer. The key stays on the server. The simulator works without it. [Sarvam speech API](https://docs.sarvam.ai/api-reference/speech-to-text/transcribe), [Sarvam synthesis API](https://docs.sarvam.ai/api-reference/text-to-speech/convert)
- `TELEPHONY_PROVIDER=twilio`, `TELEPHONY_ACCOUNT_ID`, `TELEPHONY_API_TOKEN`, `TELEPHONY_FROM_NUMBER`, and `PUBLIC_BASE_URL` configure live inbound/outbound calls (`POST /api/call/voice-webhook`, `POST /api/call/dial-status`, `POST /api/call/missed-call-webhook`, `/api/live` synthetic-only SSE feed with `DEMO_RESET=1`, SQLite `call_sessions` persistence, answering-machine detection `MachineDetection=Enable`, `SAY_VOICE` fallback, optional `LEGAL_AID_DIAL` bridge, `CALL_HOURS=any` gated on `DEMO_RESET=1`, phone-hash lookup/15-min lockout, Twilio signature check, and a 1-minute scheduler in live clock mode). The call webhooks and reminder status callback require a valid Twilio signature when the provider is configured. Use an HTTPS origin in `PUBLIC_BASE_URL`. For a ringback line, configure its incoming webhook to `POST /api/call/missed-call-webhook`. For outbound reminders and callbacks, set a random `PHONE_HASH_SALT`, a separate 32-byte hex `PHONE_CONTACT_KEY`, and enrol a consented destination in the desk. Set `VOLUNTEER_PHONE` to a verified line for volunteer callbacks. The simulator runs without provider credentials.
- `npm test` runs deterministic intent (including the 150+ phrase `utterances.json` corpus), glossary, date, spoken-Hindi, session, signed Twilio phone-flow, UP order-extraction, VoiceXML, and grounding tests, including a 30-pair factual evaluation. See [the evaluation report](docs/eval-results.md) and [the five-user test sheet](docs/user-test-sheet.md).

Tareekh has synthetic case data, a manually advanced clock, a single demo volunteer account, and simulated callback and reminder delivery. It gives record explanations only. A real pilot would require a legal-aid partner, access controls by assigned case, secure consented contact storage, verified directory information, and operational review and callback capacity.

Wispr Flow activity for the submission is recorded from the team’s own usage history. The repository has no confirmed usage records to report yet.

## Optional HTTPS demo hosting

For a short-lived synthetic preview, create a **Blueprint** in Render from the branch containing [render.yaml](render.yaml). It creates a free Docker web service, checks `/api/health`, and generates an `ADMIN_PASSWORD`. The signed-in **Reset demo** controls restore the sample records and are available only on the simulated clock with telephony disabled. Share the volunteer password separately with authorised reviewers. When the HTTPS service is ready, verify the health endpoint, one full call, the source panel and volunteer sign-in. Rehearse after a cold start. Free services sleep after inactivity and reset their SQLite filesystem on restart, so use the packaged seed and keep the local demo ready. Keep the service provisioned through the team's review window. [Render Docker setup](https://render.com/docs/docker), [Render free service limits](https://render.com/docs/free)
