import { useAdminText } from '../i18n';
import { useState, type FormEvent } from 'react';
import { Icon } from '../components/Icon';
import { roleNames, type AdminCaller, type AdminData, type AdminMutation } from './adminTypes';

const consents = {
  consentSpoken: 'Read details aloud after PIN',
  consentReminders: 'Send hearing reminders',
  consentAlternative: 'Allow a volunteer callback to this number',
};

function ConsentFields({ caller }: { caller?: AdminCaller }) {
  const t = useAdminText();
  return <fieldset className="consent-fields">
    <legend>{t("Caller permission")}</legend>
    {(Object.keys(consents) as (keyof typeof consents)[]).map((name) => <label className="check-field" key={name}>
      <input type="checkbox" name={name} defaultChecked={caller?.[name] ?? false} />{t(consents[name])}
    </label>)}
  </fieldset>;
}

function consentValues(fields: FormData) {
  return { consentSpoken: fields.has('consentSpoken'), consentReminders: fields.has('consentReminders'), consentAlternative: fields.has('consentAlternative') };
}

export function AdminCallers({ data, mutate, busy }: { data: AdminData; mutate: AdminMutation; busy: boolean }) {
  const t = useAdminText();
  const [confirmDelete, setConfirmDelete] = useState<number>();
  const [filter, setFilter] = useState('');
  const callers = data.callers.filter(({ name, phoneMasked }) => `${name} ${phoneMasked}`.toLowerCase().includes(filter.trim().toLowerCase()));

  async function enrol(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const saved = await mutate('/enrol', 'POST', {
      name: fields.get('name'), phoneMasked: fields.get('phoneMasked'), pin: fields.get('pin'), phoneNumber: fields.get('phoneNumber') || undefined,
      caseId: Number(fields.get('caseId')), role: fields.get('role'), sharedPhone: fields.has('sharedPhone'),
      lawyerContact: fields.get('lawyerContact') || undefined, ...consentValues(fields),
    }, t("Caller enrolled and linked to the selected synthetic case."));
    if (saved) form.reset();
  }

  function updateConsent(event: FormEvent<HTMLFormElement>, caller: AdminCaller) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    void mutate(`/callers/${caller.id}/consent`, 'PATCH', {
      ...consentValues(fields), phoneNumber: fields.get('phoneNumber') || undefined, lawyerContact: String(fields.get('lawyerContact') ?? '').trim(),
    }, t("Consent saved. Reminder eligibility was checked again.")).then((saved) => {
      if (saved) (form.elements.namedItem('phoneNumber') as HTMLInputElement).value = '';
    });
  }

  return <div className="admin-two-columns callers-grid">
    <section className="card admin-card" aria-labelledby="enrol-heading">
      <div className="admin-card-heading"><span className="heading-icon"><Icon name="people" /></span><div><h2 id="enrol-heading">{t("Enrol a caller")}</h2><p>{t("Confirm the caller’s case and role with them before linking access.")}</p></div></div>
      <form className="admin-form" onSubmit={(event) => void enrol(event)} data-testid="enrol-form">
        <label>{t("Caller name")}<input required name="name" maxLength={100} placeholder={t("Synthetic caller name")} /></label>
        <label>{t("Masked phone label")}<input required name="phoneMasked" maxLength={25} placeholder="XXXXXX1212" /></label>
        <label>{t("Phone number (optional)")}<input type="tel" name="phoneNumber" maxLength={25} autoComplete="off" /></label>
        <div className="form-grid">
          <label>{t("Confirmed case")}<select required name="caseId" defaultValue=""><option value="">{t("Choose a case")}</option>{data.cases.map(({ id, caseNo }) => <option key={id} value={id}>{caseNo}</option>)}</select></label>
          <label>{t("Confirmed role")}<select required name="role" defaultValue=""><option value="">{t("Choose a role")}</option>{Object.entries(roleNames).map(([role, title]) => <option key={role} value={role}>{t(title)}</option>)}</select></label>
        </div>
        <label>{t("Private PIN")}<input required name="pin" type="password" inputMode="numeric" pattern="[0-9]{4}" minLength={4} maxLength={4} autoComplete="new-password" placeholder={t("Four digits")} /></label>
        <label>{t("Legal-aid / lawyer contact (optional)")}<input name="lawyerContact" maxLength={150} placeholder="e.g. NALSA 15100" /></label>
        <label className="check-field"><input type="checkbox" name="sharedPhone" />{t("Shared phone")}</label>
        <ConsentFields />
        <button className="button primary-button" type="submit" disabled={busy} data-testid="enrol-caller">{t("Enrol caller")}</button>
      </form>
    </section>
    <section className="card admin-card" aria-labelledby="callers-heading">
      <div className="admin-card-heading"><span className="heading-icon source-icon"><Icon name="lock" /></span><div><h2 id="callers-heading">{t("Manage caller access")}</h2><p>{t("Check case links and update consent.")}</p></div></div>
      <label className="search-field">{t("Find caller")}<input type="search" value={filter} onChange={(event) => setFilter(event.target.value)} placeholder={t("Name or masked phone label")} /></label>
      <div className="caller-list">
        {callers.map((caller) => <details className="caller-row" key={caller.id} data-testid={`caller-${caller.id}`}>
          <summary><span><strong>{caller.name}</strong><small>{caller.phoneMasked} · {caller.sharedPhone ? t("Shared phone") : t("Private phone")}</small></span><Icon name="chevron" size={17} /></summary>
          <ul className="caller-links">{caller.links.map(({ caseId, role }) => <li key={caseId}>{data.cases.find(({ id }) => id === caseId)?.caseNo ?? '—'} · {t(roleNames[role])}</li>)}</ul>
          <form className="admin-form" key={`${caller.consentSpoken}-${caller.consentReminders}-${caller.consentAlternative}-${caller.lawyerContact ?? ''}`} onSubmit={(event) => updateConsent(event, caller)}>
            <label>{t("Legal-aid / lawyer contact (optional)")}<input name="lawyerContact" maxLength={150} defaultValue={caller.lawyerContact ?? ''} placeholder={t("Reviewed legal-aid or lawyer contact")} /></label>
            <label>{t("Update phone number (optional)")}<input type="tel" name="phoneNumber" maxLength={25} autoComplete="off" /></label>
            <ConsentFields caller={caller} />
            <button className="button secondary-button" type="submit" disabled={busy}>{t("Save consent")}</button>
          </form>
          {confirmDelete === caller.id ? <div className="delete-confirm" role="group" aria-label={t("Confirm caller deletion")}>
            <p>{t("Delete")} {caller.name}{t("’s synthetic enrolment, links, reminders and callbacks?")}</p>
            <button className="button danger-button" disabled={busy} type="button" onClick={() => void mutate(`/callers/${caller.id}`, 'DELETE', undefined, t("Caller enrolment deleted.")).then((done) => { if (done) setConfirmDelete(undefined); })}>{t("Delete caller")}</button>
            <button className="button light-button" type="button" onClick={() => setConfirmDelete(undefined)}>{t("Keep caller")}</button>
          </div> : <button className="text-button delete-button" type="button" onClick={() => setConfirmDelete(caller.id)}>{t("Delete enrolment")}</button>}
        </details>)}
        {!callers.length && <p className="admin-empty">{t("No callers match this search.")}</p>}
      </div>
    </section>
  </div>;
}
