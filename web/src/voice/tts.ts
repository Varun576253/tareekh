import type { Language } from '../i18n';

const bcp47: Record<Language, string> = { hi: 'hi-IN', en: 'en-IN', kn: 'kn-IN', te: 'te-IN' };

if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  window.speechSynthesis.getVoices();
}

const browserVoiceFor = (language: Language) => {
  const locale = language + '-in';
  const voices = window.speechSynthesis.getVoices();
  return voices.find((voice) => voice.lang.toLowerCase() === locale && voice.localService)
    ?? voices.find((voice) => voice.lang.toLowerCase() === locale)
    ?? voices.find((voice) => voice.lang.toLowerCase().startsWith(language + '-'));
};

export function speak(
  text: string,
  done: () => void,
  sarvamSession?: string,
  pace = 0.9,
  language: Language = 'hi',
  fallbackText?: string,
) {
  const safePace = Math.min(1.15, Math.max(0.65, pace));
  const controller = new AbortController();
  let ended = false;
  let audio: HTMLAudioElement | undefined;
  let objectUrl: string | undefined;
  let utterance: SpeechSynthesisUtterance | undefined;
  let speakDelay: number | undefined;
  const timer = window.setTimeout(finish, Math.min(40000, Math.max(9000, text.length * Math.round(160 / safePace))));

  function releaseAudio() {
    audio?.pause();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    audio = undefined;
    objectUrl = undefined;
  }

  function finish() {
    if (ended) return;
    ended = true;
    window.clearTimeout(timer);
    if (speakDelay !== undefined) window.clearTimeout(speakDelay);
    controller.abort();
    releaseAudio();
    done();
  }

  function browserVoice() {
    if (ended) return;
    if (!('speechSynthesis' in window)) { queueMicrotask(finish); return; }
    const nativeVoice = browserVoiceFor(language);
    // Windows often lacks hi-IN voices; English/US voices stay silent on Devanagari, so speak the Roman gloss via en-IN instead.
    const useGloss = !nativeVoice && language !== 'en' && Boolean(fallbackText && fallbackText !== text && /[a-z]/i.test(fallbackText));
    utterance = new SpeechSynthesisUtterance(useGloss ? fallbackText! : text);
    utterance.lang = useGloss ? 'en-IN' : (bcp47[language] ?? 'hi-IN');
    utterance.rate = safePace;
    utterance.voice = (useGloss ? browserVoiceFor('en') : nativeVoice) ?? null;
    utterance.onend = finish;
    utterance.onerror = finish;
    const synth = window.speechSynthesis;
    const busy = synth.speaking || synth.pending;
    if (busy) synth.cancel();
    const startUtterance = () => {
      speakDelay = undefined;
      if (!ended && utterance) synth.speak(utterance);
    };
    if (busy) speakDelay = window.setTimeout(startUtterance, 40);
    else startUtterance();
  }

  if (sarvamSession) {
    const fallback = window.setTimeout(() => controller.abort(), 6000);
    fetch('/api/voice/tts', {
      method: 'POST', body: JSON.stringify({ text, pace: safePace }),
      headers: { 'Content-Type': 'application/json', 'X-Tareekh-Call': sarvamSession }, signal: controller.signal,
    }).then(async (response) => {
      if (!response.ok) throw new Error('Speech synthesis failed');
      const blob = await response.blob();
      if (ended) return;
      objectUrl = URL.createObjectURL(blob);
      audio = new Audio(objectUrl);
      audio.onended = finish;
      audio.onerror = () => { releaseAudio(); browserVoice(); };
      await audio.play();
    }).catch(() => { releaseAudio(); browserVoice(); }).finally(() => window.clearTimeout(fallback));
  } else {
    browserVoice();
  }

  return () => {
    ended = true;
    window.clearTimeout(timer);
    if (speakDelay !== undefined) window.clearTimeout(speakDelay);
    controller.abort();
    releaseAudio();
    if (utterance) window.speechSynthesis.cancel();
  };
}
