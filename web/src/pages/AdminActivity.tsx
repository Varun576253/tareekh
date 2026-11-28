import { useAdminText } from '../i18n';
import { useState, type FormEvent } from 'react';
import { formatDate } from '../api';
import { Icon } from '../components/Icon';
import { StatusBadge } from './AdminRecords';
import type { AdminData, AdminMutation } from './adminTypes';

const reminderPreset = '2026-12-03T18:00';

function indiaLocal(iso: string) {
  return new Date(new Date(iso).valueOf() + 330 * 60000).toISOString().slice(0, 16);
}

export function TestClock({ clock, mutate, busy }: { clock: string; mutate: AdminMutation; busy: boolean }) {
  const t = useAdminText();
  const [value, setValue] = useState(indiaLocal(clock));
  const current = indiaLocal(clock);

  function advance(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void mutate('/clock', 'POST', { clock: value }, ({ triggered }) => triggered
      ? `Demo clock advanced. ${triggered} simulated ${triggered === 1 ? 'reminder is' : 'reminders are'} ready in the call simulator.`
      : t("Demo clock advanced. No eligible reminders were due."));
  }

  return <section className="card admin-card clock-card" aria-labelledby="test-clock-heading">
    <div className="admin-card-heading"><span className="heading-icon"><Icon name="clock" /></span><div><h2 id="test-clock-heading">{t("Test clock")}</h2><p>{t("Advance simulated time to trigger eligible reminder calls.")}</p></div></div>
    <div className="clock-current"><Icon name="clock" size={18} /><span>{t("Current demo time")}</span><strong data-testid="clock-current">{formatDate(clock, 'en', true)} IST</strong></div>
    <form className="admin-form clock-form" onSubmit={advance}>
      <label>{t("Advance to (IST)")}<input type="datetime-local" required min={current} value={value} data-testid="clock-input" onChange={(event) => setValue(event.target.value)} /></label>
      <div className="inline-actions">
        <button className="button primary-button" disabled={busy || !value || value < current} data-testid="advance-clock" type="submit">{t("Advance clock")}</button>
        <button className="button light-button" disabled={busy || reminderPreset < current} type="button" data-testid="clock-demo-preset" onClick={() => setValue(reminderPreset)}>{t("Use 3 Dec, 6:00 PM")}</button>
      </div>
    </form>
  </section>;
}

export function AdminReminders({ data, mutate, busy }: { data: AdminData; mutate: AdminMutation; busy: boolean }) {
  const t = useAdminText();
  const [caseId, setCaseId] = useState('');
  const [status, setStatus] = useState('');
  const rows = data.reminders.filter((item) => (!caseId || item.caseId === Number(caseId)) && (!status || item.status === status));

  return <div className="admin-stack">
    {!data.realClock && <TestClock clock={data.clock} mutate={mutate} busy={busy} />}
    <section className="card admin-card" aria-labelledby="reminders-heading">
      <div className="admin-card-heading"><span className="heading-icon source-icon"><Icon name="calendar" /></span><div><h2 id="reminders-heading">{t("Hearing reminders")}</h2><p>{t("Review scheduled, cancelled and simulated deliveries.")}</p></div></div>
      <div className="inline-actions reminder-filters">
        <label>{t("Case")}<select data-testid="reminder-case-filter" value={caseId} onChange={(event) => setCaseId(event.target.value)}>
          <option value="">{t("All cases")}</option>{data.cases.map(({ id, caseNo }) => <option value={id} key={id}>{caseNo}</option>)}
        </select></label>
        <label>{t("Status")}<select data-testid="reminder-status-filter" value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">{t("All statuses")}</option><option value="scheduled">{t("Scheduled")}</option><option value="sent">{t("Sent (simulated)")}</option><option value="cancelled">{t("Cancelled")}</option>
        </select></label>
      </div>
      {rows.length ? <div className="table-scroll"><table className="admin-table" data-testid="reminders-table">
        <thead><tr><th>{t("Case")}</th><th>{t("Caller")}</th><th>{t("Type")}</th><th>{t("Hearing date")}</th><th>{t("Reminder time (IST)")}</th><th>{t("Status")}</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={row.id} data-testid={`reminder-${row.id}`}>
          <th scope="row">{row.caseNo}</th><td>{row.callerName}</td>
          <td>{t((row.kind ?? 'day_before').replaceAll('_', ' '))}</td>
          <td>{formatDate(row.hearingDate)}</td>
          <td>{formatDate(row.scheduledFor, 'en', true)}</td>
          <td><StatusBadge status={row.status} />{row.deliveryNote ? <small className="delivery-note"> · {t(row.deliveryNote)}</small> : null}
            {row.confirmedAt ? <small className="delivery-note" data-testid={`reminder-confirmed-${row.id}`}> · ✓ {t("Confirmed by caller")} · {formatDate(row.confirmedAt, 'en', true)}</small> : null}
            {!!row.attemptHistory?.length && <ul>
              {row.attemptHistory.map(({ attempt, startedAt, result }) =>
                <li key={attempt}><small>{t("Attempt")} {attempt} · {formatDate(startedAt, 'en', true)} · {t(result === 'pending' ? "Awaiting carrier result" : result)}</small></li>)}
            </ul>}
          </td>
        </tr>)}</tbody>
      </table></div> : <p className="admin-empty">{t("No reminders match the selected filters.")}</p>}
    </section>
  </div>;
}

export function AdminCallbacks({ data, mutate, busy }: { data: AdminData; mutate: AdminMutation; busy: boolean }) {
  const t = useAdminText();
  return <section className="card admin-card" aria-labelledby="callbacks-heading">
    <div className="admin-card-heading"><span className="heading-icon"><Icon name="phone" /></span><div><h2 id="callbacks-heading">{t("Volunteer callback queue")}</h2><p>{t("Follow up when a caller asks for help or needs to verify a record.")}</p></div></div>
    {data.callbacks.length ? <div className="table-scroll"><table className="admin-table" data-testid="callbacks-table">
      <thead><tr><th>{t("Caller")}</th><th>{t("Case")}</th><th>{t("Reason")}</th><th>{t("Last requested (IST)")}</th><th>{t("Status")}</th><th>{t("Action")}</th></tr></thead>
      <tbody>{data.callbacks.map((row) => <tr key={row.id}>
        <th scope="row">{row.callerName || t("Unidentified caller")}</th><td>{row.caseNo || '—'}</td><td>{row.reason.replaceAll('_', ' ')}</td>
        <td><time dateTime={row.lastRequestedAt} title={row.lastRequestedAt}>{formatDate(row.lastRequestedAt, 'en', 'seconds')}</time></td><td><StatusBadge status={row.status} /></td>
        <td><div className="inline-actions">
          {row.status === 'open' && <button className="button secondary-button" type="button" disabled={busy} data-testid={`callback-call-${row.id}`}
            onClick={() => void mutate(`/callbacks/${row.id}/call`, 'POST', {}, t("Carrier accepted the callback. The volunteer phone will ring first."))}>{t("Call now")}</button>}
          <button className="button light-button" type="button" disabled={busy} data-testid={`callback-action-${row.id}`}
            onClick={() => void mutate(`/callbacks/${row.id}`, 'PATCH', { status: row.status === 'open' ? 'resolved' : 'open' }, row.status === 'open' ? t("Callback marked resolved.") : t("Callback reopened."))}>{row.status === 'open' ? t("Resolve") : t("Reopen")}</button>
        </div></td>
      </tr>)}</tbody>
    </table></div> : <p className="admin-empty">{t("No callbacks yet. Requests made in the simulator will appear here.")}</p>}
  </section>;
}
