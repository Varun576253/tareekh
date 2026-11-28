import { useEffect, useRef, type FormEvent } from 'react';
import type { CallReply } from '../api';
import { copy, intentLabel, type Copy, type Language } from '../i18n';
import { Icon } from './Icon';

export interface Turn {
  role: 'user' | 'service';
  text: string;
  gloss?: string;
  language?: Language;
  meta?: string;
}

interface TranscriptProps {
  labels: Copy;
  language: Language;
  turns: Turn[];
  call: CallReply | null;
  interim: string;
  entry: string;
  pending: boolean;
  repeat: boolean;
  readOnly?: boolean;
  emptyText?: string;
  onEntry(value: string): void;
  onSubmit(value: string): void;
  onPick(number: number): void;
  onRepeat(): void;
}

export function Transcript({ labels: t, language, turns, call, interim, entry, pending, repeat, readOnly, emptyText, onEntry, onSubmit, onPick, onRepeat }: TranscriptProps) {
  const scroll = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const stage = call?.stage;
  const promptLanguage = call?.language ?? language;
  const promptCopy = copy[promptLanguage];
  const active = stage && stage !== 'ended';
  const privateEntry = stage === 'pin';
  const placeholder = privateEntry ? t.typePin : stage === 'pick' ? t.typePick : t.typeQuestion;

  useEffect(() => {
    const panel = scroll.current;
    if (panel) panel.scrollTop = panel.scrollHeight;
  }, [turns.length, interim, pending]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (entry.trim()) onSubmit(entry.trim());
  }

  return (
    <section className="card transcript" data-testid="call-transcript" aria-labelledby="transcript-title">
      <header className="card-title">
        <span className="heading-icon"><Icon name="messages" size={21} /></span>
        <div>
          <h2 id="transcript-title">{t.transcript}</h2>
          <p>{t.transcriptSub}</p>
        </div>
        {call?.caseLabel && active && <span className="active-case-pill" data-testid="active-case-pill">{call.caseLabel}{call.court ? ` · ${call.court}` : ''}</span>}
        {repeat && active && <button className="icon-button repeat-answer" type="button" onClick={onRepeat} aria-label={t.repeat} title={t.repeat} disabled={pending} data-testid="repeat-answer"><Icon name="refresh" size={19}/></button>}
      </header>
      <div className="conversation" ref={scroll} role="log" aria-live="polite" aria-relevant="additions">
        {!turns.length && !pending && <div className="empty-transcript">
          <span className="empty-wave"><Icon name="waveform" size={26} /></span>
          <p>{emptyText ?? t.placeholder}</p>
          {!readOnly && <ul className="empty-steps"><li>{t.step1}</li><li>{t.step2}</li><li>{t.step3}</li></ul>}
        </div>}
        {turns.map((turn, index) => (
          <div className={`turn ${turn.role}`} key={index}>
            <div className="turn-name">
              {turn.role === 'service' ? <><Icon name="waveform" size={14} />{t.tareekh}</> : t.you}
              {turn.meta && <span className="turn-meta">{turn.meta}</span>}
            </div>
            <p lang={turn.role === 'service' ? turn.language ?? 'hi' : undefined}>{turn.text}</p>
            {turn.gloss && turn.gloss !== turn.text && <p className="gloss" lang="hi-Latn">{turn.gloss}</p>}
          </div>
        ))}
        {interim && <div className="turn user interim"><div className="turn-name">{t.speechStart}</div><p>{privateEntry ? '● ● ● ●' : interim}</p></div>}
        {pending && <p className="working-state"><span />{t.working}</p>}
      </div>
      {active && !readOnly && <>
        {stage === 'pin' && <p className="voice-hint"><Icon name="mic" size={14} />{t.pinExample}</p>}
        {stage === 'language' && <div className="case-buttons" role="group" aria-label={t.replyLanguage}>
          <button className="button light-button" type="button" data-testid="reply-hindi" lang="hi" disabled={pending} onClick={() => onPick(1)}>हिंदी</button>
          <button className="button light-button" type="button" data-testid="reply-english" lang="en" disabled={pending} onClick={() => onPick(2)}>English</button>
          <button className="button light-button" type="button" data-testid="reply-kannada" lang="kn" disabled={pending} onClick={() => onPick(3)}>ಕನ್ನಡ</button>
          <button className="button light-button" type="button" data-testid="reply-telugu" lang="te" disabled={pending} onClick={() => onPick(4)}>తెలుగు</button>
        </div>}
        {stage === 'pick' && !!call?.cases?.length && <div className="case-buttons" aria-label={t.choose}>
          {call.cases.map(({ number, label }) => <button key={number} className="button light-button" type="button" data-testid={`case-${number}`} disabled={pending} onClick={() => onPick(number)}>{number}. {label}</button>)}
        </div>}
        {stage === 'questions' && call?.confirmableDate && !call?.dateConfirmed && (
          <div className="case-buttons">
            <button className="button secondary-button" type="button" data-testid="confirm-date" disabled={pending} onClick={() => onPick(7)}>
              <Icon name="check" size={16} />{t.confirmDateBtn}
            </button>
          </div>
        )}
        {stage === 'questions' && <div className="prompt-chips" role="group" lang={promptLanguage} aria-label={promptCopy.sayOrTap}>
          <span className="prompt-chips-label">{promptCopy.sayOrTap}:</span>
          {promptCopy.quickPrompts.map((prompt) => (
            <button key={prompt} className="prompt-chip" type="button" disabled={pending} onClick={() => onSubmit(prompt)}>{prompt}</button>
          ))}
        </div>}
        <form className="question-form" onSubmit={submit}>
          {privateEntry && <Icon name="lock" size={17} />}
          <input ref={field} data-testid="question-input" aria-label={t.typeLabel} value={entry} type={privateEntry ? 'password' : 'text'} inputMode={privateEntry ? 'numeric' : undefined}
            autoComplete="off" maxLength={privateEntry ? 80 : 300} onChange={(event) => onEntry(event.target.value)} placeholder={placeholder} />
          <button className="button primary-button" data-testid="send-question" type="submit" disabled={pending || !entry.trim()}>{t.send}</button>
        </form>
      </>}
      <div className={`intent-strip${call?.intent ? ' has-intent' : ''}`}>
        <Icon name={call?.intent ? 'check' : 'info'} size={16}/>
        {call?.intent ? <span>{t.understood} <strong data-testid="intent-chip">{intentLabel(call.intent, language)}</strong></span> : <span>{t.noIntent}</span>}
      </div>
    </section>
  );
}
