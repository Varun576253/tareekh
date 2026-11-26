import { useEffect, useState } from 'react';
import { api, type Status } from './api';
import { Icon } from './components/Icon';
import { copy, type Language } from './i18n';
import { Admin } from './pages/Admin';
import { CallSimulator } from './pages/CallSimulator';

export function App() {
  const [language, setLanguage] = useState<Language>(() => localStorage.getItem('tareekh-language') === 'en' ? 'en' : 'hi');
  const [status, setStatus] = useState<Status | null>(null);
  const isAdmin = window.location.pathname.startsWith('/admin');
  const t = copy[language];

  useEffect(() => {
    api<Status>('/status').then(setStatus).catch(() => {});
  }, []);

  useEffect(() => {
    document.documentElement.lang = isAdmin ? 'en' : language;
    localStorage.setItem('tareekh-language', language);
    document.title = isAdmin ? 'Volunteer desk | Tareekh' : 'Tareekh | तारीख़';
  }, [isAdmin, language]);

  return (
    <>
      <a className="skip-link" href="#main-content">{language === 'hi' && !isAdmin ? 'मुख्य भाग पर जाएँ' : 'Skip to content'}</a>
      <header className="site-header">
        <div className="site-shell header-inner">
          <a className="wordmark" href="/" aria-label="Tareekh home">
            <span className="brand-mark" aria-hidden="true"><span>T</span></span>
            <span>tareekh<span className="wordmark-period">.</span></span>
          </a>
          <div className="header-right">
            <span className="synthetic-tag"><Icon name="shield" size={15}/>{t.synthetic}</span>
            <nav aria-label={language === 'hi' && !isAdmin ? 'मुख्य नेविगेशन' : 'Main navigation'}>
              {isAdmin ? <a className="header-link" href="/" data-testid="back-to-simulator"><Icon name="phone" size={17}/>Call simulator</a> :
                <a className="header-link" href="/admin" data-testid="open-admin"><Icon name="desk" size={17}/>{t.admin}</a>}
            </nav>
            {!isAdmin && <div className="language-toggle" role="group" aria-label="Language">
              <button type="button" className={language === 'hi' ? 'selected' : ''} aria-pressed={language === 'hi'} lang="hi" data-testid="language-hi" onClick={() => setLanguage('hi')}>हिंदी</button>
              <button type="button" className={language === 'en' ? 'selected' : ''} aria-pressed={language === 'en'} lang="en" data-testid="language-en" onClick={() => setLanguage('en')}>EN</button>
            </div>}
          </div>
        </div>
      </header>
      {isAdmin ? <Admin status={status} /> : <CallSimulator language={language} status={status} />}
    </>
  );
}
