import { useEffect, useRef, useState } from 'react';
import { api, ApiError, type CallReply, type InputKind, type Status } from '../api';
import { Icon } from '../components/Icon';
import { LiveCallPanel, useLiveTurns } from '../components/LiveCallPanel';
import { Phone } from '../components/Phone';
import { SourcePanel } from '../components/SourcePanel';
import { StatusBar } from '../components/StatusBar';
import { Transcript, type Turn } from '../components/Transcript';
import { copy, intentLabel, type Language } from '../i18n';
import { listenBrowser, listenSarvam, voiceSupported, type Listening, type VoiceFailure } from '../voice/stt';
import { speak } from '../voice/tts';

function storedMute() {
  return window.sessionStorage.getItem('tareekh-muted') === '1';
}

function storedSlow() {
  return window.sessionStorage.getItem('tareekh-slow') === '1';
}

export function CallSimulator({ language, status }: { language: Language; status: Status | null }) {
  const t = copy[language];
  const [call, setCall] = useState<CallReply | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [entry, setEntry] = useState('');
  const [keypad, setKeypad] = useState(() => !window.matchMedia('(max-width: 700px)').matches);
  const [keypadPin, setKeypadPin] = useState('');
  const [pending, setPending] = useState(false);
  const [listening, setListening] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [speaking, setSpeaking] = useState(false);
  const [muted, setMuted] = useState(storedMute);
  const [slow, setSlow] = useState(storedSlow);
  const [interim, setInterim] = useState('');
  const [notice, setNotice] = useState('');
  const [browserInput, setBrowserInput] = useState<'hi' | 'en' | ''>('');
  const [incoming, setIncoming] = useState(false);
  const [canRepeat, setCanRepeat] = useState(false);
  const [liveMode, setLiveMode] = useState(false);
  const [demoRunning, setDemoRunning] = useState(false);
  const [lastFailedTurn, setLastFailedTurn] = useState<{ kind: InputKind; value?: string; confidence?: number; alternatives?: string[] } | null>(null);
  const demoAbort = useRef(false);
  const liveEvents = useLiveTurns(status?.liveCalls === true);
  const phoneTurnCount = liveEvents.filter((event) => event.channel === 'phone').length;
  const current = useRef<CallReply | null>(null);
  const capture = useRef<Listening | null>(null);
  const playback = useRef<(() => void) | null>(null);
  const voiceRequested = useRef(false);
  const awaitingServer = useRef(false);
  const silenceCount = useRef(0);
  const noiseHits = useRef(0);
  const scenariosRef = useRef<HTMLDetailsElement>(null);
  const sarvam = status?.sarvam.status === 'configured';
  const serverStt = status?.stt?.status === 'configured' || sarvam;
  const isActive = Boolean(call && call.stage !== 'ended');
  const micReady = voiceSupported(Boolean(serverStt && call?.stage === 'questions'));

  useEffect(() => {
    if (isActive) return;
    let active = true;
    const check = () => api<{ pending: boolean }>('/reminders/incoming')
      .then((data) => { if (active) setIncoming(data.pending); })
      .catch(() => {});
    void check();
    const timer = window.setInterval(check, 3000);
    return () => { active = false; window.clearInterval(timer); };
  }, [isActive]);

  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      const box = scenariosRef.current;
      if (box?.open && event.target instanceof Node && !box.contains(event.target)) box.open = false;
    };
    const closeEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && scenariosRef.current?.open) scenariosRef.current.open = false;
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeEscape);
      voiceRequested.current = false;
      capture.current?.abort();
      playback.current?.();
    };
  }, []);

  function clearCapture() {
    capture.current?.abort();
    capture.current = null;
    setInterim('');
    setListening(false);
    setMicLevel(0);
  }

  function clearPlayback() {
    playback.current?.();
    playback.current = null;
    setSpeaking(false);
  }

  function listen(reply: CallReply, force = false, browserOnly = false) {
    if (reply.stage === 'ended' || (!force && !voiceRequested.current)) return;
    const useSarvam = !browserOnly && !browserInput && serverStt && reply.stage === 'questions' && !!navigator.mediaDevices?.getUserMedia && !!window.MediaRecorder;
    if (!voiceSupported(Boolean(useSarvam))) { if (force) setNotice(t.useInput); return; }
    setNotice('');
    noiseHits.current = 0;
    setListening(true);
    const events = {
      interim(text: string) {
        setInterim(reply.stage === 'pin' && text ? '●' : text);
        if (!text) { capture.current = null; setListening(false); setMicLevel(0); }
      },
      level(value: number) {
        setMicLevel(value);
        if (value >= 0.85) {
          noiseHits.current += 1;
          if (noiseHits.current === 4) setNotice(t.noisyMic);
        } else {
          noiseHits.current = 0;
        }
      },
      result(text: string, confidence?: number, alternatives?: string[]) {
        capture.current = null;
        silenceCount.current = 0;
        void send('speech', text, confidence, alternatives);
      },
      silence() {
        capture.current = null;
        silenceCount.current++;
        if (silenceCount.current >= 2) voiceRequested.current = false;
        void send('silence');
      },
      error(reason: VoiceFailure) {
        capture.current = null;
        setListening(false);
        setInterim('');
        if (useSarvam && voiceSupported(false)) { listen(reply, true, true); return; }
        voiceRequested.current = false;
        setNotice(reason === 'permission' ? t.micPermission : reason === 'device' ? `${t.speechOff}. ${t.useInput}` : t.voiceFailed);
      },
    };
    try {
      capture.current = useSarvam ? listenSarvam(events, reply.sessionId) : listenBrowser(events, browserInput || reply.language);
    } catch {
      events.error('service');
    }
  }

  function play(reply: CallReply, useSlow = slow) {
    clearPlayback();
    if (muted || !reply.text) {
      listen(reply);
      return;
    }
    const pace = reply.pace ?? (useSlow ? 0.75 : 0.95);
    setSpeaking(true);
    playback.current = speak(reply.text, () => {
      playback.current = null;
      setSpeaking(false);
      listen(reply);
    }, sarvam && reply.stage === 'questions' ? reply.sessionId : undefined, pace, reply.language, reply.gloss);
  }

  function showReply(reply: CallReply, userTurn?: Turn) {
    current.current = reply;
    setCall(reply);
    setKeypadPin('');
    const nextSlow = reply.pace !== undefined ? reply.pace < 0.85 : slow;
    if (reply.pace !== undefined && nextSlow !== slow) {
      setSlow(nextSlow);
      window.sessionStorage.setItem('tareekh-slow', nextSlow ? '1' : '0');
    }
    const service: Turn = {
      role: 'service',
      text: reply.text,
      gloss: reply.gloss,
      language: reply.language,
      hearingDate: reply.hearingDate,
      caseLabel: reply.caseLabel,
      court: reply.court,
      source: reply.source,
    };
    if (reply.stage === 'ended') {
      voiceRequested.current = false;
      setCanRepeat(false);
      setNotice('');
      setInterim('');
      setTurns([service]);
    } else {
      if (reply.event === 'transfer_15100') setNotice(t.transfer15100);
      if (reply.stage === 'questions' && (reply.source || ['next_date', 'last_order', 'documents', 'attendance', 'summary', 'glossary'].includes(reply.intent ?? ''))) setCanRepeat(true);
      setTurns((previous) => [...previous, ...(userTurn ? [userTurn] : []), service]);
    }
    play(reply, nextSlow);
  }

  async function start(reminder = false, missedCall = false) {
    if (awaitingServer.current) return;
    awaitingServer.current = true;
    clearCapture();
    clearPlayback();
    setEntry('');
    setKeypadPin('');
    setTurns([]);
    setNotice('');
    setLastFailedTurn(null);
    setPending(true);
    setCanRepeat(false);
    silenceCount.current = 0;
    voiceRequested.current = voiceSupported(false);
    try {
      const reply = await api<CallReply>('/call/start', { method: 'POST', body: JSON.stringify({ reminder, missedCall }) });
      setIncoming(false);
      awaitingServer.current = false;
      setPending(false);
      showReply(reply);
    } catch {
      setNotice(t.error);
    } finally {
      awaitingServer.current = false;
      setPending(false);
    }
  }

  async function send(kind: InputKind, value?: string, confidence?: number, alternatives?: string[]) {
    const previous = current.current;
    if (!previous || previous.stage === 'ended' || awaitingServer.current) return;
    awaitingServer.current = true;
    clearCapture();
    clearPlayback();
    setEntry('');
    setKeypadPin('');
    if (kind !== 'silence') silenceCount.current = 0;
    if (kind === 'text' || kind === 'key' || kind === 'end') voiceRequested.current = false;
    setNotice('');
    setLastFailedTurn(null);
    setPending(true);
    const keypadIntent: Record<string, string> = { '1': 'next_date', '2': 'last_order', '3': 'documents', '4': 'attendance', '5': 'summary', '7': 'confirm_date', '8': 'legal_aid', '9': 'repeat', '0': 'callback' };
    const text = previous.stage === 'pin' ? t.privateEntered : kind === 'key' && previous.stage === 'questions' && value && keypadIntent[value]
      ? intentLabel(keypadIntent[value], language) : value;
    const meta = kind === 'speech'
      ? `${t.voiceInput}${confidence !== undefined ? ` · ${Math.round(confidence * 100)}%` : ''}`
      : kind === 'key' ? t.keypadInput : kind === 'text' ? t.textInput : undefined;
    const userTurn = text && kind !== 'silence' && kind !== 'end' ? { role: 'user' as const, text, meta } : undefined;
    try {
      const reply = await api<CallReply>('/call/input', {
        method: 'POST', body: JSON.stringify({ sessionId: previous.sessionId, value, kind, confidence, alternatives }),
      });
      awaitingServer.current = false;
      setPending(false);
      showReply(reply, userTurn);
    } catch (error) {
      if (error instanceof ApiError && [401, 404, 410].includes(error.status)) {
        current.current = null;
        setCall(null);
        setTurns([]);
        setCanRepeat(false);
        setLastFailedTurn(null);
      } else {
        setLastFailedTurn({ kind, value, confidence, alternatives });
      }
      setNotice(t.error);
    } finally {
      awaitingServer.current = false;
      setPending(false);
    }
  }

  function pressMic() {
    const active = current.current;
    if (!active || active.stage === 'ended') { void start(); return; }
    if (capture.current) {
      voiceRequested.current = false;
      capture.current.finish();
      return;
    }
    clearPlayback();
    silenceCount.current = 0;
    voiceRequested.current = true;
    listen(active, true);
  }

  function pressKey(key: string) {
    if (awaitingServer.current) return;
    if (key === '#') { void send('end'); return; }
    if (current.current?.stage !== 'pin') { void send('key', key); return; }
    clearCapture();
    voiceRequested.current = false;
    if (key === '*') { setKeypadPin((value) => value.slice(0, -1)); return; }
    const buffered = keypadPin + key;
    if (buffered.length === 4) void send('key', buffered);
    else setKeypadPin(buffered);
  }

  function toggleMute() {
    setMuted(!muted);
    window.sessionStorage.setItem('tareekh-muted', muted ? '0' : '1');
    if (!muted && playback.current) {
      clearPlayback();
      if (current.current) listen(current.current);
    }
  }

  function toggleSlow() {
    const next = !slow;
    setSlow(next);
    window.sessionStorage.setItem('tareekh-slow', next ? '1' : '0');
  }

  async function runGuidedDemo() {
    if (demoRunning || awaitingServer.current) return;
    demoAbort.current = false;
    setDemoRunning(true);
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    try {
      await start(false, false);
      voiceRequested.current = false;
      clearCapture();
      const steps: Array<[InputKind, string]> = [
        ['key', '1234'],
        ['key', '1'],
        ['text', language === 'en' ? 'When is the next hearing date?' : 'अगली तारीख़ कब है?'],
        ['text', language === 'en' ? 'What documents are needed?' : 'क्या लाना है?'],
      ];
      for (const [kind, val] of steps) {
        await wait(1400);
        if (demoAbort.current) break;
        voiceRequested.current = false;
        clearCapture();
        await send(kind, val);
      }
    } finally {
      setDemoRunning(false);
    }
  }

  function typeEntry(value: string) {
    if (capture.current || playback.current) {
      voiceRequested.current = false;
      clearCapture();
      clearPlayback();
    }
    setEntry(value);
  }

  return (
    <main className="site-shell simulator-shell" id="main-content" data-active={isActive}>
      <section className="simulator-intro">
        <div>
          <span className="synthetic-tag mobile-synthetic">{t.synthetic}</span>
          <h1>{t.title}</h1>
          <p>{t.subtitle}</p>
        </div>
        <div className="demo-controls">
          <div className="demo-pin"><Icon name="lock" size={15} /><span>{t.demoPin}</span><code>1234</code></div>
          <button type="button" className="button light-button" data-testid="guided-demo" disabled={pending || demoRunning} onClick={() => void runGuidedDemo()}>
            <Icon name="waveform" size={15} />{demoRunning ? t.demoRunning : t.guidedDemo}
          </button>
          <details className="demo-scenarios" ref={scenariosRef}>
            <summary>{t.scenarios}<Icon name="chevron" size={14} /></summary>
            <dl>
              <div><dt>{t.stale}</dt><dd><code>6789</code></dd></div>
              <div><dt>{t.conflict}</dt><dd><code>4567</code></dd></div>
              <div><dt>{t.corrected}</dt><dd><code>5678</code></dd></div>
              <div><dt>{t.personalAttendance}</dt><dd><code>8901</code></dd></div>
              <div><dt>{t.defendantRole}</dt><dd><code>9012</code></dd></div>
              <div><dt>{t.helperScope}</dt><dd><code>1122</code></dd></div>
              <div><dt>{t.missingOrder}</dt><dd><code>3456</code></dd></div>
            </dl>
          </details>
          {status?.liveCalls && <button type="button" className="button light-button" data-testid="toggle-live-feed" onClick={() => setLiveMode(!liveMode)}>
            <Icon name="signal" size={15} />
            {liveMode ? t.backToSim : `${t.liveFeed}${phoneTurnCount ? ` (${phoneTurnCount})` : ''}`}
          </button>}
        </div>
      </section>

      {incoming && !isActive && <div className="incoming-call" role="status" data-testid="incoming-reminder">
        <span><Icon name="phone" size={19} /><strong>{t.incoming}</strong></span>
        <button className="button primary-button" disabled={pending} type="button" data-testid="answer-reminder" onClick={() => void start(true)}>{t.answerCall}</button>
      </div>}
      {notice && (
        <div className="notice" role="status">
          <Icon name="info" size={18} />
          <span>{notice}</span>
          {lastFailedTurn && (
            <button type="button" className="button light-button" data-testid="retry-turn" disabled={pending}
              onClick={() => void send(lastFailedTurn.kind, lastFailedTurn.value, lastFailedTurn.confidence, lastFailedTurn.alternatives)}>
              {t.retryTurn}
            </button>
          )}
        </div>
      )}
      {listening && (
        <div className={`mic-quality-pill ${micLevel >= 0.85 ? 'is-noisy' : micLevel >= 0.12 ? 'is-clear' : 'is-quiet'}`} aria-live="polite">
          <span>{micLevel >= 0.85 ? t.micNoisy : micLevel >= 0.12 ? t.micClear : t.micQuiet}</span>
        </div>
      )}

      <div className="simulator-grid">
        <Phone labels={t} stage={call?.stage} working={pending} supported={micReady} keypad={keypad} keypadCount={keypadPin.length}
          listening={listening} micLevel={micLevel} speaking={speaking} muted={muted} slow={slow}
          onMic={pressMic} onMissedCall={() => void start(false, true)} onMute={toggleMute} onToggleSlow={toggleSlow}
          onToggleKeypad={() => setKeypad(!keypad)} onKey={pressKey} onEnd={() => { demoAbort.current = true; void send('end'); }}
          microphoneLanguage={call?.stage === 'questions' && voiceSupported(false) ? (
            <label className="mic-language">
              {language === 'hi' ? 'बोलने की भाषा' : 'Microphone language'}
              <select value={browserInput} onChange={(event) => {
                voiceRequested.current = false;
                clearCapture();
                const selected = event.target.value;
                setBrowserInput(selected === 'hi' || selected === 'en' ? selected : '');
              }}>
                <option value="">{serverStt ? (language === 'hi' ? 'अपने आप' : 'Auto-detect') : (language === 'hi' ? 'जवाब की भाषा' : 'Same as replies')}</option>
                <option value="hi">हिंदी</option>
                <option value="en">English</option>
              </select>
            </label>
          ) : undefined} />
        {liveMode ? <LiveCallPanel language={language} events={liveEvents} /> : <div className="call-evidence">
          <Transcript labels={t} language={language} turns={turns} call={call} interim={interim} entry={entry} pending={pending}
            repeat={canRepeat} onEntry={typeEntry} onSubmit={(value) => void send('text', value)} onPick={(number) => void send('key', String(number))} onRepeat={() => void send('key', '9')} />
          <SourcePanel labels={t} language={language} source={call?.source} caseLabel={call?.caseLabel} court={call?.court} summaryText={call?.source ? `${call.text}\n${call.gloss}` : undefined} blocked={Boolean(call?.answered === false && call.stage === 'questions' && ['next_date', 'last_order', 'documents', 'attendance', 'summary', 'record_question', 'unknown'].includes(call.intent ?? ''))} />
        </div>}
      </div>
      <StatusBar labels={t} />
      <p className="privacy-note">{t.privacy}</p>
    </main>
  );
}
