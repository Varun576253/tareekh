# Tareekh handoff

## Run and rehearse

1. From the workspace root, run `docker compose up --build` and open `http://localhost:8080`. The synthetic demo needs no environment file.
2. Start a call, say **“Ek do teen chaar”**, and pick **“Pehla”**. Ask **“Agli tareekh kab hai?”** and **“Kya lana hai?”**. The desk should report **Friday, 4 December 2026** and a **certified copy of the khatauni** for the plaintiff.
3. Open `/admin` with `tareekh-demo`. Correct **OS 370/2021** from 6 Dec to 4 Dec, then advance the reminder clock to **3 Dec at 6 pm IST**. Return to the simulator, answer the incoming call, and enter **5678** to hear the corrected date.
4. Start a new call with **6789**, ask for the next date, then request a callback. The record is flagged as expired and the callback appears in the volunteer queue.

Use the exact Hindi lines and shot order in [DEMO_SCRIPT.md](DEMO_SCRIPT.md). The keypad and typed fallback exercise the same call flow and work if browser speech is unavailable.

## Evidence and open checks

- The automated suite passed 249 tests. [The grounding report](eval-results.md) records zero critical errors across 30 synthetic pairs.
- Fresh-copy Compose passed with no `.env` at port 8080. Headless Edge completed the typed and keypad call, order review, date change, reminder authentication and callback. [Screenshots](screenshots/) show the simulator, source panel, reminder reschedule and volunteer desk.
- Headless Chrome received the synthetic Hindi WAV but yielded no recognition transcript. The full speech UI and server path passed with injected Hindi interim and final recognition events. Rehearse live microphone input and Hindi playback on the recording device.
- [The 12-slide PDF](../deck/pitch.pdf) and [editable deck](../deck/deck.html) include actual simulator and reminder evidence. The measurement slide reports automated grounding and describes the listener check.
- The volunteer desk and telephony use synthetic data and simulated delivery. Live Sarvam awaits a configured key.
- The dependency audit found zero issues in the Docker runtime dependency set. The full audit also reported zero findings after upgrading Vitest to 5.1.2. The submitted demo runs the production Express build.

## Team submission

Complete the [five-user test](user-test-sheet.md), add observed counts to the deck, and record the team's actual Wispr Flow usage in the README. Record the demo, upload it unlisted, and create and push the public repository. Use the optional HTTPS steps in the README if the team wants a live link. The [public Scaler schedule](https://hackos.scaler.com/wispr/) lists **29 November 2026** for Round 2 submissions. Confirm the exact cutoff, official rubric, required fields and the team’s Round 1 entry in the signed-in dashboard.
