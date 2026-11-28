import type { CSSProperties } from 'react';
import { Icon } from './Icon';
import { Keypad } from './Keypad';
import type { Stage } from '../api';
import type { Copy } from '../i18n';

interface PhoneProps {
  labels: Copy;
  stage?: Stage;
  microphoneLanguage?: import('react').ReactNode;
  working: boolean;
  listening: boolean;
  speaking: boolean;
  micLevel: number;
  supported: boolean;
  muted: boolean;
  slow: boolean;
  keypad: boolean;
  keypadCount: number;
  onMic(): void;
  onMissedCall(): void;
  onMute(): void;
  onToggleSlow(): void;
  onToggleKeypad(): void;
  onKey(key: string): void;
  onEnd(): void;
}

export function Phone({ labels: t, ...state }: PhoneProps) {
  const active = Boolean(state.stage && state.stage !== 'ended');
  const title = state.working ? t.working : state.listening ? t.listening : state.speaking ? t.speaking :
    active ? t.active : state.stage === 'ended' ? t.ended : t.ready;
  const micLabel = !active ? state.stage === 'ended' ? t.startAgain : t.start
    : state.listening ? t.stop : !state.supported ? t.speechOff : state.speaking ? t.interrupt : t.tap;
  const stageHint = state.stage === 'pin' ? t.privacyNote : state.stage === 'pick' ? t.choose :
    state.stage === 'language' ? 'हिंदी / English / ಕನ್ನಡ / తెలుగు' : state.stage === 'locked' ? t.locked : active ? t.requests : t.introHint;

  return (
    <section className="phone" aria-label={t.line} data-testid="phone-panel">
      <div className="phone-top">
        <div className="line-icon"><Icon name="phone" size={20} /></div>
        <div className="line-label"><h2>{t.line}</h2><p>{t.lineSub}</p></div>
        <Icon name="signal" size={20} />
      </div>

      <div className="phone-mic-area">
        <span className={`call-pill${active ? ' on-call' : ''}`} data-testid="call-stage">
          <span />{title}
          {(state.listening || state.speaking) && <i className="voice-bars" aria-hidden="true"><b /><b /><b /></i>}
        </span>
        <div className="mic-stage">
          <button
            className="phone-round volume-control" type="button" aria-label={state.muted ? t.unmute : t.mute}
            title={state.muted ? t.unmute : t.mute} onClick={state.onMute} aria-pressed={state.muted}
          ><Icon name={state.muted ? 'mute' : 'volume'} size={23} /></button>
          <button
            className={`mic-button${state.listening ? ' is-listening' : ''}`} data-testid={active ? 'talk' : 'start-call'}
            style={state.listening ? { '--mic-level': state.micLevel } as CSSProperties : undefined}
            type="button" aria-label={micLabel} disabled={state.working || (active && !state.supported)} onClick={state.onMic}
          ><Icon name={state.listening ? 'waveform' : 'mic'} size={34} /></button>
          <button className="phone-round" type="button" aria-expanded={state.keypad} aria-label={state.keypad ? t.hide : t.show}
            title={state.keypad ? t.hide : t.show} onClick={state.onToggleKeypad}><Icon name="keypad" size={21} /></button>
        </div>
        <div className="mic-caption">
          <strong>{micLabel}</strong>
          <p>{active && !state.supported ? t.useInput : stageHint}</p>
          {state.microphoneLanguage}
        </div>
        <div className="phone-actions-row">
          <button
            className={`speed-pill${state.slow ? ' is-slow' : ''}`} type="button"
            aria-pressed={state.slow} data-testid="toggle-slow" onClick={state.onToggleSlow}
          >{state.slow ? t.slowSpeed : t.normalSpeed}</button>
          {!active && <button
            className="speed-pill missed-call-btn" type="button" disabled={state.working}
            data-testid="missed-call" onClick={state.onMissedCall}
          ><Icon name="phone" size={13} />{t.missedCall}</button>}
        </div>
      </div>

      {state.keypad && (
        <div className="keypad-area">
          <div className="keypad-heading">
            <span>{t.numberPad}</span>
            {state.stage === 'pin' && <span className="pin-progress" aria-label={`${state.keypadCount} / 4`}>
              {[0, 1, 2, 3].map((index) => <span key={index} className={index < state.keypadCount ? 'filled' : undefined} />)}
            </span>}
          </div>
          <Keypad stage={state.stage} labels={t} enabled={active && !state.working} onKey={state.onKey} />
        </div>
      )}

      {active && <button className="end-call" type="button" disabled={state.working} onClick={state.onEnd} data-testid="end-call"><Icon name="end" size={20} />{t.end}</button>}
    </section>
  );
}
