import type { Status } from '../api';
import { adminText, type Copy, type Language } from '../i18n';
import { speak } from '../voice/tts';
import { Icon } from './Icon';

export function StatusBar({ labels: t, language = 'hi', statuses, voiceReady }: { labels: Copy; language?: Language; statuses: Status | null; voiceReady: boolean }) {
  return (
    <footer className="status-bar" aria-label="Integration status" data-testid="integration-status">
      <div className="status-left">
        <span><Icon name="mic" size={16} /><strong>{t.mic}</strong> {voiceReady ? t.micReady : t.unavailable}</span>
        <span><i /> <strong>Sarvam</strong> {statuses ? adminText(language, statuses.sarvam.status) : '—'}</span>
        <span><i /> <strong>{adminText(language, 'Telephony')}</strong> {statuses ? adminText(language, statuses.telephony.status) : '—'}</span>
        {statuses?.sarvam.status === 'key not set' && <span data-testid="zero-key-ready"><Icon name="check" size={14} />{t.zeroKeyReady}</span>}
        <button className="audio-test-btn" type="button" data-testid="test-audio" onClick={() => speak(t.testAudioPhrase, () => {}, undefined, 0.9, language)}>
          <Icon name="volume" size={14} />{t.testAudio}
        </button>
      </div>
      <span className="status-synthetic"><Icon name="shield" size={16} />{t.synthetic}</span>
    </footer>
  );
}
