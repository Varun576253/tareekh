if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  window.speechSynthesis.getVoices();
}

const hindiVoice = () => {
  const voices = window.speechSynthesis.getVoices();
  return voices.find((voice) => voice.lang.toLowerCase() === 'hi-in' && voice.localService)
    ?? voices.find((voice) => voice.lang.toLowerCase() === 'hi-in')
    ?? voices.find((voice) => voice.lang.toLowerCase().startsWith('hi'));
};

export function speak(text: string, done: () => void, sarvamSession?: string) {
  const controller = new AbortController();
  let ended = false;
  let audio: HTMLAudioElement | undefined;
  let objectUrl: string | undefined;
  let utterance: SpeechSynthesisUtterance | undefined;
  const timer = window.setTimeout(finish, Math.min(40000, Math.max(9000, text.length * 160)));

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
    controller.abort();
    releaseAudio();
    done();
  }

  function browserVoice() {
    if (ended) return;
    if (!('speechSynthesis' in window)) { queueMicrotask(finish); return; }
    utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'hi-IN';
    utterance.rate = 0.9;
    utterance.voice = hindiVoice() ?? null;
    utterance.onend = finish;
    utterance.onerror = finish;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  }

  if (sarvamSession) {
    const fallback = window.setTimeout(() => controller.abort(), 6000);
    fetch('/api/voice/tts', {
      method: 'POST', body: JSON.stringify({ text }),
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
    controller.abort();
    releaseAudio();
    if (utterance) window.speechSynthesis.cancel();
  };
}
