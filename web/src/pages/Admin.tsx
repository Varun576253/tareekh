import { api, ApiError, type Status } from '../api';
import { AdminLanguage, useAdminText } from '../i18n';
import { useContext, useEffect, useRef, useState, type FormEvent } from 'react';
import { Icon, type IconName } from '../components/Icon';
import { LiveCallPanel, useLiveTurns } from '../components/LiveCallPanel';
import { AdminCallbacks, AdminReminders, TestClock } from './AdminActivity';
import { AdminCallers } from './AdminCallers';
import { AdminRecords, StatusBadge } from './AdminRecords';
import type { AdminData, AdminMutation, AdminMutationResult } from './adminTypes';

const sections = [
  ['overview', 'Overview', 'grid'], ['live', 'Live call', 'signal'], ['cases', 'Case records', 'document'],
  ['callers', 'Callers', 'people'], ['reminders', 'Reminders', 'calendar'], ['callbacks', 'Callbacks', 'phone'],
] as const satisfies [string, string, IconName][];

type Section = typeof sections[number][0];

export function Admin({ status }: { status: Status | null }) {
  const t = useAdminText();
  const adminLang = useContext(AdminLanguage);
  const liveEvents = useLiveTurns(status?.liveCalls === true);
  const [token, setToken] = useState(() => sessionStorage.getItem('tareekh-admin') ?? '');
  const [data, setData] = useState<AdminData | null>(null);
  const [section, setSection] = useState<Section>('overview');
  const [notice, setNotice] = useState<{ type: 'error' | 'success'; message: string }>();
  const [confirmReset, setConfirmReset] = useState(false);
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const mutationVersion = useRef(0);

  function logout() {
    setConfirmReset(false);
    setToken('');
    setData(null);
    setSection('overview');
    sessionStorage.removeItem('tareekh-admin');
  }

  function fail(error: unknown) {
    setNotice({ type: 'error', message: error instanceof Error ? t(error.message) : t("The volunteer service could not be reached.") });
    if (error instanceof ApiError && error.status === 401) logout();
  }

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    let fetching = false;
    let loaded = false;

    async function refresh() {
      if (locked.current || fetching || document.hidden) return;
      fetching = true;
      const version = mutationVersion.current;
      try {
        const next = await api<AdminData>('/admin', { signal: controller.signal }, token);
        if (!controller.signal.aborted && !locked.current && version === mutationVersion.current) {
          loaded = true;
          setData(next);
        }
      } catch (error) {
        if (!controller.signal.aborted && version === mutationVersion.current
          && (!loaded || (error instanceof ApiError && error.status === 401))) fail(error);
      } finally {
        fetching = false;
      }
    }

    void refresh();
    const timer = window.setInterval(refresh, 5000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [token]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (locked.current) return;
    const form = event.currentTarget;
    const password = new FormData(form).get('password');
    form.reset();
    locked.current = true;
    setNotice(undefined);
    setBusy(true);
    try {
      const result = await api<{ token: string }>('/admin/login', { method: 'POST', body: JSON.stringify({ password }) });
      sessionStorage.setItem('tareekh-admin', result.token);
      setToken(result.token);
    } catch (error) {
      fail(error);
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  const mutate: AdminMutation = async (path, method, body, success) => {
    if (locked.current) return false;
    mutationVersion.current++;
    locked.current = true;
    setNotice(undefined);
    setBusy(true);
    try {
      const result = await api<AdminMutationResult>(`/admin${path}`, { method, body: body && JSON.stringify(body) }, token);
      try {
        setData(await api<AdminData>('/admin', {}, token));
        setNotice({ type: 'success', message: typeof success === 'function' ? success(result) : success });
      } catch {
        setNotice({ type: 'error', message: t("The change was saved, but the view could not refresh. Reload the page for the latest records.") });
      }
      return result;
    } catch (error) {
      fail(error);
      return false;
    } finally {
      locked.current = false;
      setBusy(false);
    }
  };

  const alert = notice && <div className={`notice ${notice.type}`} role={notice.type === 'error' ? 'alert' : 'status'} data-testid="admin-notice">
    <Icon name={notice.type === 'error' ? 'info' : 'check'} size={18} />{notice.message}
  </div>;

  if (!token) return <main className="site-shell admin-login" id="main-content">
    <section className="card admin-card login-card">
      <span className="synthetic-tag mobile-synthetic"><Icon name="shield" size={15} />{t("Synthetic demo data")}</span>
      <span className="heading-icon"><Icon name="lock" size={25} /></span>
      <h1>{t("Volunteer desk")}</h1>
      <p>{t("Sign in to review case sources, manage enrolments and respond to callback requests.")}</p>
      {alert}
      <form className="admin-form" onSubmit={(event) => void signIn(event)}>
        <label>{t("Volunteer password")}<input required type="password" name="password" maxLength={256} autoComplete="current-password" data-testid="admin-password" /></label>
        <button type="submit" className="button primary-button" disabled={busy} data-testid="admin-login">{busy ? t("Signing in…") : t("Sign in")}</button>
      </form>
      {status?.usingDefaultPassword && <div className="login-hint">{t("Demo password")} <code>tareekh-demo</code></div>}
    </section>
  </main>;

  return <main className="site-shell admin-shell" id="main-content">
    <header className="admin-intro">
      <div><span className="synthetic-tag mobile-synthetic"><Icon name="shield" size={15} />{t("Synthetic demo data")}</span><h1>{t("Volunteer desk")}</h1><p>{t("Review court records and manage consented follow-ups.")}</p></div>
      <button type="button" className="button light-button" disabled={busy} data-testid="admin-logout" onClick={() => { logout(); setNotice(undefined); }}>{t("Sign out")}</button>
    </header>
    {alert}
    {data ? <div className="admin-layout">
      <nav className="admin-nav" aria-label={t("Volunteer sections")}>
        {sections.filter(([id]) => id !== 'live' || status?.liveCalls).map(([id, label, icon]) => <button className={id === section ? 'current' : ''} type="button" key={id} aria-current={id === section ? 'page' : undefined}
          data-testid={`admin-nav-${id}`} onClick={() => { setSection(id); setNotice(undefined); }}><Icon name={icon} size={18} />{t(label)}</button>)}
        <div className="admin-nav-status"><Icon name="signal" size={17} /><span>{t("Telephony")}</span><StatusBadge status={data.telephony.status} /></div>
      </nav>
      <div className="admin-content" key={section}>
        {section === 'overview' && <div className="admin-stack">
          <section className="admin-overview" aria-label={t("Volunteer desk summary")}>
            {[
              { label: t("Synthetic cases"), value: data.cases.length, icon: 'document' as const, id: 'cases' as const },
              { label: t("Pending reminders"), value: data.reminders.filter((row) => row.status === 'scheduled').length, icon: 'calendar' as const, id: 'reminders' as const },
              { label: t("Open callbacks"), value: data.callbacks.filter((row) => row.status === 'open').length, icon: 'phone' as const, id: 'callbacks' as const },
            ].map(({ label, value, icon, id }) => <button className="card metric-card" type="button" key={id} onClick={() => setSection(id)}>
              <span className="heading-icon"><Icon name={icon} size={20} /></span><strong>{value}</strong><span>{label}</span>
            </button>)}
          </section>
          {!data.realClock && <TestClock clock={data.clock} mutate={mutate} busy={busy} />}
          {data.canReset && <div className="inline-actions">
            {confirmReset ? <>
              <span>{t("Restore sample records and clear desk changes?")}</span>
              <button className="button danger-button" type="button" disabled={busy}
                onClick={() => void mutate('/reset', 'POST', {}, t("Sample records restored.")).then((saved) => { if (saved) setConfirmReset(false); })}>{t("Restore sample records")}</button>
              <button className="button light-button" type="button" onClick={() => setConfirmReset(false)}>{t("Cancel")}</button>
            </> : <button className="button light-button" type="button" onClick={() => setConfirmReset(true)}>{t("Reset demo")}</button>}
          </div>}
          {data.metrics && <section className="card admin-card" aria-labelledby="metrics-heading">
            <div className="admin-card-heading"><span className="heading-icon source-icon"><Icon name="waveform" /></span><div><h2 id="metrics-heading">{t("Call activity & grounding")}</h2><p>{t("Anonymised pilot metrics logged without storing PINs, audio, or utterance text.")}</p></div></div>
            <div className="metrics-row">
              <div><strong>{data.metrics.totalTurns}</strong><span>{t("Call turns")} ({data.metrics.totalSessions ?? 0} {t("calls")})</span></div>
              <div><strong>{data.metrics.totalTurns ? `${Math.round((data.metrics.answeredTurns / data.metrics.totalTurns) * 100)}%` : '—'}</strong><span>{t("Verified answer rate")}</span></div>
              <div><strong>{data.metrics.callbacksPer10Calls ?? 0}</strong><span>{t("Callbacks / 10 calls")}</span></div>
              <div><strong>{data.metrics.repeatRate == null ? '—' : `${data.metrics.repeatRate}%`}</strong><span>{t("Repeat or slower rate")}</span></div>
              <div><strong>{data.metrics.medianLatencyMs == null ? '—' : `${data.metrics.medianLatencyMs} ms`}</strong><span>{t("Median server response")}</span></div>
              {(data.metrics.medianSttMs != null || data.metrics.medianTtsMs != null) && (
                <div><strong>{[data.metrics.medianSttMs, data.metrics.medianLogicMs, data.metrics.medianTtsMs].map((v) => v == null ? '—' : `${v}`).join(' / ')} ms</strong><span>{t("Median STT / Logic / TTS")}</span></div>
              )}
              <div><strong>{data.metrics.reminderDeliveryRate == null ? '—' : `${data.metrics.reminderDeliveryRate}%`}</strong><span>{t("Carrier connection rate")}</span></div>
            </div>
            {!!data.metrics.byIntent.length && <div className="intent-chips">
              {data.metrics.byIntent.map(({ intent, count }) => <span className="admin-badge" key={intent}>{intent.replaceAll('_', ' ')}: {count}</span>)}
            </div>}
          </section>}
          <section className="card admin-card" aria-labelledby="integrations-heading">
            <div className="admin-card-heading"><span className="heading-icon source-icon"><Icon name="signal" /></span><div><h2 id="integrations-heading">{t("Integrations")}</h2><p>{data.telephony.status === 'configured' ? t("Reminder calls use the live carrier.") : t("Reminder calls run in the simulator.")}</p></div></div>
            <div className="integration-details">
              <span>{t("Telephony")} <StatusBadge status={data.telephony.status} /></span>
              <span>Sarvam <StatusBadge status={status?.sarvam.status ?? 'loading'} /></span>
              {data.audit && <span>{t("Audit ledger")} <StatusBadge status={data.audit.valid ? 'verified' : 'conflict'} /> <small>({data.audit.entries}{data.audit.latestHash ? ` · ${data.audit.latestHash.slice(0, 8)}` : ''})</small></span>}
              {data.usingDefaultPassword && <span>{t("Password")} <StatusBadge status="demo-default" /></span>}
            </div>
          </section>
        </div>}
        {section === 'live' && <section className="card admin-card" aria-labelledby="live-call-heading">
          <div className="admin-card-heading"><span className="heading-icon source-icon"><Icon name="signal" /></span><div><h2 id="live-call-heading">{t("Follow live phone calls")}</h2><p>{t("Anonymised live turns streamed from the carrier webhook without phone numbers or PINs.")}</p></div></div>
          <LiveCallPanel language={adminLang} events={liveEvents} />
        </section>}
        {section === 'cases' && <AdminRecords data={data} mutate={mutate} busy={busy} />}
        {section === 'callers' && <AdminCallers data={data} mutate={mutate} busy={busy} />}
        {section === 'reminders' && <AdminReminders data={data} mutate={mutate} busy={busy} />}
        {section === 'callbacks' && <AdminCallbacks data={data} mutate={mutate} busy={busy} />}
      </div>
    </div> : notice?.type === 'error' ? <button className="button light-button" type="button" onClick={() => window.location.reload()}>{t("Retry loading desk")}</button> : <p role="status">{t("Loading volunteer desk…")}</p>}
  </main>;
}
