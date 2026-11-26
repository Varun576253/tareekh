# Tareekh

Tareekh is a Hindi phone-service prototype for civil litigants in Sitapur. A caller uses a private PIN and asks when their case is listed, what happened last time, what papers the order names, or whether it explicitly directs them to appear. Each answer comes from a volunteer-reviewed fact with a dated source. When the record is missing, expired, or contradictory, the call offers a volunteer callback. The browser simulator uses twelve synthetic cases.

## Run the demo

```bash
docker compose up --build
```

Open [the call simulator](http://localhost:8080) or [the volunteer desk](http://localhost:8080/admin). The volunteer demo password is `tareekh-demo`. Compose seeds a SQLite volume on the first boot, and its health endpoint is `/api/health`.

For a local run with Node.js 22 or newer, use `npm ci`, `npm run build`, then `npm start`. The local database is `data/tareekh.db` by default. For a fresh rehearsal alongside your existing run, set `DB_PATH` to a new writable file and `PORT` to a free port. Both runs use the November 2026 test clock.

## The first minute

1. Start a call—or click **Try missed-call ringback** (`मिस्ड कॉल टेस्ट करें`) to simulate a zero-balance missed-call callback. Use Chrome or Edge on localhost or HTTPS. Allow microphone access when prompted, then say **“Ek do teen chaar”** (spoken `"double"` digits like `"double ek double do"` also work). You can also enter `1234` using the keypad or typed fallback.
2. Say **“Pehla”** or **“Pehla maamla”** to choose **OS 214/2019** (shown in the active case pill). Ask **“Agli tareekh kab hai?”** or tap a quick prompt chip. The sample answer is **Friday, 4 December 2026**. The source panel shows the 20 November order and its 26 November review.
3. Ask **“Pichhli baar kya hua?”**, **“Kya lana hai?”**, or **“Poori jaankari batao”** (keypad **5**) for a combined pre-hearing brief. The verified order requires Ramkali, as the plaintiff, to file a certified khatauni copy. You can also ask **“Kaun sa court hai?”** or **“Kya poochh sakte hain?”**.
4. Say **“Dheere bolo”** (or toggle **0.75× Slow voice**) to slow down and repeat the last answer across browser TTS and Sarvam Bulbul, **“Dobara”** to repeat, **“Case jeetungi?”** to verify legal-advice refusal with Ramkali’s saved legal-aid contact, and **“Kisi se baat karni hai”** to queue a callback. Say **“Band karo”** or press **#** to hang up.

The keypad uses **1** for the next date, **2** for the last order, **3** for documents, **4** for personal attendance, **5** for the full pre-hearing brief, **9** to repeat, and **0** for help/callback (also available while picking a case). Callers can see the same Hindi and Roman-Hindi answer on screen when sound is unavailable.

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

In the volunteer desk, choose **Case records**, select **OS 370/2021**, and correct the date from **6 December** to **4 December 2026**. Enter a reviewer, expiry after 4 December, and the evidence for the correction. Check the previous row is cancelled and the new one is scheduled for **3 December, 6:00 pm IST**.

In **Reminders**, advance the test clock to **3 December 2026, 6:00 pm IST**. On the simulator, answer the incoming reminder and enter **5678**. The corrected date is read after the PIN. The fresh dataset also has Ramkali's reminder due at that time. Use **1234** if answering that one.

## How it works

```text
Browser mic / typed input / keypad
              │
              ▼
Call state → PIN + consent → authorised case → intent
                                                │
                                                ▼
                                Reviewed fact + source + expiry
                                    │                     │
                              Hindi response         Callback offer

Volunteer desk → reviewed order or correction → SQLite → consented reminders
```

TypeScript runs in both the React simulator and the Express server. The server keeps case orders separate from case-register updates, computes weekdays, and fills fixed Hindi answer templates across Hindi, Hinglish, and Sitapur/Awadhi rural phrasing. The review status, source date, party role and expiry gate the answer—including full pre-hearing briefs (`summary`) and court info (`court_info`). Logs record recognised intent and outcome without storing audio, PINs or utterance text, and surface anonymised **Call activity & grounding** metrics in the volunteer desk. Volunteers can record consent separately, store a reviewed **legal-aid / lawyer contact** per caller, use **Suggest from order** to pre-fill draft facts from pasted court orders before manual approval, cancel reminders by withdrawing consent, and delete a synthetic enrolment.

## Integrations and validation

- The browser provides speech recognition and synthesis where supported, with live voice-bar feedback, manual stop-to-send interim capture, and adjustable `0.75×` / `0.95×` playback pacing. Chrome and Edge differ by installed voices, permissions, network and operating system. Recognition may use the browser vendor's service. Use the keypad for a private PIN and typed fallback or quick prompt chips for rehearsal when microphone access fails.
- Optional `SARVAM_API_KEY` enables server-side Saaras transcription after sign-in (with live RMS mic level metering) and Bulbul for spoken responses (with pace control). The key stays on the server. The simulator works without it. [Sarvam speech API](https://docs.sarvam.ai/api-reference/speech-to-text/transcribe), [Sarvam synthesis API](https://docs.sarvam.ai/api-reference/text-to-speech/convert)
- `TELEPHONY_PROVIDER` (`exotel`, `twilio`, or `vobiz`), `TELEPHONY_ACCOUNT_ID`, and `TELEPHONY_API_TOKEN` are optional adapter settings, alongside a Hindi IVR VoiceXML webhook (`POST /api/call/voice-webhook`) that bridges DTMF `Digits` and `SpeechResult` into the same `CallService`. Without provider credentials, the adapter reports `unconfigured` and leaves all calls and reminder delivery in the simulator.
- `npm test` runs 205 deterministic intent, date, number, session, VoiceXML, and grounding tests, including a 30-pair factual evaluation. See [the evaluation report](docs/eval-results.md) and [the five-user test sheet](docs/user-test-sheet.md).

Tareekh has synthetic case data, a manually advanced clock, a single demo volunteer account, and simulated callback and reminder delivery. It gives record explanations only. A real pilot would require a legal-aid partner, access controls by assigned case, secure consented contact storage, verified directory information, and operational review and callback capacity.

The team records its actual Wispr Flow activities before submission. Add the task, what was dictated, and the resulting change once the team has completed it.

## Optional HTTPS demo hosting

For a short-lived synthetic preview, create a **Web Service** in Render from the team repository, select **Docker**, set the Dockerfile path to `./Dockerfile`, and choose **Free**. Use `/api/health` for the health check and set a strong `ADMIN_PASSWORD` in the service settings. Share the volunteer password separately with authorised reviewers. When the HTTPS service is ready, verify the health endpoint, one full call, the source panel and volunteer sign-in. Rehearse after a cold start. Free services sleep after inactivity and reset their SQLite filesystem on restart, so use the packaged seed and keep the local demo ready. Keep the service provisioned through the team's review window. [Render Docker setup](https://render.com/docs/docker), [Render free service limits](https://render.com/docs/free)
