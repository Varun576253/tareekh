import { useState } from 'react';
import type { Source } from '../api';
import type { Language } from '../i18n';

const monthHindi = [
  'जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून',
  'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर',
];
const monthEnglish = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const weekdayHindi = ['रविवार', 'सोमवार', 'मंगलवार', 'बुधवार', 'गुरुवार', 'शुक्रवार', 'शनिवार'];
const weekdayEnglish = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function stampDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.valueOf())) return '';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
  return parts.replace(/\//g, '.');
}

function UnderlinedOrder({ text, quote }: { text: string; quote?: string }) {
  if (!quote || quote === text) return <>{text}</>;
  const idx = text.indexOf(quote);
  if (idx === -1) return <>{text}</>;
  return (
    <>
      {text.slice(0, idx)}
      <u className="date-order-underline">{quote}</u>
      {text.slice(idx + quote.length)}
    </>
  );
}

export function DateCard({
  hearingDate,
  caseLabel,
  court,
  source,
  language,
  readOnly,
  disabled,
  dateConfirmed,
  onConfirmDate,
  onAsk,
}: {
  hearingDate: string;
  caseLabel?: string;
  court?: string;
  source?: Source;
  language: Language;
  readOnly?: boolean;
  disabled?: boolean;
  dateConfirmed?: boolean;
  onConfirmDate?(): void;
  onAsk?(prompt: string): void;
}) {
  const [localNoted, setLocalNoted] = useState(false);
  const noted = Boolean(dateConfirmed || localNoted);
  const parsed = new Date(`${hearingDate}T00:00:00Z`);
  if (Number.isNaN(parsed.valueOf())) return null;

  const day = parsed.getUTCDate();
  const monthIdx = parsed.getUTCMonth();
  const year = parsed.getUTCFullYear();
  const weekdayIdx = parsed.getUTCDay();
  const checkedStamp = source?.verifiedAt ? stampDate(source.verifiedAt) : '';

  const courtLine = [
    court,
    caseLabel ? (language === 'hi' ? `मामला ${caseLabel}` : `Case ${caseLabel}`) : undefined,
  ].filter(Boolean).join(' · ');

  return (
    <article className="date-card" data-testid="date-card" lang={language}>
      <header className="date-card-head">
        <span className="date-card-kicker">{language === 'hi' ? 'अगली तारीख़' : 'Next hearing'}</span>
        {checkedStamp && (
          <span className="date-stamp" data-testid="date-card-stamp">
            {language === 'hi' ? `जाँचा गया · ${checkedStamp}` : `Checked · ${checkedStamp}`}
          </span>
        )}
      </header>

      <div className="date-card-hero">
        <time dateTime={hearingDate} className="date-card-day">{day}</time>
        <div className="date-card-month-wrap">
          <strong className="date-card-month">
            {(language === 'hi' ? monthHindi : monthEnglish)[monthIdx]} {year}
          </strong>
          <span className="date-card-weekday">
            {(language === 'hi' ? weekdayHindi : weekdayEnglish)[weekdayIdx]}
          </span>
        </div>
      </div>

      {courtLine && <p className="date-card-court">{courtLine}</p>}

      {source?.text && (
        <p className="date-card-order" lang="en">
          <UnderlinedOrder text={source.text} quote={source.supportingText} />
        </p>
      )}

      {!readOnly && onAsk && (
        <div className="date-card-actions">
          <button
            type="button"
            className={`date-note-btn${noted ? ' noted' : ''}`}
            aria-pressed={noted}
            disabled={disabled}
            data-testid="confirm-noted-date"
            onClick={() => {
              if (!noted) {
                setLocalNoted(true);
                onConfirmDate?.();
              } else {
                setLocalNoted(false);
              }
            }}
          >
            {noted
              ? (language === 'hi' ? '✓ तारीख़ नोट कर ली' : '✓ Date noted')
              : (language === 'hi' ? 'हाँ, तारीख़ नोट कर ली' : 'Yes, I noted the date')}
          </button>
          <button
            type="button"
            className="date-follow-btn"
            disabled={disabled}
            onClick={() => onAsk(language === 'hi' ? 'क्या लाना है?' : 'What to bring')}
          >
            {language === 'hi' ? 'क्या लाना है?' : 'What to bring?'}
          </button>
          <button
            type="button"
            className="date-follow-btn"
            disabled={disabled}
            onClick={() => onAsk(language === 'hi' ? 'पिछली बार क्या हुआ?' : 'Last hearing')}
          >
            {language === 'hi' ? 'पिछली बार क्या हुआ?' : 'Last hearing?'}
          </button>
        </div>
      )}
    </article>
  );
}
