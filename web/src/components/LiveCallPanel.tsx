import { useEffect, useState } from 'react';
import type { CallReply, Source } from '../api';
import { copy, intentLabel, type Language } from '../i18n';
import { SourcePanel } from './SourcePanel';
import { Transcript, type Turn } from './Transcript';

export interface LiveEvent {
  id: string;
  ts: string;
  channel: 'phone' | 'simulator';
  stage: CallReply['stage'];
  language?: Language;
  intent?: string;
  text: string;
  gloss: string;
  answered?: boolean;
  caseLabel?: string;
  court?: string;
  source?: Source;
  delayMs?: number;
}

export function useLiveTurns(enabled: boolean) {
  const [events, setEvents] = useState<LiveEvent[]>([]);
  useEffect(() => {
    if (!enabled || typeof EventSource === 'undefined') return;
    const source = new EventSource('/api/live');
    const onTurn = (message: MessageEvent<string>) => {
      try {
        const parsed = JSON.parse(message.data) as LiveEvent;
        setEvents((previous) => (previous.some((e) => e.id === parsed.id) ? previous : [...previous.slice(-24), parsed]));
      } catch { /* ignore malformed event */ }
    };
    source.addEventListener('turn', onTurn as EventListener);
    return () => {
      source.removeEventListener('turn', onTurn as EventListener);
      source.close();
    };
  }, [enabled]);
  return events;
}

export function LiveCallPanel({ language, events }: { language: Language; events: LiveEvent[] }) {
  const items = events.filter((event) => event.channel === 'phone');
  const t = copy[language];
  const latest = items[items.length - 1];
  const turns: Turn[] = items.map((event) => ({
    role: 'service',
    text: event.text,
    gloss: event.gloss,
    language: event.language,
    meta: [
      event.intent ? intentLabel(event.intent, language) : undefined,
      event.delayMs !== undefined ? `${event.delayMs} ms` : undefined,
    ].filter(Boolean).join(' · ') || undefined,
  }));
  const call: CallReply | null = latest
    ? {
        sessionId: 'live-phone',
        stage: latest.stage,
        language: latest.language ?? 'hi',
        text: latest.text,
        gloss: latest.gloss,
        intent: latest.intent,
        answered: latest.answered,
        caseLabel: latest.caseLabel,
        court: latest.court,
        source: latest.source,
      }
    : null;

  return (
    <div className="call-evidence" data-testid="live-call-panel">
      <Transcript
        labels={t}
        language={language}
        turns={turns}
        call={call}
        interim=""
        entry=""
        pending={false}
        repeat={false}
        readOnly
        emptyText={t.liveEmpty}
        onEntry={() => {}}
        onSubmit={() => {}}
        onPick={() => {}}
        onRepeat={() => {}}
      />
      <SourcePanel
        labels={t}
        language={language}
        source={latest?.source}
        summaryText={latest?.source ? `${latest.text}\n${latest.gloss}` : undefined}
        blocked={Boolean(latest?.answered === false && latest?.stage === 'questions'
          && ['next_date', 'last_order', 'documents', 'attendance', 'summary'].includes(latest.intent ?? ''))}
      />
    </div>
  );
}
