import { useEffect, useState } from 'react';
import { api, type Status } from './api';
import { Icon } from './components/Icon';
import { AdminLanguage, adminText, copy, type Language } from './i18n';
import { Admin } from './pages/Admin';
import { CallSimulator } from './pages/CallSimulator';

export function App() {
  const [language, setLanguage] = useState<Language>(() => localStorage.getItem('tareekh-language') === 'en' ? 'en' : 'hi');
  const [adminLanguage, setAdminLanguage] = useState<Language>(() => localStorage.getItem('tareekh-admin-language') === 'hi' ? 'hi' : 'en');
  const [status, setStatus] = useState<Status | null>(null);
  const isAdmin = window.location.pathname.startsWith('/admin');
  const activeLanguage = isAdmin ? adminLanguage : language;
  const setActiveLanguage = isAdmin ? setAdminLanguage : setLanguage;
  const t = copy[activeLanguage];

  useEffect(() => {
    api<Status>('/status').then(setStatus).catch(() => {});
  }, []);

  useEffect(() => {
    document.documentElement.lang = activeLanguage;
    localStorage.setItem('tareekh-language', language);
    localStorage.setItem('tareekh-admin-language', adminLanguage);
    document.title = isAdmin ? adminText(adminLanguage, 'Volunteer desk') + ' | Tareekh' : 'Tareekh | तारीख़';
  }, [activeLanguage, adminLanguage, isAdmin, language]);

  return (
    <>
      <a className="skip-link" href="#main-content">{activeLanguage === 'hi' ? 'मुख्य भाग पर जाएँ' : 'Skip to content'}</a>
      <header className="site-header">
        <div className="site-shell header-inner">
          <a className="wordmark" href="/" aria-label="Tareekh home">
            <span className="brand-mark" aria-hidden="true"><span>T</span></span>
            <span>tareekh<span className="wordmark-period">.</span></span>
          </a>
          <div className="header-right">
            <span className="synthetic-tag"><Icon name="shield" size={15}/>{t.synthetic}</span>
            <nav aria-label={activeLanguage === 'hi' ? 'मुख्य नेविगेशन' : 'Main navigation'}>
              {isAdmin ? <a className="header-link" href="/" data-testid="back-to-simulator"><Icon name="phone" size={17}/>{adminText(adminLanguage, "Call simulator")}</a> :
                <a className="header-link" href="/admin" data-testid="open-admin"><Icon name="desk" size={17}/>{t.admin}</a>}
            </nav>
            <div className="language-toggle" role="group" aria-label="Language">
              <button type="button" className={activeLanguage === 'hi' ? 'selected' : ''} aria-pressed={activeLanguage === 'hi'} lang="hi" data-testid="language-hi" onClick={() => setActiveLanguage('hi')}>हिंदी</button>
              <button type="button" className={activeLanguage === 'en' ? 'selected' : ''} aria-pressed={activeLanguage === 'en'} lang="en" data-testid="language-en" onClick={() => setActiveLanguage('en')}>EN</button>
            </div>
          </div>
        </div>
      </header>
      {isAdmin ? <AdminLanguage.Provider value={adminLanguage}><Admin status={status} /></AdminLanguage.Provider> : <CallSimulator language={language} status={status} />}
    </>
  );
}
