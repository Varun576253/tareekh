import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, type Status } from '../api';
import { Icon, type IconName } from '../components/Icon';
import { AdminCallbacks, AdminReminders, TestClock } from './AdminActivity';
import { AdminCallers } from './AdminCallers';
import { AdminRecords, StatusBadge } from './AdminRecords';
import type { AdminData, AdminMutation } from './adminTypes';

const sections = [
  ['overview', 'Overview', 'grid'], ['cases', 'Case records', 'document'], ['callers', 'Callers', 'people'],
  ['reminders', 'Reminders', 'calendar'], ['callbacks', 'Callbacks', 'phone'],
] as const satisfies [string, string, IconName][];

type Section = typeof sections[number][0];

export function Admin({ status }: { status: Status | null }) {
  const [token, setToken] = useState(() => sessionStorage.getItem('tareekh-admin') ?? '');
  const [data, setData] = useState<AdminData | null>(null);
  const [section, setSection] = useState<Section>('overview');
  const [notice, setNotice] = useState<{ type: 'error' | 'success'; message: string }>();
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);

  function logout() {
    setToken('');
    setData(null);
    setSection('overview');
    sessionStorage.removeItem('tareekh-admin');
  }

  function fail(error: unknown) {
    setNotice({ type: 'error', message: error instanceof Error ? error.message : 'The volunteer service could not be reached.' });
    if (error instanceof ApiError && error.status === 401) logout();
  }

  useEffect(() => {
    if (!token) return;
    let current = true;
    api<AdminData>('/admin', {}, token)
      .then((next) => { if (current) setData(next); })
      .catch((error: unknown) => { if (current) fail(error); });
    return () => { current = false; };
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
    locked.current = true;
    setNotice(undefined);
    setBusy(true);
    try {
      const result = await api<{ triggered?: number }>(`/admin${path}`, { method, body: body && JSON.stringify(body) }, token);
      try {
        setData(await api<AdminData>('/admin', {}, token));
        setNotice({ type: 'success', message: typeof success === 'function' ? success(result) : success });
      } catch {
        setNotice({ type: 'error', message: 'The change was saved, but the view could not refresh. Reload the page for the latest records.' });
      }
      return true;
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
      <span className="synthetic-tag mobile-synthetic"><Icon name="shield" size={15} />Synthetic demo data</span>
      <span className="heading-icon"><Icon name="lock" size={25} /></span>
      <h1>Volunteer desk</h1>
      <p>Sign in to review case sources, manage enrolments and respond to callback requests.</p>
      {alert}
      <form className="admin-form" onSubmit={(event) => void signIn(event)}>
        <label>Volunteer password<input required type="password" name="password" maxLength={256} autoComplete="current-password" data-testid="admin-password" /></label>
        <button type="submit" className="button primary-button" disabled={busy} data-testid="admin-login">{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
      <div className="login-hint">Demo password <code>tareekh-demo</code></div>
    </section>
  </main>;

  return <main className="site-shell admin-shell" id="main-content">
    <header className="admin-intro">
      <div><span className="synthetic-tag mobile-synthetic"><Icon name="shield" size={15} />Synthetic demo data</span><h1>Volunteer desk</h1><p>Review court records and manage consented follow-ups.</p></div>
      <button type="button" className="button light-button" disabled={busy} data-testid="admin-logout" onClick={() => { logout(); setNotice(undefined); }}>Sign out</button>
    </header>
    {alert}
    {data ? <div className="admin-layout">
      <nav className="admin-nav" aria-label="Volunteer sections">
        {sections.map(([id, label, icon]) => <button className={id === section ? 'current' : ''} type="button" key={id} aria-current={id === section ? 'page' : undefined}
          data-testid={`admin-nav-${id}`} onClick={() => { setSection(id); setNotice(undefined); }}><Icon name={icon} size={18} />{label}</button>)}
        <div className="admin-nav-status"><Icon name="signal" size={17} /><span>Telephony</span><StatusBadge status={data.telephony.status} /></div>
      </nav>
      <div className="admin-content" key={section}>
        {section === 'overview' && <div className="admin-stack">
          <section className="admin-overview" aria-label="Volunteer desk summary">
            {[
              { label: 'Synthetic cases', value: data.cases.length, icon: 'document' as const, id: 'cases' as const },
              { label: 'Pending reminders', value: data.reminders.filter((row) => row.status === 'scheduled').length, icon: 'calendar' as const, id: 'reminders' as const },
              { label: 'Open callbacks', value: data.callbacks.filter((row) => row.status === 'open').length, icon: 'phone' as const, id: 'callbacks' as const },
            ].map(({ label, value, icon, id }) => <button className="card metric-card" type="button" key={id} onClick={() => setSection(id)}>
              <span className="heading-icon"><Icon name={icon} size={20} /></span><strong>{value}</strong><span>{label}</span>
            </button>)}
          </section>
          <TestClock clock={data.clock} mutate={mutate} busy={busy} />
          {data.metrics && <section className="card admin-card" aria-labelledby="metrics-heading">
            <div className="admin-card-heading"><span className="heading-icon source-icon"><Icon name="waveform" /></span><div><h2 id="metrics-heading">Call activity & grounding</h2><p>Anonymised pilot metrics logged without storing PINs, audio, or utterance text.</p></div></div>
            <div className="metrics-row">
              <div><strong>{data.metrics.totalTurns}</strong><span>Call turns ({data.metrics.totalSessions ?? 0} calls)</span></div>
              <div><strong>{data.metrics.totalTurns ? `${Math.round((data.metrics.answeredTurns / data.metrics.totalTurns) * 100)}%` : '—'}</strong><span>Verified answer rate</span></div>
              <div><strong>{data.metrics.callbacksPer10Calls ?? 0}</strong><span>Callbacks / 10 calls</span></div>
              <div><strong>{data.metrics.repeatRate == null ? '—' : `${data.metrics.repeatRate}%`}</strong><span>Repeat or slower rate</span></div>
              <div><strong>{data.metrics.medianLatencyMs == null ? '—' : `${data.metrics.medianLatencyMs} ms`}</strong><span>Median server response</span></div>
              <div><strong>{data.metrics.reminderDeliveryRate == null ? '—' : `${data.metrics.reminderDeliveryRate}%`}</strong><span>Carrier connection rate</span></div>
            </div>
            {!!data.metrics.byIntent.length && <div className="intent-chips">
              {data.metrics.byIntent.map(({ intent, count }) => <span className="admin-badge" key={intent}>{intent.replaceAll('_', ' ')}: {count}</span>)}
            </div>}
          </section>}
          <section className="card admin-card" aria-labelledby="integrations-heading">
            <div className="admin-card-heading"><span className="heading-icon source-icon"><Icon name="signal" /></span><div><h2 id="integrations-heading">Integrations</h2><p>Reminder deliveries use {data.telephony.status === 'configured' ? 'live carrier dispatch' : 'simulated local queue'}.</p></div></div>
            <div className="integration-details">
              <span>Telephony <StatusBadge status={data.telephony.status} /></span>
              <span>Sarvam <StatusBadge status={status?.sarvam.status ?? 'loading'} /></span>
              {data.usingDefaultPassword && <span>Password <StatusBadge status="demo-default" /></span>}
            </div>
          </section>
        </div>}
        {section === 'cases' && <AdminRecords data={data} mutate={mutate} busy={busy} />}
        {section === 'callers' && <AdminCallers data={data} mutate={mutate} busy={busy} />}
        {section === 'reminders' && <AdminReminders data={data} mutate={mutate} busy={busy} />}
        {section === 'callbacks' && <AdminCallbacks data={data} mutate={mutate} busy={busy} />}
      </div>
    </div> : notice?.type === 'error' ? <button className="button light-button" type="button" onClick={() => window.location.reload()}>Retry loading desk</button> : <p role="status">Loading volunteer desk…</p>}
  </main>;
}
