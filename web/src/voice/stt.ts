interface RecognitionAlternative { transcript: string; confidence: number }
interface RecognitionResult {
  readonly isFinal: boolean;
  readonly length: number;
  readonly [index: number]: RecognitionAlternative;
}
interface RecognitionEvent {
  resultIndex: number;
  results: ArrayLike<RecognitionResult>;
}
interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onspeechstart: (() => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type VoiceWindow = Window & { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };

export interface Listening {
  finish(): void;
  abort(): void;
}

export type VoiceFailure = 'permission' | 'device' | 'service';

interface VoiceEvents {
  interim(text: string): void;
  result(text: string, confidence?: number, alternatives?: string[]): void;
  silence(): void;
  error(reason: VoiceFailure): void;
  level?(value: number): void;
}

const recognitionConstructor = () => {
  const voiceWindow = window as VoiceWindow;
  return voiceWindow.SpeechRecognition ?? voiceWindow.webkitSpeechRecognition;
};

export function voiceSupported(sarvam: boolean) {
  return window.isSecureContext && Boolean(recognitionConstructor() || (sarvam && navigator.mediaDevices && 'MediaRecorder' in window));
}

const bcp47 = { hi: 'hi-IN', en: 'en-IN', kn: 'kn-IN', te: 'te-IN' } as const;

export function listenBrowser(events: VoiceEvents, language: 'hi' | 'en' | 'kn' | 'te'): Listening {
  const Constructor = recognitionConstructor();
  if (!Constructor) throw new Error('Speech recognition unavailable');
  const recognition = new Constructor();
  recognition.lang = bcp47[language] ?? 'hi-IN';
  recognition.interimResults = true;
  recognition.continuous = false;
  recognition.maxAlternatives = 3;
  let done = false;
  let userStopped = false;
  let latestInterim = '';
  let latestConfidence: number | undefined;
  let timer: number;

  function settle(callback: () => void) {
    if (done) return;
    done = true;
    window.clearTimeout(timer);
    callback();
  }

  function timeout() {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      settle(events.silence);
      recognition.abort();
    }, 8000);
  }

  recognition.onspeechstart = timeout;
  recognition.onresult = (event) => {
    const parts: string[] = [];
    for (let i = 0; i < event.results.length; i++) parts.push(event.results[i][0].transcript);
    const full = parts.join(' ').trim();
    const current = event.results[event.resultIndex];
    const speech = current[0];
    if (current.isFinal && full) {
      const prefix = parts.slice(0, event.resultIndex).join(' ').trim();
      const alternatives: string[] = [];
      for (let alt = 1; alt < Math.min(current.length, 3); alt++) {
        const candidate = [prefix, current[alt]?.transcript].filter(Boolean).join(' ').trim();
        if (candidate && candidate !== full && !alternatives.includes(candidate)) alternatives.push(candidate);
      }
      settle(() => {
        recognition.abort();
        events.result(full, speech.confidence > 0 ? speech.confidence : undefined, alternatives.length ? alternatives : undefined);
      });
    } else if (!done) {
      latestInterim = full;
      latestConfidence = speech.confidence > 0 ? speech.confidence : undefined;
      timeout();
      events.interim(full);
    }
  };
  recognition.onerror = ({ error }) => {
    if (error === 'no-speech') settle(events.silence);
    else if (error !== 'aborted') settle(() => events.error(error === 'not-allowed' || error === 'service-not-allowed'
      ? 'permission' : error === 'audio-capture' ? 'device' : 'service'));
  };
  recognition.onend = () => settle(() => {
    if (userStopped && latestInterim) events.result(latestInterim, latestConfidence);
    else if (userStopped) events.interim('');
    else events.silence();
  });
  recognition.start();
  timeout();

  return {
    finish() {
      if (done) return;
      userStopped = true;
      recognition.stop();
    },
    abort() {
      settle(() => {});
      recognition.abort();
    },
  };
}

export function listenSarvam(events: VoiceEvents, sessionId: string): Listening {
  let recorder: MediaRecorder | undefined;
  let stream: MediaStream | undefined;
  let context: AudioContext | undefined;
  let timer: number;
  let aborted = false;
  let silent = false;
  const chunks: Blob[] = [];
  const request = new AbortController();

  function cleanUp() {
    window.clearInterval(timer);
    stream?.getTracks().forEach((track) => track.stop());
    void context?.close().catch(() => {});
  }

  navigator.mediaDevices.getUserMedia({ audio: true }).then((audioStream) => {
    stream = audioStream;
    if (aborted) { cleanUp(); return; }
    recorder = new MediaRecorder(audioStream);
    recorder.ondataavailable = ({ data }) => { if (data.size) chunks.push(data); };
    recorder.onerror = () => { cleanUp(); if (!aborted) events.error('device'); };
    recorder.onstop = async () => {
      cleanUp();
      if (aborted) return;
      if (silent || !chunks.length) { events.silence(); return; }
      events.interim('…');
      try {
        const response = await fetch('/api/voice/stt', {
          method: 'POST', headers: { 'X-Tareekh-Call': sessionId },
          body: new Blob(chunks, { type: recorder?.mimeType || 'audio/webm' }), signal: request.signal,
        });
        if (!response.ok) throw new Error('Speech recognition failed');
        const { text } = await response.json() as { text: string };
        if (!aborted) text?.trim() ? events.result(text.trim()) : events.silence();
      } catch {
        if (!aborted) events.error('service');
      }
    };

    recorder.start();
    context = new AudioContext();
    const analyser = context.createAnalyser();
    context.createMediaStreamSource(audioStream).connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    const started = performance.now();
    let lastVoice = 0;
    timer = window.setInterval(() => {
      if (recorder?.state !== 'recording') return;
      const now = performance.now();
      analyser.getByteTimeDomainData(samples);
      const rms = Math.sqrt(samples.reduce((sum, sample) => sum + (sample - 128) ** 2, 0) / samples.length);
      events.level?.(Math.min(1, rms / 24));
      if (rms > 1.8) lastVoice = now;
      if ((lastVoice && now - lastVoice > 850) || now - started > (lastVoice ? 14000 : 8000)) {
        silent = !lastVoice;
        recorder.stop();
      }
    }, 100);
  }).catch((error: unknown) => {
    cleanUp();
    if (!aborted) events.error(error instanceof DOMException && error.name === 'NotAllowedError' ? 'permission' : 'device');
  });

  return {
    finish() {
      if (recorder?.state === 'recording') { silent = false; recorder.stop(); }
      else if (!recorder) { aborted = true; events.interim(''); }
    },
    abort() {
      aborted = true;
      request.abort();
      if (recorder?.state === 'recording') recorder.stop();
      cleanUp();
    },
  };
}
