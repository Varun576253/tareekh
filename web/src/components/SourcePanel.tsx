import { formatDate, type Source } from '../api';
import type { Copy, Language } from '../i18n';
import { Icon } from './Icon';

export function SourcePanel({ source, blocked, labels: t, language }: {
  source?: Source; blocked: boolean; labels: Copy; language: Language;
}) {
  return (
    <section className="card source-panel" data-testid="source-panel" aria-labelledby="source-title">
      <header className="card-title">
        <span className="heading-icon source-icon"><Icon name="document" size={21} /></span>
        <div><h2 id="source-title">{t.source}</h2><p>{t.sourceSub}</p></div>
        {source && <span className="verified-badge"><Icon name="check" size={14} />{t.verified}</span>}
      </header>
      <div className="source-body" aria-live="polite">
        {source ? <>
          <p className="source-kind">{source.kind === 'metadata' ? t.sourceMetadata : t.sourceOrder} <time dateTime={source.date}>{formatDate(source.date, language)}</time></p>
          <blockquote lang="en">{source.text}</blockquote>
          <dl className="source-meta">
            <div><dt>{t.reviewer}</dt><dd>{source.reviewer}</dd></div>
            <div><dt>{t.checked}</dt><dd><time dateTime={source.verifiedAt}>{formatDate(source.verifiedAt, language, true)} IST</time></dd></div>
            <div><dt>{t.expires}</dt><dd><time dateTime={source.expiresAt}>{formatDate(source.expiresAt, language, true)} IST</time></dd></div>
          </dl>
        </> : <div className={`source-placeholder${blocked ? ' blocked' : ''}`}><Icon name={blocked ? 'info' : 'lock'} size={18}/><p>{blocked ? t.sourceBlocked : t.sourceEmpty}</p></div>}
      </div>
    </section>
  );
}
