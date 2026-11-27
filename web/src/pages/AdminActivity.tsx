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
  const [value, setValue] = useState(indiaLocal(clock));
  const current = indiaLocal(clock);

  function advance(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void mutate('/clock', 'POST', { clock: value }, ({ triggered }) => triggered
      ? `Demo clock advanced. ${triggered} simulated ${triggered === 1 ? 'reminder is' : 'reminders are'} ready in the call simulator.`
      : 'Demo clock advanced. No eligible reminders were due.');
  }

  return <section className="card admin-card clock-card" aria-labelledby="test-clock-heading">
    <div className="admin-card-heading"><span className="heading-icon"><Icon name="clock" /></span><div><h2 id="test-clock-heading">Test clock</h2><p>Advance simulated time to trigger eligible reminder calls.</p></div></div>
    <div className="clock-current"><Icon name="clock" size={18} /><span>Current demo time</span><strong data-testid="clock-current">{formatDate(clock, 'en', true)} IST</strong></div>
    <form className="admin-form clock-form" onSubmit={advance}>
      <label>Advance to (IST)<input type="datetime-local" required min={current} value={value} data-testid="clock-input" onChange={(event) => setValue(event.target.value)} /></label>
      <div className="inline-actions">
        <button className="button primary-button" disabled={busy || !value || value < current} data-testid="advance-clock" type="submit">Advance clock</button>
        <button className="button light-button" disabled={busy || reminderPreset < current} type="button" data-testid="clock-demo-preset" onClick={() => setValue(reminderPreset)}>Use 3 Dec, 6:00 PM</button>
      </div>
    </form>
  </section>;
}

export function AdminReminders({ data, mutate, busy }: { data: AdminData; mutate: AdminMutation; busy: boolean }) {
  const [caseId, setCaseId] = useState('');
  const [status, setStatus] = useState('');
  const rows = data.reminders.filter((item) => (!caseId || item.caseId === Number(caseId)) && (!status || item.status === status));

  return <div className="admin-stack">
    <TestClock clock={data.clock} mutate={mutate} busy={busy} />
    <section className="card admin-card" aria-labelledby="reminders-heading">
      <div className="admin-card-heading"><span className="heading-icon source-icon"><Icon name="calendar" /></span><div><h2 id="reminders-heading">Hearing reminders</h2><p>Review scheduled, cancelled and simulated deliveries.</p></div></div>
      <div className="inline-actions reminder-filters">
        <label>Case<select data-testid="reminder-case-filter" value={caseId} onChange={(event) => setCaseId(event.target.value)}>
          <option value="">All cases</option>{data.cases.map(({ id, caseNo }) => <option value={id} key={id}>{caseNo}</option>)}
        </select></label>
        <label>Status<select data-testid="reminder-status-filter" value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">All statuses</option><option value="scheduled">Scheduled</option><option value="sent">Sent (simulated)</option><option value="cancelled">Cancelled</option>
        </select></label>
      </div>
      {rows.length ? <div className="table-scroll"><table className="admin-table" data-testid="reminders-table">
        <thead><tr><th>Case</th><th>Caller</th><th>Type</th><th>Hearing date</th><th>Reminder time (IST)</th><th>Status</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={row.id} data-testid={`reminder-${row.id}`}>
          <th scope="row">{row.caseNo}</th><td>{row.callerName}</td>
          <td>{(row.kind ?? 'day_before').replaceAll('_', ' ')}</td>
          <td>{formatDate(row.hearingDate)}</td>
          <td>{formatDate(row.scheduledFor, 'en', true)}</td>
          <td><StatusBadge status={row.status} />{row.deliveryNote ? <small className="delivery-note"> · {row.deliveryNote}</small> : null}</td>
        </tr>)}</tbody>
      </table></div> : <p className="admin-empty">No reminders match the selected filters.</p>}
    </section>
  </div>;
}

export function AdminCallbacks({ data, mutate, busy }: { data: AdminData; mutate: AdminMutation; busy: boolean }) {
  return <section className="card admin-card" aria-labelledby="callbacks-heading">
    <div className="admin-card-heading"><span className="heading-icon"><Icon name="phone" /></span><div><h2 id="callbacks-heading">Volunteer callback queue</h2><p>Follow up when a caller asks for help or needs to verify a record.</p></div></div>
    {data.callbacks.length ? <div className="table-scroll"><table className="admin-table" data-testid="callbacks-table">
      <thead><tr><th>Caller</th><th>Case</th><th>Reason</th><th>Requested (IST)</th><th>Status</th><th>Action</th></tr></thead>
      <tbody>{data.callbacks.map((row) => <tr key={row.id}>
        <th scope="row">{row.callerName || 'Unidentified caller'}</th><td>{row.caseNo || '—'}</td><td>{row.reason.replaceAll('_', ' ')}</td>
        <td>{formatDate(row.createdAt, 'en', true)}</td><td><StatusBadge status={row.status} /></td>
        <td><div className="inline-actions">
          {row.status === 'open' && <button className="button secondary-button" type="button" disabled={busy} data-testid={`callback-call-${row.id}`}
            onClick={() => void mutate(`/callbacks/${row.id}/call`, 'POST', {}, 'Callback dispatch requested (simulated when telephony unconfigured).')}>Call now</button>}
          <button className="button light-button" type="button" disabled={busy} data-testid={`callback-action-${row.id}`}
            onClick={() => void mutate(`/callbacks/${row.id}`, 'PATCH', { status: row.status === 'open' ? 'resolved' : 'open' }, row.status === 'open' ? 'Callback marked resolved.' : 'Callback reopened.')}>{row.status === 'open' ? 'Resolve' : 'Reopen'}</button>
        </div></td>
      </tr>)}</tbody>
    </table></div> : <p className="admin-empty">No callbacks yet. Requests made in the simulator will appear here.</p>}
  </section>;
}
