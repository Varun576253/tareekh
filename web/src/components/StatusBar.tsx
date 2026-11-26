import type { Status } from '../api';
import type { Copy } from '../i18n';
import { speak } from '../voice/tts';
import { Icon } from './Icon';

export function StatusBar({ labels: t, statuses, voiceReady }: { labels: Copy; statuses: Status | null; voiceReady: boolean }) {
  return (
    <footer className="status-bar" aria-label="Integration status" data-testid="integration-status">
      <div className="status-left">
        <span><Icon name="mic" size={16} /><strong>{t.mic}</strong> {voiceReady ? t.micReady : t.unavailable}</span>
        <span><i /> <strong>Sarvam</strong> {statuses?.sarvam.status ?? '—'}</span>
        <span><i /> <strong>Telephony</strong> {statuses?.telephony.status ?? '—'}</span>
        <button className="audio-test-btn" type="button" data-testid="test-audio" onClick={() => speak('नमस्ते। तारीख़ आवाज़ जांच तैयार है।', () => {})}>
          <Icon name="volume" size={14} />{t.testAudio}
        </button>
      </div>
      <span className="status-synthetic"><Icon name="shield" size={16} />{t.synthetic}</span>
    </footer>
  );
}
