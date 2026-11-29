import type { Source } from './answers.js';

export type LiveTurnEvent = {
  id: string;
  ts: string;
  channel: 'phone' | 'simulator';
  stage: string;
  language?: 'hi' | 'en' | 'kn' | 'te';
  intent?: string;
  callerText?: string;
  text: string;
  gloss: string;
  answered?: boolean;
  caseLabel?: string;
  court?: string;
  source?: Source;
  delayMs?: number;
};

type Listener = (event: LiveTurnEvent) => void;

const listeners = new Set<Listener>();
const recent: LiveTurnEvent[] = [];
const MAX_RECENT = 20;

export function liveDemoEnabled() {
  return process.env.DEMO_RESET === '1'
    && (process.env.NODE_ENV !== 'production' || process.env.ENABLE_LIVE_DEMO === '1');
}

export function publishLiveTurn(event: LiveTurnEvent) {
  if (!liveDemoEnabled()) return;
  recent.push(event);
  if (recent.length > MAX_RECENT) recent.shift();
  for (const listener of listeners) listener(event);
}

export function subscribeLiveTurns(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function recentLiveTurns(): LiveTurnEvent[] {
  return [...recent];
}
