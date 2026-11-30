import { useContext, useState, type FormEvent } from 'react';
import { formatDate } from '../api';
import { AdminLanguage, useAdminText } from '../i18n';
import { StatusBadge } from './AdminRecords';
import type { AdminData, AdminMutation } from './adminTypes';

const reminderPreset = '2026-12-03T18:00';

function indiaLocal(iso: string) {
  return new Date(new Date(iso).valueOf() + 330 * 60000).toISOString().slice(0, 16);
}

export function TestClock({ clock, canReset, mutate, busy }: {
  clock: string; canReset?: boolean; mutate: AdminMutation; busy: boolean;
}) {
  const t = useAdminText();
  const lang = useContext(AdminLanguage);
  const [value, setValue] = useState(indiaLocal(clock));
  const [confirmReset, setConfirmReset] = useState(false);
  const current = indiaLocal(clock);

  function advance(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void mutate('/clock', 'POST', { clock: value }, ({ triggered }) => triggered
      ? `Demo clock advanced. ${triggered} simulated ${triggered === 1 ? 'reminder is' : 'reminders are'} ready in the call simulator.`
      : t('Demo clock advanced. No eligible reminders were due.'));
  }

  return (
    <section className="card admin-card clock-card" aria-labelledby="test-clock-heading">
      <div className="admin-card-heading">
        <div>
          <h2 id="test-clock-heading">{t('Test clock')}</h2>
          <p>{t('Advance simulated time to trigger eligible reminder calls.')}</p>
        </div>
      </div>
      <div className="clock-current">
        <span>{t('Current demo time')}</span>
        <strong data-testid="clock-current">{formatDate(clock, lang, true)} IST</strong>
      </div>
      <form className="admin-form clock-form" onSubmit={advance}>
        <label>
          {t('Advance to (IST)')}
          <input type="datetime-local" lang="en-IN" required min={current} value={value} data-testid="clock-input" onChange={(event) => setValue(event.target.value)} />
        </label>
        <div className="inline-actions">
          <button className="button primary-button" disabled={busy || !value || value < current} data-testid="advance-clock" type="submit">{t('Advance clock')}</button>
          <button className="button light-button" disabled={busy || reminderPreset < current} type="button" data-testid="clock-demo-preset" onClick={() => setValue(reminderPreset)}>{t('Use 3 Dec, 6:00 PM')}</button>
          {canReset && !confirmReset && (
            <button className="button light-button" type="button" onClick={() => setConfirmReset(true)}>{t('Reset demo')}</button>
          )}
        </div>
      </form>
      {canReset && confirmReset && (
        <div className="inline-actions reset-confirm-row">
          <span>{t('Restore sample records and clear desk changes?')}</span>
          <button
            className="button danger-button"
            type="button"
            disabled={busy}
            onClick={() => void mutate('/reset', 'POST', {}, t('Sample records restored.')).then((saved) => { if (saved) setConfirmReset(false); })}
          >
            {t('Restore sample records')}
          </button>
          <button className="button light-button" type="button" onClick={() => setConfirmReset(false)}>{t('Cancel')}</button>
        </div>
      )}
    </section>
  );
}

