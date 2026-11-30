import { useContext, useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { api, formatDate } from '../api';
import { Icon } from '../components/Icon';
import { AdminLanguage, useAdminText, type Language } from '../i18n';
import { listenBrowser, voiceSupported, type Listening } from '../voice/stt';
import { factNames, futureDate, reviewExpiry, roleNames, type AdminCase, type AdminData, type AdminMutation, type Fact, type FactKind, type Order } from './adminTypes';

interface OrderSuggestion {
  date?: { value: string; quote: string };
  document?: { role: 'plaintiff' | 'defendant'; action: 'file' | 'bring'; name: string; gloss: string; certified: boolean; quote: string };
  attendance?: { role: 'plaintiff' | 'defendant'; quote: string };
  direction?: { text: string; gloss: string; quote: string };
}

export function StatusBadge({ status }: { status: string }) {
  const t = useAdminText();
  return <span className={`admin-badge ${status.replaceAll(' ', '-')}`}>{t(status)}</span>;
}

function DateInputField({
  label,
  name,
  required,
  defaultValue = '',
  testId,
}: {
  label: string;
  name: string;
  required?: boolean;
  defaultValue?: string;
  testId?: string;
}) {
  const lang = useContext(AdminLanguage);
  const [val, setVal] = useState(defaultValue);
  useEffect(() => { setVal(defaultValue); }, [defaultValue]);
  return (
    <label>
      {label}
      <div className="date-field-wrap">
        <input
          required={required}
          name={name}
          type="date"
          lang="en-IN"
          value={val}
          data-testid={testId}
          onChange={(event) => setVal(event.target.value)}
        />
        {val && <span className="date-field-preview">{formatDate(val, lang)}</span>}
      </div>
    </label>
  );
}

function factPreview(fact: Fact, t: (text: string) => string, lang: Language = 'en') {
  if (fact.value.none) return t('The reviewed order contains no explicit direction.');
  if (fact.kind === 'next_date') return formatDate(String(fact.value.date), lang);
  if (fact.kind === 'attendance') return t('Personal attendance explicitly required.');
  if (fact.kind === 'document') return `${fact.value.certified ? t('Certified copy · ') : ''}${String(fact.value.gloss || fact.value.name || '')} · ${fact.value.action}`;
  return String(fact.value.gloss || fact.value.text || '');
}

function FactEditor({ order, mutate, busy }: { order: Order; mutate: AdminMutation; busy: boolean }) {
  const t = useAdminText();
  const [kind, setKind] = useState<FactKind>('next_date');
  const [none, setNone] = useState(false);
  const [hint, setHint] = useState('');
  const [dateVal, setDateVal] = useState('');
  const formRef = useRef<HTMLFormElement>(null);
  const lang = useContext(AdminLanguage);
  const supportsNone = kind === 'document' || kind === 'attendance';
  const requireRole = supportsNone && !none;

  async function suggestDraft() {
    const form = formRef.current;
    if (!form) return;
    const setField = (name: string, value: string) => {
      const el = form.elements.namedItem(name) as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null;
      if (el) el.value = value;
    };
    setHint('');
    let serverDraft: OrderSuggestion | undefined;
    try {
      const token = sessionStorage.getItem('tareekh-admin') ?? '';
      if (token) serverDraft = await api<OrderSuggestion>(`/admin/orders/${order.id}/suggest`, { method: 'POST' }, token);
    } catch {
      setHint(t('Order suggestions are unavailable. Enter the fact manually.'));
      return;
    }

    if (kind === 'next_date') {
      const found = serverDraft?.date;
      if (!found) { setHint(t('No date pattern found in this order text.')); return; }
      setDateVal(found.value);
      setField('supportingText', found.quote);
      setHint(t('Draft filled from order text. Verify before adding.'));
      return;
    }
    if (kind === 'document') {
      const doc = serverDraft?.document;
      if (doc) {
        setNone(false);
        queueMicrotask(() => {
          setField('role', doc.role);
          setField('action', doc.action);
          setField('name', doc.name);
          setField('gloss', doc.gloss);
          const certBox = form.elements.namedItem('certified') as HTMLInputElement | null;
          if (certBox) certBox.checked = doc.certified;
          setField('supportingText', doc.quote);
        });
        setHint(t('Draft filled from order text. Verify before adding.'));
        return;
      }
      setHint(t('Review the order for document directions.'));
      return;
    }
    if (kind === 'attendance') {
      const attend = serverDraft?.attendance;
      if (attend) {
        setNone(false);
        queueMicrotask(() => {
          setField('role', attend.role);
          setField('supportingText', attend.quote);
        });
        setHint(t('Personal appearance draft filled. Verify before adding.'));
        return;
      }
      setHint(t('Review the order for personal appearance directions.'));
      return;
    }
    if (serverDraft?.direction) {
      if (serverDraft.direction.text) setField('text', serverDraft.direction.text);
      if (serverDraft.direction.gloss) setField('gloss', serverDraft.direction.gloss);
      setField('supportingText', serverDraft.direction.quote);
      setHint(serverDraft.direction.text ? t('Draft summary filled. Verify against the order.') : t('Quoted first sentence. Enter Hindi and Roman gloss.'));
      return;
    }
    const firstSentence = order.rawText.split(/(?<=[.।])\s+/)[0]?.trim();
    if (firstSentence) setField('supportingText', firstSentence);
    setHint(t('Quoted first sentence. Enter Hindi and Roman gloss.'));
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const value = kind === 'next_date' ? { date: fields.get('date') } : kind === 'direction' ? { text: fields.get('text'), gloss: fields.get('gloss') } :
      none ? { none: true } : kind === 'attendance' ? { personal: true } : {
        name: fields.get('name'), gloss: fields.get('gloss'), certified: fields.has('certified'), action: fields.get('action'),
      };
    if (await mutate(`/orders/${order.id}/facts`, 'POST', {
      kind, role: none ? null : fields.get('role') || null, value, supportingText: fields.get('supportingText') || undefined,
    }, 'Fact added for review. Approve the order to release it.')) {
      form.reset();
      setDateVal('');
      setNone(false);
    }
  }

  return (
    <form ref={formRef} className="admin-form fact-form" onSubmit={(event) => void submit(event)} data-testid="fact-form">
      <div className="suggest-row">
        <h4>{t('Extract a fact')}</h4>
        <button className="button light-button" type="button" disabled={busy} onClick={suggestDraft}>{t('Suggest from order')}</button>
      </div>
      {hint && <p className="field-help">{hint}</p>}
      <div className="form-grid">
        <label>
          {t('Fact type')}
          <select value={kind} data-testid="fact-kind" onChange={(event) => { setKind(event.target.value as FactKind); setNone(false); setHint(''); }}>
            {Object.entries(factNames).map(([value, text]) => <option value={value} key={value}>{text}</option>)}
          </select>
        </label>
        {kind !== 'next_date' && !none && (
          <label>
            {t('Applies to')}
            <select name="role" required={requireRole} defaultValue="" data-testid="fact-role">
              <option value="">{requireRole ? 'Choose a party' : 'Neither party named / general'}</option>
              <option value="plaintiff">{t('Plaintiff')}</option>
              <option value="defendant">{t('Defendant')}</option>
            </select>
          </label>
        )}
        {kind === 'next_date' && (
          <label>
            {t('Hearing date')}
            <div className="date-field-wrap">
              <input required type="date" lang="en-IN" name="date" value={dateVal} onChange={(e) => setDateVal(e.target.value)} data-testid="fact-date" />
              {dateVal && <span className="date-field-preview">{formatDate(dateVal, lang)}</span>}
            </div>
          </label>
        )}
        {kind === 'direction' && (
          <>
            <label className="full-width">{t('Simple Hindi')}<textarea name="text" lang="hi" required maxLength={500} rows={2} placeholder="प्रतिवादी के वकील उपस्थित नहीं थे।" /></label>
            <label className="full-width">{t('Roman-script gloss')}<input required name="gloss" maxLength={500} placeholder="Prativaadi ke vakil upasthit nahi the." /></label>
          </>
        )}
        {supportsNone && (
          <label className="check-field full-width">
            <input checked={none} type="checkbox" data-testid="fact-none" onChange={(event) => setNone(event.target.checked)} />
            {' '}
            {kind === 'document' ? t('This order gives no explicit document direction.') : t('This order gives no explicit attendance direction.')}
          </label>
        )}
        {kind === 'document' && !none && (
          <>
            <label>{t('Document name in Hindi')}<input required maxLength={150} name="name" lang="hi" placeholder="खतौनी की नकल" /></label>
            <label>{t('Roman-script gloss')}<input required maxLength={150} name="gloss" placeholder="khatauni ki nakal" /></label>
            <label>{t('Action')}<select name="action"><option value="file">{t('File in court')}</option><option value="bring">{t('Bring to hearing')}</option></select></label>
            <label className="check-field"><input type="checkbox" name="certified" /> {t('Certified copy required')}</label>
          </>
        )}
        {kind === 'attendance' && !none && <p className="field-help full-width">{t('The selected party is explicitly required to appear in person.')}</p>}
        <label className="full-width">{t('Supporting words (optional)')}<textarea name="supportingText" rows={2} maxLength={8000} placeholder={t('Quote the order exactly, or leave blank to cite it in full.')} /></label>
      </div>
      <button className="button secondary-button" type="submit" disabled={busy} data-testid="add-fact"><Icon name="plus" size={17} />{t('Add pending fact')}</button>
    </form>
  );
}

export function AdminRecords({ data, mutate, busy, initialCaseId }: { data: AdminData; mutate: AdminMutation; busy: boolean; initialCaseId?: number }) {
  const t = useAdminText();
  const lang = useContext(AdminLanguage);
  const [chosenCase, setChosenCase] = useState(initialCaseId ?? data.cases[0]?.id);
  const [addingCase, setAddingCase] = useState(false);

  useEffect(() => {
    if (initialCaseId !== undefined) setChosenCase(initialCaseId);
  }, [initialCaseId]);

  const current = data.cases.find((item) => item.id === chosenCase) ?? data.cases[0];

  async function addCase(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = Object.fromEntries(new FormData(form));
    const result = await mutate('/cases', 'POST', fields, t('Case record saved. You can now add a court order.'));
    if (result && result.id) {
      setChosenCase(result.id);
      setAddingCase(false);
    }
  }

  return (
    <div className="admin-stack">
      <section className="card admin-card admin-stack" aria-labelledby="case-selector-title">
        <div className="suggest-row">
          <h2 id="case-selector-title">{t('Case records')}</h2>
          <button
            type="button"
            className="button secondary-button"
            aria-expanded={addingCase}
            aria-controls={addingCase ? 'create-case-form' : undefined}
            data-testid="show-add-case"
            onClick={() => setAddingCase(!addingCase)}
          >
            <Icon name="plus" size={17} />{t('Add a case record')}
          </button>
        </div>
        {addingCase && (
          <form className="admin-form" id="create-case-form" onSubmit={(event) => void addCase(event)}>
            <p className="field-help">{t('Start with the case details, then add the court order for review.')}</p>
            <div className="form-grid">
              <label>{t('Case number')}<input required name="caseNo" maxLength={100} /></label>
              <label>{t('CNR (optional)')}<input name="cnr" maxLength={16} pattern="[A-Za-z0-9]{16}" autoCapitalize="characters" /></label>
              <label className="full-width">{t('Court')}<input required name="court" maxLength={160} /></label>
              <label>{t('Plaintiff')}<input required name="plaintiff" maxLength={150} /></label>
              <label>{t('Defendant')}<input required name="defendant" maxLength={150} /></label>
            </div>
            <button className="button primary-button" disabled={busy} type="submit" data-testid="save-case">{t('Save case record')}</button>
          </form>
        )}
        {current ? (
          <div className="case-select-card">
            <div>
              <p>{current.court} · {current.parties}{current.cnr ? ' · CNR ' + current.cnr : ''}</p>
              {current.createdAt && <p>{t('Added (IST)')} · <time dateTime={current.createdAt}>{formatDate(current.createdAt, lang, true)}</time></p>}
            </div>
            <label htmlFor="admin-case-select">{t('Case number')}</label>
            <select id="admin-case-select" data-testid="admin-case-select" value={current.id} onChange={(event) => setChosenCase(Number(event.target.value))}>
              {data.cases.map(({ id, caseNo }) => <option value={id} key={id}>{caseNo}</option>)}
            </select>
          </div>
        ) : <p className="admin-empty">{t('No case records yet. Add a case to get started.')}</p>}
      </section>
      {current && <CaseDetails key={current.id} current={current} data={data} mutate={mutate} busy={busy} />}
    </div>
  );
}

function CaseDetails({ current, data, mutate, busy }: { current: AdminCase; data: AdminData; mutate: AdminMutation; busy: boolean }) {
  const t = useAdminText();
  const lang = useContext(AdminLanguage);
  const [chosenOrder, setChosenOrder] = useState<number>();
  const [orderText, setOrderText] = useState('');
  const [dragging, setDragging] = useState(false);
  const [dictating, setDictating] = useState(false);
  const [dictateInterim, setDictateInterim] = useState('');
  const dictation = useRef<Listening | null>(null);
  const canDictate = voiceSupported(false);
  useEffect(() => () => dictation.current?.abort(), []);

  function toggleDictation() {
    if (dictation.current) {
      dictation.current.finish();
      dictation.current = null;
      setDictating(false);
      setDictateInterim('');
      return;
    }
    setDictating(true);
    setDictateInterim('');
    dictation.current = listenBrowser({
      interim(text) { setDictateInterim(text); },
      result(text) {
        dictation.current = null;
        setDictating(false);
        setDictateInterim('');
        const clean = text.trim();
        if (clean) setOrderText((prev) => (prev ? `${prev.trim()}\n${clean}` : clean).slice(0, 8000));
      },
      silence() { dictation.current = null; setDictating(false); setDictateInterim(''); },
      error() { dictation.current = null; setDictating(false); setDictateInterim(''); },
    }, lang === 'hi' ? 'hi' : 'en');
  }
  const orders = data.orders.filter((order) => order.caseId === current.id).sort((a, b) => b.id - a.id);
  const order = orders.find(({ id }) => id === chosenOrder) ?? orders[0];
  const facts = data.facts.filter((fact) => fact.caseId === current.id);
  const hearingDates = facts.filter((fact) => fact.kind === 'next_date' && fact.status === 'approved' && !fact.supersededAt);
  const pendingFacts = facts.filter((fact) => fact.sourceOrderId === order?.id && fact.status === 'pending');

  async function loadOrderFile(file: File | undefined) {
    if (!file) return;
    if (file.size > 4_000_000) {
      setOrderText('');
      void mutate('/extract-order-file', 'POST', { contentBase64: '' }, t('Upload a valid order file up to 4 MB.'));
      return;
    }
    if (file.type === 'text/plain' || file.name.toLowerCase().endsWith('.txt')) {
      setOrderText((await file.text()).trim().slice(0, 8000));
      return;
    }
    const contentBase64 = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = () => resolve('');
      reader.readAsDataURL(file);
    });
    const result = await mutate('/extract-order-file', 'POST', {
      name: file.name, mimeType: file.type, contentBase64,
    }, t('Order text extracted from file. Verify before saving.'));
    if (result && result.text) setOrderText(result.text);
  }

  function handleDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setDragging(false);
    void loadOrderFile(event.dataTransfer.files?.[0]);
  }

  async function addOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    if (await mutate('/orders', 'POST', { caseId: current.id, orderDate: fields.get('orderDate'), rawText: orderText }, 'Order saved for review. Add facts before approving.')) {
      form.reset();
      setOrderText('');
      setChosenOrder(undefined);
    }
  }

  function correctDate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void mutate(`/cases/${current.id}/date`, 'POST', {
      hearingDate: fields.get('hearingDate'), reviewer: fields.get('reviewer'),
      expiresAt: reviewExpiry(String(fields.get('expiresAt'))), reason: fields.get('reason'),
    }, 'Date correction saved. Obsolete reminders were cancelled and eligible reminders were rescheduled.');
  }

  function approveOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void mutate(`/orders/${order.id}/approve`, 'POST', {
      reviewer: fields.get('reviewer'), expiresAt: reviewExpiry(String(fields.get('expiresAt'))),
    }, 'Order and reviewed facts approved.');
  }

  return (
    <div className="admin-stack">
      <div className="admin-two-columns records-grid">
        <section className="card admin-card" aria-labelledby="correction-heading">
          <div className="admin-card-heading">
            <div><h2 id="correction-heading">{t('Correct a hearing date')}</h2><p>{t('Save a verified correction and update pending reminders.')}</p></div>
          </div>
          {!!hearingDates.length && (
            <p className="current-date-label">
              {t(hearingDates.length === 1 ? 'Approved hearing date' : 'Approved hearing dates')}
              <strong>{hearingDates.map((fact) => factPreview(fact, t, lang)).join(' · ')}</strong>
            </p>
          )}
          <form className="admin-form" key={current.id} onSubmit={correctDate}>
            <div className="form-grid">
              <DateInputField required label={t('New hearing date')} name="hearingDate" testId="correction-date" />
              <DateInputField required label={t('Review expires')} name="expiresAt" defaultValue={futureDate(data.clock)} testId="correction-expiry" />
              <label className="full-width">{t('Reviewer')}<input required name="reviewer" maxLength={100} placeholder={t('Volunteer name')} data-testid="correction-reviewer" /></label>
              <label className="full-width">{t('Correction and source')}<textarea required name="reason" rows={3} maxLength={1000} placeholder={t('What was checked to confirm this date?')} data-testid="correction-reason" /></label>
            </div>
            <button className="button primary-button" disabled={busy} type="submit" data-testid="correct-date">{t('Save verified correction')}</button>
          </form>
        </section>

        <section className="card admin-card" aria-labelledby="new-order-heading">
          <div className="admin-card-heading">
            <div><h2 id="new-order-heading">{t('Add a court order')}</h2><p>{t('Paste the source text before writing facts.')}</p></div>
          </div>
          <form key={current.id} className="admin-form" onSubmit={(event) => void addOrder(event)}>
            <DateInputField required label={t('Order date')} name="orderDate" testId="order-date" />
            <label
              className={`file-dropzone${dragging ? ' is-dragging' : ''}`}
              onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={handleDrop}
            >
              <Icon name="document" size={18} />
              <span>{t('Upload order file (.txt, .pdf, or photo)')}</span>
              <input
                type="file"
                accept=".txt,.html,.pdf,image/png,image/jpeg,image/webp"
                disabled={busy}
                data-testid="order-file-input"
                onChange={(e) => { void loadOrderFile(e.target.files?.[0]); e.target.value = ''; }}
              />
            </label>
            <div className="dictate-row">
              <span>{t('Order text')}</span>
              {canDictate && (
                <button
                  type="button"
                  className={`button light-button dictate-btn${dictating ? ' is-listening' : ''}`}
                  disabled={busy}
                  data-testid="dictate-order"
                  onClick={toggleDictation}
                >
                  <Icon name="mic" size={15} />
                  {t(dictating ? 'Stop dictation' : 'Dictate order')}
                </button>
              )}
            </div>
            {dictating && <p className="field-help" role="status">{dictateInterim || t('Listening… speak the court order note')}</p>}
            <label aria-label={t('Order text')}>
              <textarea
                required
                name="rawText"
                rows={5}
                maxLength={8000}
                value={orderText}
                onChange={(e) => setOrderText(e.target.value)}
                placeholder={t('Paste the court order verbatim.')}
                data-testid="order-text"
              />
            </label>
            <button className="button secondary-button" type="submit" disabled={busy} data-testid="add-order"><Icon name="plus" size={17} />{t('Save order for review')}</button>
          </form>
        </section>
      </div>

      <section className="card admin-card" aria-labelledby="review-heading">
        <div className="admin-card-heading">
          <div><h2 id="review-heading">{t('Review order and facts')}</h2><p>{t('Confirm what the order says and preserve the party it names.')}</p></div>
        </div>
        {!order ? <p className="admin-empty">{t('No order is available for this case. Add the source above to start a review.')}</p> : (
          <div className="admin-stack">
            <label className="order-selector">
              {t('Order')}
              <select value={order.id} onChange={(event) => setChosenOrder(Number(event.target.value))} data-testid="review-order">
                {orders.map((item) => <option key={item.id} value={item.id}>{formatDate(item.orderDate, lang)} · {t(item.verified ? 'Reviewed' : 'Draft')} · {t('Order')} {item.id}</option>)}
              </select>
            </label>
            <blockquote className="order-quotation">{order.rawText}</blockquote>
            <div className="review-status"><StatusBadge status={order.verified ? 'reviewed' : 'pending'} />{order.verified && <span>{order.reviewer} · {formatDate(order.verifiedAt ?? '', lang, true)} IST</span>}</div>
            {!order.verified && (
              <div className="admin-two-columns review-grid">
                <FactEditor key={`facts-${order.id}`} order={order} busy={busy} mutate={mutate} />
                <form className="admin-form fact-form" key={`approval-${order.id}`} onSubmit={approveOrder}>
                  <h4>{t('Approve order and facts')}</h4>
                  <p className="field-help">{t('Facts awaiting review')}{': '}{pendingFacts.length}</p>
                  <label>{t('Reviewer')}<input name="reviewer" required placeholder={t('Volunteer name')} maxLength={100} data-testid="approve-reviewer" /></label>
                  <DateInputField required label={t('Review expires')} name="expiresAt" defaultValue={futureDate(data.clock)} testId="approve-expiry" />
                  <button className="button primary-button" disabled={busy || !pendingFacts.length} data-testid="approve-order" type="submit">{t('Approve reviewed facts')}</button>
                </form>
              </div>
            )}
          </div>
        )}
        {!!facts.length && (
          <div className="table-scroll">
            <table className="admin-table" aria-label={t('Case facts')}>
              <thead><tr><th>{t('Fact')}</th><th>{t('Value')}</th><th>{t('Party')}</th><th>{t('Status')}</th></tr></thead>
              <tbody>
                {facts.map((fact) => (
                  <tr key={fact.id}>
                    <th scope="row">{t(factNames[fact.kind])}</th>
                    <td>{factPreview(fact, t, lang)}</td>
                    <td>{fact.role ? t(roleNames[fact.role]) : '—'}</td>
                    <td><StatusBadge status={fact.supersededAt ? 'superseded' : fact.status} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {(() => {
          const events: { id: string; ts: string; kind: string; detail: string }[] = [
            ...(data.auditEntries ?? []).filter((a) => a.caseId === current.id).map((a) => ({
              id: `aud-${a.id}`,
              ts: a.createdAt,
              kind: a.entityType === 'order_approve' ? t('Order approved') : t('Date corrected'),
              detail: a.reviewer,
            })),
            ...data.reminders.filter((r) => r.caseId === current.id).map((r) => ({
              id: `rem-${r.id}`,
              ts: r.confirmedAt ?? r.scheduledFor,
              kind: r.confirmedAt ? t('Reminder acknowledged') : `${t('Reminder')} (${t(r.status)})`,
              detail: `${r.callerName} · ${formatDate(r.hearingDate, lang)}`,
            })),
            ...data.callbacks.filter((cb) => cb.caseId === current.id).map((cb) => ({
              id: `cb-${cb.id}`,
              ts: cb.lastRequestedAt,
              kind: `${t('Callback')} (${t(cb.status)})`,
              detail: `${cb.callerName || t('Unidentified caller')} · ${cb.reason}`,
            })),
          ].sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts));
          if (!events.length) return null;
          return (
            <div className="case-timeline" data-testid="case-timeline">
              <h4>{t('Case activity timeline')}</h4>
              <ul>
                {events.slice(0, 12).map((ev) => (
                  <li key={ev.id}>
                    <strong>{ev.kind}</strong>
                    <span>{ev.detail}</span>
                    <small>{formatDate(ev.ts, lang, true)} IST</small>
                  </li>
                ))}
              </ul>
            </div>
          );
        })()}
      </section>
    </div>
  );
}
