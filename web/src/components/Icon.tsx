import type { ReactNode } from 'react';

const paths = {
  mic: <><rect x="9" y="2.5" width="6" height="12" rx="3"/><path d="M5.5 10a6.5 6.5 0 0 0 13 0M12 16.5v5m-3 0h6"/></>,
  phone: <path d="M7.4 3.3 9.3 7a1.4 1.4 0 0 1-.3 1.7l-1.5 1.5a14 14 0 0 0 6.3 6.3l1.5-1.5a1.4 1.4 0 0 1 1.7-.3l3.7 1.9a1.4 1.4 0 0 1 .7 1.6l-.6 2a1.2 1.2 0 0 1-1.2.8C10.5 21 3 13.5 3 4.4a1.2 1.2 0 0 1 .8-1.2l2-.6a1.4 1.4 0 0 1 1.6.7Z"/>,
  end: <path d="M3 13.5v-2.2a2 2 0 0 1 .9-1.7C8.7 6.5 15.3 6.5 20.1 9.6a2 2 0 0 1 .9 1.7v2.2a1 1 0 0 1-1 1h-3a1 1 0 0 1-1-1v-2a13.4 13.4 0 0 0-8 0v2a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1Z"/>,
  volume: <><path d="M4 9v6h4l5 4V5L8 9zM16 9a4 4 0 0 1 0 6m2-8a7 7 0 0 1 0 10"/></>,
  mute: <><path d="M4 9v6h4l5 4V5L8 9zM16 10l4 4m0-4-4 4"/></>,
  keypad: <g fill="currentColor" stroke="none">{[5, 12, 19].map((y) => [5, 12, 19].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1.8" />))}</g>,
  lock: <><rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/></>,
  messages: <path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-8l-5 3v-3H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm2 5h10M7 13h6"/>,
  document: <><path d="M6 3h8l5 5v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"/><path d="M14 3v5h5M8 12h7m-7 4h7"/></>,
  shield: <path d="M12 3 4.5 6v5c0 4.3 2.8 8 7.5 10 4.7-2 7.5-5.7 7.5-10V6L12 3Zm-3 9 2 2 4-4"/>,
  signal: <path d="M4 19v-3m5 3v-6m5 6v-9m5 9V6"/>,
  check: <path d="m5 12 4 4L19 6"/>,
  clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
  desk: <><rect x="4" y="6" width="16" height="13" rx="2"/><path d="M9 6V4h6v2M4 11h16m-9 0v2h2v-2"/></>,
  waveform: <path d="M3 10v4m4-8v12m5-15v18m5-15v12m4-8v4"/>,
  chevron: <path d="m6 9 6 6 6-6"/>,
  grid: <><rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/></>,
  people: <><circle cx="9" cy="8" r="3.2"/><path d="M3 20v-2a5 5 0 0 1 5-5h2a5 5 0 0 1 5 5v2m1-15a3 3 0 0 1 0 6m1 2a5 5 0 0 1 4 5v2"/></>,
  calendar: <><rect x="3.5" y="5.5" width="17" height="15" rx="2"/><path d="M8 3v5m8-5v5M4 10h16m-12 4h3m3 0h2m-8 3h3"/></>,
  refresh: <><path d="M19 10a7.5 7.5 0 1 0-1.3 7.5M19 5v5h-5"/></>,
  info: <><circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/></>,
  plus: <path d="M12 5v14M5 12h14"/>,
  backspace: <><path d="M10 5h9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-9l-7-7 7-7Z"/><path d="m12 9 6 6m0-6-6 6"/></>,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof paths;

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>;
}
