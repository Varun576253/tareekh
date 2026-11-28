import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { CallReply, Source } from '../api';
import { copy, intentLabel, type Copy, type Language } from '../i18n';
import { DateCard } from './DateCard';
import { Icon } from './Icon';

export interface Turn {
  role: 'user' | 'service';
  text: string;
  gloss?: string;
  language?: Language;
  meta?: string;
  hearingDate?: string;
  caseLabel?: string;
  court?: string;
  source?: Source;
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

export function Transcript({
  labels: t, language, turns, call, interim, entry, pending, repeat, readOnly, emptyText, onEntry, onSubmit, onPick, onRepeat,
}: TranscriptProps) {
  const scroll = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const keepFocus = useRef(false);
  const [showMore, setShowMore] = useState(false);
  const stage = call?.stage;
  const promptLanguage = call?.language === 'en' || call?.language === 'hi' ? call.language : language;
  const promptCopy = copy[promptLanguage];
  const active = stage && stage !== 'ended';
  const privateEntry = stage === 'pin';
  const placeholder = privateEntry ? t.typePin : stage === 'pick' ? t.typePick : t.typeQuestion;

  useEffect(() => {
    const panel = scroll.current;
    if (!panel) return;
    const last = panel.lastElementChild as HTMLElement | null;
    if (last?.classList.contains('has-date-card')) {
      panel.scrollTop = Math.max(0, last.offsetTop - 8);
    } else {
      panel.scrollTop = panel.scrollHeight;
    }
  }, [turns.length, interim, pending]);

  useEffect(() => {
    if (!pending && keepFocus.current) {
      keepFocus.current = false;
      field.current?.focus({ preventScroll: true });
    }
  }, [pending, turns.length]);

  useEffect(() => {
    if (stage !== 'questions') setShowMore(false);
  }, [stage]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (entry.trim()) {
      keepFocus.current = true;
      field.current?.focus({ preventScroll: true });
      onSubmit(entry.trim());
    }
  }

  return (
    <section className="card transcript" data-testid="call-transcript" aria-labelledby="transcript-title">
      <header className="card-title transcript-header">
        <div className="transcript-title-group">
          <h2 id="transcript-title">{t.transcript}</h2>
          <p>{t.transcriptSub}</p>
        </div>
        <div className="transcript-header-actions">
          {call?.caseLabel && active && (
            <span className="active-case-pill" data-testid="active-case-pill">
              {call.caseLabel}{call.court ? ` · ${call.court}` : ''}
            </span>
          )}
          {repeat && active && (
            <button
              className="icon-button repeat-answer"
              type="button"
              onClick={onRepeat}
              aria-label={t.repeat}
              title={t.repeat}
              disabled={pending}
              data-testid="repeat-answer"
            >
              <Icon name="refresh" size={19} />
            </button>
          )}
        </div>
      </header>

      <div className="conversation" ref={scroll} role="log" aria-live="polite" aria-relevant="additions">
        {!turns.length && !pending && (
          <div className="empty-transcript">
            <p>{emptyText ?? t.placeholder}</p>
            {!readOnly && (
              <ul className="empty-steps">
                <li>{t.step1}</li>
                <li>{t.step2}</li>
                <li>{t.step3}</li>
              </ul>
            )}
          </div>
        )}
        {turns.map((turn, index) => (
          <div className={`turn ${turn.role}${turn.hearingDate ? ' has-date-card' : ''}`} key={index}>
            {turn.hearingDate && (
              <DateCard
                hearingDate={turn.hearingDate}
                caseLabel={turn.caseLabel}
                court={turn.court}
                source={turn.source}
                language={turn.language ?? language}
                readOnly={readOnly}
                disabled={pending}
                dateConfirmed={call?.dateConfirmed}
                onConfirmDate={call?.confirmableDate && !call?.dateConfirmed ? () => onPick(7) : undefined}
                onAsk={(prompt) => onSubmit(prompt)}
              />
            )}
            <div className="turn-name">
              {turn.role === 'service' ? t.tareekh : t.you}
              {turn.meta && <span className="turn-meta">{turn.meta}</span>}
            </div>
            <p lang={turn.role === 'service' ? turn.language ?? 'hi' : undefined}>{turn.text}</p>
            {turn.gloss && turn.gloss !== turn.text && <p className="gloss" lang="hi-Latn">{turn.gloss}</p>}
          </div>
        ))}
        {interim && (
          <div className="turn user interim">
            <div className="turn-name">{t.speechStart}</div>
            <p>{privateEntry ? '● ● ● ●' : interim}</p>
          </div>
        )}
        {pending && <p className="working-state"><span />{t.working}</p>}
      </div>

      {active && !readOnly && (
        <div className="transcript-controls">
          {stage === 'pin' && <p className="voice-hint">{t.pinExample}</p>}
          {stage === 'pick' && !!call?.cases?.length && (
            <div className="case-buttons" aria-label={t.choose}>
              {call.cases.map(({ number, label }) => (
                <button
                  key={number}
                  className="button light-button"
                  type="button"
                  data-testid={`case-${number}`}
                  disabled={pending}
                  onClick={() => onPick(number)}
                >
                  {number}. {label}
                </button>
              ))}
            </div>
          )}
          {stage === 'questions' && (
            <div className="prompt-chips" role="group" lang={promptLanguage} aria-label={promptCopy.sayOrTap}>
              <span className="prompt-chips-label">{promptCopy.sayOrTap}:</span>
              {promptCopy.quickPrompts.map((prompt) => (
                <button
                  key={prompt}
                  className="prompt-chip"
                  type="button"
                  disabled={pending}
                  onClick={() => onSubmit(prompt)}
                >
                  {prompt}
                </button>
              ))}
              <button
                type="button"
                className="prompt-chip more-prompts-toggle"
                aria-expanded={showMore}
                data-testid="more-questions-toggle"
                onClick={() => setShowMore((value) => !value)}
              >
                {promptCopy.morePromptsLabel}
              </button>
              {showMore && promptCopy.morePrompts.map((prompt) => (
                <button
                  key={prompt}
                  className="prompt-chip secondary-chip"
                  type="button"
                  disabled={pending}
                  onClick={() => { setShowMore(false); onSubmit(prompt); }}
                >
                  {prompt}
                </button>
              ))}
            </div>
          )}
          <form className="question-form" onSubmit={submit}>
            {privateEntry && <Icon name="lock" size={17} />}
            <input
              ref={field}
              data-testid="question-input"
              aria-label={t.typeLabel}
              value={entry}
              type={privateEntry ? 'password' : 'text'}
              inputMode={privateEntry ? 'numeric' : undefined}
              autoComplete="off"
              maxLength={privateEntry ? 80 : 300}
              onChange={(event) => onEntry(event.target.value)}
              placeholder={placeholder}
            />
            <button
              className="button primary-button"
              data-testid="send-question"
              type="submit"
              disabled={pending || !entry.trim()}
            >
              {t.send}
            </button>
          </form>
        </div>
      )}

      <div className={`intent-strip${call?.intent ? ' has-intent' : ''}`}>
        <span>
          {call?.intent ? (
            <>
              {t.understood} <strong data-testid="intent-chip">{intentLabel(call.intent, language)}</strong>
            </>
          ) : t.noIntent}
        </span>
      </div>
    </section>
  );
}