export function AdminReminders({ data, mutate, busy }: { data: AdminData; mutate: AdminMutation; busy: boolean }) {
  const t = useAdminText();
  const lang = useContext(AdminLanguage);
  const [caseId, setCaseId] = useState('');
  const [status, setStatus] = useState('');
  const rows = data.reminders.filter((item) => (!caseId || item.caseId === Number(caseId)) && (!status || item.status === status));

  return (
    <div className="admin-stack">
      {!data.realClock && <TestClock clock={data.clock} canReset={data.canReset} mutate={mutate} busy={busy} />}
      <section className="card admin-card" aria-labelledby="reminders-heading">
        <div className="admin-card-heading">
          <div>
            <h2 id="reminders-heading">{t('Hearing reminders')}</h2>
            <p>{t('Review scheduled, cancelled and simulated deliveries.')}</p>
          </div>
        </div>
        <div className="inline-actions reminder-filters">
          <label>
            {t('Case')}
            <select data-testid="reminder-case-filter" value={caseId} onChange={(event) => setCaseId(event.target.value)}>
              <option value="">{t('All cases')}</option>
              {data.cases.map(({ id, caseNo }) => <option value={id} key={id}>{caseNo}</option>)}
            </select>
          </label>
          <label>
            {t('Status')}
            <select data-testid="reminder-status-filter" value={status} onChange={(event) => setStatus(event.target.value)}>
              <option value="">{t('All statuses')}</option>
              <option value="scheduled">{t('Scheduled')}</option>
              <option value="sent">{t('Sent (simulated)')}</option>
              <option value="cancelled">{t('Cancelled')}</option>
            </select>
          </label>
        </div>
        {rows.length ? (
          <div className="table-scroll">
            <table className="admin-table" data-testid="reminders-table">
              <thead>
                <tr>
                  <th>{t('Case')}</th>
                  <th>{t('Caller')}</th>
                  <th>{t('Type')}</th>
                  <th>{t('Hearing date')}</th>
                  <th>{t('Reminder time (IST)')}</th>
                  <th>{t('Status')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} data-testid={`reminder-${row.id}`}>
                    <th scope="row">{row.caseNo}</th>
                    <td>{row.callerName}</td>
                    <td>{t((row.kind ?? 'day_before').replaceAll('_', ' '))}</td>
                    <td>{formatDate(row.hearingDate, lang)}</td>
                    <td>{formatDate(row.scheduledFor, lang, true)}</td>
                    <td>
                      <StatusBadge status={row.status} />
                      {row.deliveryNote ? <small className="delivery-note"> · {t(row.deliveryNote)}</small> : null}
                      {row.confirmedAt ? <small className="delivery-note" data-testid={`reminder-confirmed-${row.id}`}> · ✓ {t('Confirmed by caller')} · {formatDate(row.confirmedAt, lang, true)}</small> : null}
                      {!!row.attemptHistory?.length && (
                        <ul>
                          {row.attemptHistory.map(({ attempt, startedAt, result }) => (
                            <li key={attempt}>
                              <small>{t('Attempt')} {attempt} · {formatDate(startedAt, lang, true)} · {t(result === 'pending' ? 'Awaiting carrier result' : result)}</small>
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="admin-empty">{t('No reminders match the selected filters.')}</p>}
      </section>
    </div>
  );
}

function formatWaitSla(requestedAt: string, clock: string): { label: string; overdue: boolean } | null {
  const start = Date.parse(requestedAt);
  const now = Date.parse(clock);
  if (!Number.isFinite(start) || !Number.isFinite(now) || now < start) return null;
  const mins = Math.floor((now - start) / 60_000);
  if (mins < 60) return { label: `${mins}m`, overdue: false };
  const hours = Math.floor(mins / 60);
  if (hours < 24) return { label: `${hours}h ${mins % 60}m`, overdue: hours >= 2 };
  const days = Math.floor(hours / 24);
  return { label: `${days}d ${hours % 24}h`, overdue: true };
}

export function AdminCallbacks({ data, mutate, busy }: { data: AdminData; mutate: AdminMutation; busy: boolean }) {
  const t = useAdminText();
  const lang = useContext(AdminLanguage);

  function exportCallbacksCsv() {
    const openRows = data.callbacks.filter((row) => row.status === 'open');
    const rows = openRows.length ? openRows : data.callbacks;
    const csvCell = (val: string) => `"${val.replace(/"/g, '""')}"`;
    const header = ['Caller', 'Case', 'Reason', 'Status', 'Last Requested (IST)', 'Context'];
    const lines = [
      header.map(csvCell).join(','),
      ...rows.map((row) => [
        row.callerName || 'Unidentified caller',
        row.caseNo || '-',
        row.reason,
        row.status,
        row.lastRequestedAt,
        (row.context ?? []).map((turn) => `${turn.role}: ${turn.text}`).join(' | '),
      ].map(csvCell).join(',')),
    ];
    const blob = new Blob([`\uFEFF${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'tareekh-callbacks.csv';
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section className="card admin-card" aria-labelledby="callbacks-heading">
      <div className="admin-card-heading">
        <div>
          <h2 id="callbacks-heading">{t('Volunteer callback queue')}</h2>
          <p>{t('Follow up when a caller asks for help or needs to verify a record.')}</p>
        </div>
        {data.callbacks.length > 0 && (
          <button type="button" className="button light-button" data-testid="export-callbacks-csv" onClick={exportCallbacksCsv}>
            {t('Export open CSV')}
          </button>
        )}
      </div>
      {data.callbacks.length ? (
        <div className="table-scroll">
          <table className="admin-table" data-testid="callbacks-table">
            <thead>
              <tr>
                <th>{t('Caller')}</th>
                <th>{t('Case')}</th>
                <th>{t('Reason')}</th>
                <th>{t('Last requested (IST)')}</th>
                <th>{t('Status')}</th>
                <th>{t('Action')}</th>
              </tr>
            </thead>
            <tbody>
              {data.callbacks.map((row) => (
                <tr key={row.id}>
                  <th scope="row">{row.callerName || t('Unidentified caller')}</th>
                  <td>{row.caseNo || '—'}</td>
                  <td>
                    <span>{row.reason.replaceAll('_', ' ')}</span>
                    {!!row.context?.length && (
                      <details className="callback-context" data-testid={`callback-context-${row.id}`}>
                        <summary>{t('Conversation context')} ({row.context.length})</summary>
                        <ul className="callback-turns">
                          {row.context.map((turn, idx) => (
                            <li key={idx}>
                              <strong>{t(turn.role === 'caller' ? 'Caller' : 'Tareekh')}:</strong> {turn.text}
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </td>
                  <td>
                    <time dateTime={row.lastRequestedAt} title={row.lastRequestedAt}>{formatDate(row.lastRequestedAt, lang, 'seconds')}</time>
                    {row.status === 'open' && (() => {
                      const sla = formatWaitSla(row.lastRequestedAt, data.clock);
                      return sla ? <span className={`sla-pill${sla.overdue ? ' is-overdue' : ''}`}>{t('Waiting')} {sla.label}</span> : null;
                    })()}
                  </td>
                  <td><StatusBadge status={row.status} /></td>
                  <td>
                    <div className="inline-actions">
                      {row.status === 'open' && (
                        <button
                          className="button secondary-button"
                          type="button"
                          disabled={busy}
                          data-testid={`callback-call-${row.id}`}
                          onClick={() => void mutate(`/callbacks/${row.id}/call`, 'POST', {}, t('Carrier accepted the callback. The volunteer phone will ring first.'))}
                        >
                          {t('Call now')}
                        </button>
                      )}
                      <button
                        className="button light-button"
                        type="button"
                        disabled={busy}
                        data-testid={`callback-action-${row.id}`}
                        onClick={() => void mutate(`/callbacks/${row.id}`, 'PATCH', { status: row.status === 'open' ? 'resolved' : 'open' }, row.status === 'open' ? t('Callback marked resolved.') : t('Callback reopened.'))}
                      >
                        {row.status === 'open' ? t('Resolve') : t('Reopen')}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="admin-empty">{t('No callbacks yet. Requests made in the simulator will appear here.')}</p>}
    </section>
  );
}
