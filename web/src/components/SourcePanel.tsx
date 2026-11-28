import { useState } from 'react';
import { formatDate, type Source } from '../api';
import type { Copy, Language } from '../i18n';
import { Icon } from './Icon';

function HighlightedOrder({ text, quote }: { text: string; quote?: string }) {
  if (!quote || quote === text) return <>{text}</>;
  const idx = text.indexOf(quote);
  if (idx === -1) return <>{text}</>;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="source-highlight">{quote}</mark>
      {text.slice(idx + quote.length)}
    </>
  );
}

export function SourcePanel({ source, blocked, labels: t, language, summaryText, caseLabel, court }: {
  source?: Source; blocked: boolean; labels: Copy; language: Language; summaryText?: string; caseLabel?: string; court?: string;
}) {
  const [copied, setCopied] = useState(false);

  const headerLine = [caseLabel, court].filter(Boolean).join(' · ');
  const shareText = source && summaryText
    ? `${headerLine ? `${headerLine}\n` : ''}${summaryText}\n(${source.kind === 'metadata' ? t.sourceMetadata : t.sourceOrder}: ${formatDate(source.date, language)} · ${source.reviewer} · 15100)`
    : '';

  async function copyUpdate() {
    if (!shareText) return;
    try {
      await navigator.clipboard.writeText(shareText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch { /* clipboard unavailable */ }
  }

  const expiryText = source ? formatDate(source.expiresAt, language, false) : '';

  return (
    <section className="card source-panel order-strip" data-testid="source-panel" aria-labelledby="source-title">
      <header className="card-title">
        <div><h2 id="source-title">{t.source}</h2><p>{t.sourceSub}</p></div>
        {source && <span className="verified-badge">{t.verified}</span>}
      </header>
      <div className="source-body" aria-live="polite">
        {source ? (
          <>
            <div className="source-top-row">
              <p className="source-kind">
                {source.kind === 'metadata' ? t.sourceMetadata : t.sourceOrder}{' '}
                <time dateTime={source.date}>{formatDate(source.date, language)}</time>
              </p>
              {summaryText && (
                <div className="inline-actions">
                  <button className="copy-btn" type="button" data-testid="copy-update" onClick={() => void copyUpdate()}>
                    <Icon name={copied ? 'check' : 'document'} size={13} />{copied ? t.copied : t.copyUpdate}
                  </button>
                  <a
                    className="copy-btn"
                    data-testid="whatsapp-share"
                    target="_blank"
                    rel="noopener noreferrer"
                    href={`https://wa.me/?text=${encodeURIComponent(shareText)}`}
                  >
                    <Icon name="messages" size={13} />{t.shareWhatsapp}
                  </a>
                  <button className="copy-btn" type="button" data-testid="print-slip" onClick={() => window.print()}>
                    <Icon name="document" size={13} />{t.printSlip}
                  </button>
                </div>
              )}
            </div>
            <blockquote lang="en"><HighlightedOrder text={source.text} quote={source.supportingText} /></blockquote>
            <dl className="source-meta">
              <div><dt>{t.reviewer}</dt><dd className="reviewer-name">{source.reviewer}</dd></div>
              <div><dt>{t.checked}</dt><dd><time dateTime={source.verifiedAt}>{formatDate(source.verifiedAt, language, false)}</time></dd></div>
              <div>
                <dt>{t.expires}</dt>
                <dd>
                  <time dateTime={source.expiresAt}>
                    {language === 'hi' ? `${expiryText} ${t.validUntil}` : `${t.validUntil} ${expiryText}`}
                  </time>
                </dd>
              </div>
            </dl>
          </>
        ) : (
          <div className={`source-placeholder${blocked ? ' blocked' : ''}`}>
            <p>{blocked ? t.sourceBlocked : t.sourceEmpty}</p>
          </div>
        )}
      </div>
    </section>
  );
}
