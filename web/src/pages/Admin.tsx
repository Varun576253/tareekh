import { useContext, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, formatDate, type Status } from '../api';
import { Icon, type IconName } from '../components/Icon';
import { LiveCallPanel, useLiveTurns } from '../components/LiveCallPanel';
import { AdminLanguage, useAdminText } from '../i18n';
import { AdminCallbacks, AdminReminders, TestClock } from './AdminActivity';
import { AdminCallers } from './AdminCallers';
import { AdminRecords, StatusBadge } from './AdminRecords';
import type { AdminData, AdminMutation, AdminMutationResult } from './adminTypes';

const sections = [
  ['overview', 'Overview', 'grid'], ['live', 'Live call', 'signal'], ['cases', 'Case records', 'document'],
  ['callers', 'Callers', 'people'], ['reminders', 'Reminders', 'calendar'], ['callbacks', 'Callbacks', 'phone'],
] as const satisfies [string, string, IconName][];

type Section = typeof sections[number][0];

interface QueueItem {
  id: string;
  urgency: number;
  badge: string;
  badgeClass: string;
  title: string;
  detail: string;
  actionLabel: string;
  onAction(): void;
}

export function Admin({ status }: { status: Status | null }) {
  const t = useAdminText();
  const adminLang = useContext(AdminLanguage);
  const liveEvents = useLiveTurns(status?.liveCalls === true);
  const [token, setToken] = useState(() => sessionStorage.getItem('tareekh-admin') ?? '');
  const [data, setData] = useState<AdminData | null>(null);
  const [section, setSection] = useState<Section>('overview');
  const [selectedCaseId, setSelectedCaseId] = useState<number>();
  const [notice, setNotice] = useState<{ type: 'error' | 'success'; message: string }>();
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const mutationVersion = useRef(0);

  function logout() {
    if (token) void api('/admin/logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` } }).catch(() => undefined);
    setToken('');
    setData(null);
    setSection('overview');
    setSelectedCaseId(undefined);
    sessionStorage.removeItem('tareekh-admin');
  }

  function fail(error: unknown) {
    setNotice({ type: 'error', message: error instanceof Error ? error.message : t('The volunteer service could not be reached.') });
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
        setNotice({ type: 'error', message: t('The change was saved, but the view could not refresh. Reload the page for the latest records.') });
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

  const alert = notice && (
    <div className={`notice ${notice.type}`} role={notice.type === 'error' ? 'alert' : 'status'} data-testid="admin-notice">
      <Icon name={notice.type === 'error' ? 'info' : 'check'} size={18} />{notice.message}
    </div>
  );

  if (!token) {
    return (
      <main className="site-shell admin-login" id="main-content">
        <section className="card admin-card login-card">
          <span className="synthetic-tag mobile-synthetic">{t('Synthetic demo data')}</span>
          <h1>{t('Volunteer desk')}</h1>
          <p>{t('Sign in to review case sources, manage enrolments and respond to callback requests.')}</p>
          {alert}
          <form className="admin-form" onSubmit={(event) => void signIn(event)}>
            <label>{t('Volunteer password')}<input required type="password" name="password" maxLength={256} autoComplete="current-password" data-testid="admin-password" /></label>
            <button type="submit" className="button primary-button" disabled={busy} data-testid="admin-login">{busy ? t('Signing in…') : t('Sign in')}</button>
          </form>
          {status?.usingDefaultPassword && <div className="login-hint">{t('Demo password')} <code>tareekh-demo</code></div>}
        </section>
      </main>
    );
  }

  const queueItems: QueueItem[] = [];
  if (data) {
    const nowMs = Date.parse(data.clock);
    const fortyEightHoursMs = 2 * 86_400_000;
    const sevenDaysMs = 7 * 86_400_000;
    const caseMap = new Map(data.cases.map((c) => [c.id, c]));

    // Urgent cases: hearing within 48h AND (unverified/conflicting/expired record or unconfirmed reminder)
    for (const c of data.cases) {
      const nextFact = data.facts.find((f) => f.caseId === c.id && f.kind === 'next_date' && !f.supersededAt && f.status === 'approved');
      const rem = data.reminders.find((r) => r.caseId === c.id && r.status !== 'cancelled');
      const dateStr = (nextFact?.value?.date as string | undefined) ?? rem?.hearingDate;
      if (!dateStr) continue;
      const hearingMs = Date.parse(`${dateStr}T10:00:00+05:30`);
      if (!Number.isFinite(hearingMs) || !Number.isFinite(nowMs) || hearingMs < nowMs || hearingMs - nowMs > fortyEightHoursMs) continue;
      const hasUnverified = data.orders.some((o) => o.caseId === c.id && !o.verified);
      const hasConflict = data.facts.some((f) => f.caseId === c.id && f.status === 'conflict' && !f.supersededAt);
      const unconfirmed = rem && !rem.confirmedAt;
      if (hasUnverified || hasConflict || unconfirmed) {
        queueItems.push({
          id: `urgent-${c.id}`,
          urgency: 0,
          badge: t('Urgent (<48h)'),
          badgeClass: 'conflict',
          title: c.caseNo,
          detail: `${formatDate(dateStr, adminLang)} · ${hasUnverified || hasConflict ? t('Needs verification') : t('Unconfirmed reminder')}`,
          actionLabel: t('Open case'),
          onAction: () => { setSelectedCaseId(c.id); setSection('cases'); },
        });
      }
    }

    for (const cb of data.callbacks.filter((row) => row.status === 'open')) {
      queueItems.push({
        id: `cb-${cb.id}`,
        urgency: 1,
        badge: t('open'),
        badgeClass: 'open',
        title: cb.callerName || t('Unidentified caller'),
        detail: `${cb.caseNo ? `${cb.caseNo} · ` : ''}${cb.reason.replaceAll('_', ' ')}`,
        actionLabel: t('Open callback'),
        onAction: () => setSection('callbacks'),
      });
    }

    for (const order of data.orders.filter((o) => !o.verified)) {
      const c = caseMap.get(order.caseId);
      queueItems.push({
        id: `ord-${order.id}`,
        urgency: 2,
        badge: t('Orders awaiting review'),
        badgeClass: 'pending',
        title: c?.caseNo ?? `Case #${order.caseId}`,
        detail: formatDate(order.orderDate, adminLang),
        actionLabel: t('Review order'),
        onAction: () => { setSelectedCaseId(order.caseId); setSection('cases'); },
      });
    }

    for (const order of data.orders) {
      if (!order.verified || !order.expiresAt) continue;
      const hasActiveFacts = data.facts.some((f) => f.sourceOrderId === order.id && !f.supersededAt && f.status === 'approved');
      if (!hasActiveFacts) continue;
      const expMs = Date.parse(order.expiresAt);
      if (Number.isFinite(expMs) && Number.isFinite(nowMs) && expMs - nowMs <= sevenDaysMs) {
        const c = caseMap.get(order.caseId);
        const expired = expMs <= nowMs;
        queueItems.push({
          id: `exp-${order.id}`,
          urgency: 3,
          badge: t(expired ? 'Expired review' : 'Facts expiring in 7 days'),
          badgeClass: expired ? 'conflict' : 'scheduled',
          title: c?.caseNo ?? `Case #${order.caseId}`,
          detail: formatDate(order.expiresAt, adminLang),
          actionLabel: t('Update date'),
          onAction: () => { setSelectedCaseId(order.caseId); setSection('cases'); },
        });
      }
    }

    for (const rem of data.reminders.filter((row) => row.status === 'scheduled')) {
      queueItems.push({
        id: `rem-${rem.id}`,
        urgency: 4,
        badge: t('scheduled'),
        badgeClass: 'scheduled',
        title: `${rem.caseNo} · ${rem.callerName}`,
        detail: `${formatDate(rem.scheduledFor, adminLang, true)} IST`,
        actionLabel: t('Check reminder'),
        onAction: () => setSection('reminders'),
      });
    }

    queueItems.sort((a, b) => a.urgency - b.urgency);
  }

  const sessionCount = data?.metrics?.totalSessions ?? 0;
  const sessionLabel = adminLang === 'hi'
    ? `${sessionCount} ${t('calls')}`
    : `${sessionCount} ${sessionCount === 1 ? 'call' : 'calls'}`;

  return (
    <main className="site-shell admin-shell" id="main-content">
      <header className="admin-intro">
        <div>
          <span className="synthetic-tag mobile-synthetic">{t('Synthetic demo data')}</span>
          <h1>{t('Volunteer desk')}</h1>
          <p>{t('Review court records and manage consented follow-ups.')}</p>
        </div>
        <button type="button" className="button light-button" disabled={busy} data-testid="admin-logout" onClick={() => { logout(); setNotice(undefined); }}>{t('Sign out')}</button>
      </header>
      {alert}
      {data ? (
        <div className="admin-layout">
          <nav className="admin-nav" aria-label={t('Volunteer sections')}>
            {sections.filter(([id]) => id !== 'live' || status?.liveCalls).map(([id, label, icon]) => (
              <button
                className={id === section ? 'current' : ''}
                type="button"
                key={id}
                aria-current={id === section ? 'page' : undefined}
                data-testid={`admin-nav-${id}`}
                onClick={() => { setSection(id); setNotice(undefined); }}
              >
                <Icon name={icon} size={18} />{t(label)}
              </button>
            ))}
            <div className="admin-nav-status">
              <span>{t('Telephony')}</span>
              <StatusBadge status={data.telephony.status} />
            </div>
          </nav>
          <div className="admin-content" key={section}>
            {section === 'overview' && (
              <div className="admin-stack">
                <section className="card admin-card" aria-labelledby="queue-heading" data-testid="today-queue">
                  <div className="admin-card-heading">
                    <div>
                      <h2 id="queue-heading">{t('Today’s queue')}</h2>
                      <p>{t('Volunteer desk summary')}</p>
                    </div>
                  </div>
                  {queueItems.length ? (
                    <ul className="queue-list">
                      {queueItems.map((item) => (
                        <li className="queue-row" key={item.id}>
                          <div className="queue-info">
                            <span className={`admin-badge ${item.badgeClass}`}>{item.badge}</span>
                            <strong>{item.title}</strong>
                            <span className="queue-detail">{item.detail}</span>
                          </div>
                          <button type="button" className="button light-button" onClick={item.onAction}>{item.actionLabel}</button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="admin-empty">{t('Nothing waiting in today’s queue.')}</p>
                  )}
                </section>

                {!data.realClock && (
                  <TestClock clock={data.clock} canReset={data.canReset} mutate={mutate} busy={busy} />
                )}

                {data.metrics && (
                  <section className="card admin-card" aria-labelledby="metrics-heading">
                    <div className="admin-card-heading">
                      <div>
                        <h2 id="metrics-heading">{t('Call activity & grounding')}</h2>
                        <p>{t('Anonymised pilot metrics logged without storing PINs, audio, or utterance text.')}</p>
                      </div>
                    </div>
                    <div className="metrics-row">
                      <div><strong>{data.metrics.totalTurns}</strong><span>{t('Call turns')} ({sessionLabel})</span></div>
                      <div><strong>{data.metrics.totalTurns ? `${Math.round((data.metrics.answeredTurns / data.metrics.totalTurns) * 100)}%` : '—'}</strong><span>{t('Verified answer rate')}</span></div>
                      <div><strong>{data.metrics.callbacksPer10Calls ?? 0}</strong><span>{t('Callbacks / 10 calls')}</span></div>
                      <div><strong>{data.metrics.repeatRate == null ? '—' : `${data.metrics.repeatRate}%`}</strong><span>{t('Repeat or slower rate')}</span></div>
                      <div><strong>{data.metrics.medianLatencyMs == null ? '—' : `${data.metrics.medianLatencyMs} ms`}</strong><span>{t('Median server response')}</span></div>
                      {(data.metrics.medianSttMs != null || data.metrics.medianTtsMs != null) && (
                        <div><strong>{[data.metrics.medianSttMs, data.metrics.medianLogicMs, data.metrics.medianTtsMs].map((v) => v == null ? '—' : `${v}`).join(' / ')} ms</strong><span>{t('Median STT / Logic / TTS')}</span></div>
                      )}
                      <div><strong>{data.metrics.reminderDeliveryRate == null ? '—' : `${data.metrics.reminderDeliveryRate}%`}</strong><span>{t('Carrier connection rate')}</span></div>
                    </div>
                    {!!data.metrics.byIntent.length && (
                      <div className="intent-chips">
                        {data.metrics.byIntent.map(({ intent, count }) => (
                          <span className="admin-badge" key={intent}>{intent.replaceAll('_', ' ')}: {count}</span>
                        ))}
                      </div>
                    )}
                  </section>
                )}

                <section className="card admin-card" aria-labelledby="integrations-heading">
                  <div className="admin-card-heading">
                    <div>
                      <h2 id="integrations-heading">{t('Integrations')}</h2>
                      <p>{data.telephony.status === 'configured' ? t('Reminder calls use the live carrier.') : t('Reminder calls run in the simulator.')}</p>
                    </div>
                  </div>
                  <div className="integration-details">
                    <span>{t('Telephony')} <StatusBadge status={data.telephony.status} /></span>
                    <span>Sarvam <StatusBadge status={status?.sarvam.status ?? 'loading'} /></span>
                    {data.audit && <span>{t('Audit ledger')} <StatusBadge status={data.audit.valid ? 'verified' : 'conflict'} /> <small>({data.audit.entries}{data.audit.latestHash ? ` · ${data.audit.latestHash.slice(0, 8)}` : ''})</small></span>}
                    {data.usingDefaultPassword && <span>{t('Password')} <StatusBadge status="demo-default" /></span>}
                  </div>
                </section>
              </div>
            )}
            {section === 'live' && (
              <section className="card admin-card" aria-labelledby="live-call-heading">
                <div className="admin-card-heading">
                  <div>
                    <h2 id="live-call-heading">{t('Follow live phone calls')}</h2>
                    <p>{t('Anonymised live turns streamed from the carrier webhook without phone numbers or PINs.')}</p>
                  </div>
                </div>
                <LiveCallPanel language={adminLang} events={liveEvents} channelFilter="all" />
              </section>
            )}
            {section === 'cases' && <AdminRecords data={data} mutate={mutate} busy={busy} initialCaseId={selectedCaseId} />}
            {section === 'callers' && <AdminCallers data={data} mutate={mutate} busy={busy} />}
            {section === 'reminders' && <AdminReminders data={data} mutate={mutate} busy={busy} />}
            {section === 'callbacks' && <AdminCallbacks data={data} mutate={mutate} busy={busy} />}
          </div>
        </div>
      ) : notice?.type === 'error' ? (
        <button className="button light-button" type="button" onClick={() => window.location.reload()}>{t('Retry loading desk')}</button>
      ) : (
        <p role="status">{t('Loading volunteer desk…')}</p>
      )}
    </main>
  );
}
