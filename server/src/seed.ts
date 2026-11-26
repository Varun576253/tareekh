import { hashPin, type Db, type FactKind, type FactValue, type PartyRole, type Role } from './db.js';
import { rescheduleCase } from './reminders.js';

type DemoCaller = {
  id: number;
  name: string;
  pin: string;
  cases: { id: number; role: Role; scope?: 'next_date' }[];
  shared?: boolean;
  reminders?: boolean;
  alternative?: boolean;
  lawyerContact?: string;
};

export const DEMO_CALLERS: DemoCaller[] = [
  { id: 1, name: 'Ramkali', pin: '1234', cases: [{ id: 1, role: 'plaintiff' }, { id: 3, role: 'plaintiff' }], shared: true, reminders: true, lawyerContact: 'Sitapur DLSA Legal Aid Desk (05862-240100)' },
  { id: 2, name: 'Ramkali', pin: '2345', cases: [{ id: 2, role: 'plaintiff' }], shared: true },
  { id: 3, name: 'Meena', pin: '3456', cases: [{ id: 4, role: 'plaintiff' }] },
  { id: 4, name: 'Savitri', pin: '4567', cases: [{ id: 5, role: 'plaintiff' }], reminders: true },
  { id: 5, name: 'Gulab', pin: '5678', cases: [{ id: 6, role: 'plaintiff' }], reminders: true, alternative: true, lawyerContact: 'Sitapur DLSA Legal Aid Desk (05862-240100)' },
  { id: 6, name: 'Asha', pin: '6789', cases: [{ id: 7, role: 'plaintiff' }], reminders: true },
  { id: 7, name: 'Parvati', pin: '7890', cases: [{ id: 8, role: 'plaintiff' }] },
  { id: 8, name: 'Chandrakali', pin: '8901', cases: [{ id: 9, role: 'plaintiff' }] },
  { id: 9, name: 'Jagdish', pin: '9012', cases: [{ id: 10, role: 'defendant' }] },
  { id: 10, name: 'Imran', pin: '1122', cases: [{ id: 11, role: 'family_helper', scope: 'next_date' }], shared: true },
  { id: 11, name: 'Sunita', pin: '2233', cases: [{ id: 12, role: 'plaintiff' }], reminders: true },
];

const cases = [
  ['OS 214/2019', 'Ramkali', 'Hariram'],
  ['OS 319/2021', 'Ramkali', 'Rajender'],
  ['OS 508/2022', 'Ramkali', 'Ramesh'],
  ['OS 129/2020', 'Meena', 'Suresh'],
  ['OS 441/2018', 'Savitri', 'Mukesh'],
  ['OS 370/2021', 'Gulab', 'Banwari'],
  ['OS 102/2017', 'Asha', 'Devendra'],
  ['OS 583/2023', 'Parvati', 'Bhola'],
  ['OS 190/2020', 'Chandrakali', 'Sohan'],
  ['OS 309/2019', 'Saroj', 'Jagdish'],
  ['OS 404/2022', 'Nazma', 'Salim'],
  ['OS 331/2024', 'Sunita', 'Lalman'],
];
const court = 'Civil Judge (Sr. Div.), Sitapur';
const reviewer = 'Nisha Singh (demo volunteer)';
const checked = '2026-11-26T07:30:00.000Z';
const expiry = '2026-12-16T18:30:00.000Z';

type OrderOptions = {
  id: number;
  orderDate: string;
  hearingDate: string;
  raw: string;
  direction: [string, string];
  directionSource?: string;
  document?: { fact: Extract<FactValue, { name: string }>; party: PartyRole; source: string };
  attendance?: { party: PartyRole; source: string };
  reviewedAt?: string;
  expiresAt?: string;
};

function addOrder(db: Db, order: OrderOptions): number {
  const verifiedAt = order.reviewedAt ?? checked;
  const expiresAt = order.expiresAt ?? expiry;
  const orderId = Number(db.prepare(
    'INSERT INTO orders(case_id,order_date,raw_text,verified,reviewer,verified_at,review_expires_at) VALUES (?,?,?,1,?,?,?)',
  ).run(order.id, order.orderDate, order.raw, reviewer, verifiedAt, expiresAt).lastInsertRowid);
  const insert = db.prepare(
    "INSERT INTO facts(case_id,kind,value_json,party_role,source_order_id,supporting_text,verified_at,expires_at,status) VALUES (?,?,?,?,?,?,?,?,'approved')",
  );
  const add = (kind: FactKind, value: FactValue, supportingText: string, party: PartyRole | null = null) =>
    insert.run(order.id, kind, JSON.stringify(value), party, orderId, supportingText, verifiedAt, expiresAt);
  add('next_date', { date: order.hearingDate }, order.raw.slice(order.raw.lastIndexOf('List on')));
  add('direction', { text: order.direction[0], gloss: order.direction[1] }, order.directionSource ?? order.raw);
  add('document', order.document?.fact ?? { none: true }, order.document?.source ?? 'Reviewed order gives no document direction.', order.document?.party);
  add('attendance', order.attendance ? { personal: true } : { none: true },
    order.attendance?.source ?? 'Reviewed order gives no personal-attendance direction.', order.attendance?.party);
  return orderId;
}

function addCaseRecord(db: Db, caseId: number, hearingDate: string, raw: string, when = checked): void {
  const source = db.prepare(
    'INSERT INTO case_metadata(case_id,record_date,raw_text,verified,reviewer,verified_at,review_expires_at) VALUES (?,?,?,1,?,?,?)',
  ).run(caseId, when.slice(0, 10), raw, reviewer, when, expiry);
  db.prepare(
    "INSERT INTO facts(case_id,kind,value_json,source_metadata_id,supporting_text,verified_at,expires_at,status) VALUES (?,'next_date',?,?,?,?,?,'approved')",
  ).run(caseId, JSON.stringify({ date: hearingDate }), source.lastInsertRowid, raw, when, expiry);
}

const plain = (id: number, date: string, raw: string, hindi: string, gloss: string): OrderOptions => ({
  id, orderDate: '2026-11-24', hearingDate: date, raw, direction: [hindi, gloss], directionSource: raw.split(' List on')[0],
});
const khatauni = {
  fact: { name: 'खतौनी', gloss: 'khatauni', certified: true, action: 'file' as const },
  party: 'plaintiff' as const,
  source: 'Plaintiff to file certified copy of khatauni.',
};

export function seedDatabase(db: Db): void {
  db.transaction(() => {
    if (db.prepare("SELECT 1 FROM settings WHERE key = 'seeded'").get()) return;
    const addCase = db.prepare('INSERT INTO cases(id,case_no,court,plaintiff,defendant) VALUES (?,?,?,?,?)');
    cases.forEach(([number, plaintiff, defendant], index) => addCase.run(index + 1, number, court, plaintiff, defendant));
    const addCaller = db.prepare('INSERT INTO callers(id,name,phone_masked,pin_hash,shared_phone,consent_spoken,consent_reminders,consent_alternative,lawyer_contact)'
      + ' VALUES (?,?,?,?,?,1,?,?,?)');
    const linkCase = db.prepare('INSERT INTO caller_cases(caller_id,case_id,role,scope) VALUES (?,?,?,?)');
    for (const caller of DEMO_CALLERS) {
      addCaller.run(caller.id, caller.name, '•••• ••' + String(4100 + caller.id), hashPin(caller.pin),
        Number(Boolean(caller.shared)), Number(Boolean(caller.reminders)), Number(Boolean(caller.alternative)), caller.lawyerContact ?? null);
      for (const linked of caller.cases) linkCase.run(caller.id, linked.id, linked.role, linked.scope ?? 'full');
    }
    addOrder(db, {
      ...plain(1, '2026-12-04', "Defendant's counsel absent. Plaintiff to file certified copy of khatauni. List on 04.12.2026.",
        'प्रतिवादी के वकील हाज़िर नहीं थे।', 'Prativaadi ke vakil haazir nahi the.'),
      orderDate: '2026-11-20',
      directionSource: "Defendant's counsel absent.",
      document: khatauni,
    });
    addOrder(db, plain(2, '2026-12-09', 'Both parties present through counsel. List on 09.12.2026.',
      'दोनों पक्षों के वकील हाज़िर थे।', 'Dono pakshon ke vakil haazir the.'));
    addOrder(db, plain(3, '2026-12-10', 'Matter listed for evidence. List on 10.12.2026.',
      'मामला सबूत सुनने के लिए रखा गया।', 'Maamla saboot sunne ke liye rakha gaya.'));
    db.prepare('INSERT INTO case_metadata(case_id,record_date,raw_text) VALUES (?,?,?)')
      .run(4, '2026-11-26', 'Latest order has not been received.');
    addOrder(db, plain(5, '2026-12-04', 'Parties heard. List on 04.12.2026.',
      'दोनों पक्षों की बात सुनी गई।', 'Dono pakshon ki baat suni gayi.'));
    addCaseRecord(db, 5, '2026-12-07', 'Case register shows a listing date of 07.12.2026.');
    const oldOrder = addOrder(db, plain(6, '2026-12-05', 'Matter adjourned. List on 05.12.2026.',
      'सुनवाई आगे बढ़ाई गई।', 'Sunwai aage badhai gayi.'));
    rescheduleCase(db, 6);
    db.prepare("UPDATE facts SET superseded_at = ? WHERE source_order_id = ? AND kind = 'next_date'").run(checked, oldOrder);
    addCaseRecord(db, 6, '2026-12-06', 'Correction to listing notice: 06.12.2026 replaces 05.12.2026.');
    addOrder(db, {
      ...plain(7, '2026-12-08', 'Counsel for plaintiff appeared. List on 08.12.2026.',
        'वादी के वकील हाज़िर थे।', 'Vaadi ke vakil haazir the.'),
      orderDate: '2026-11-17',
      reviewedAt: '2026-11-18T07:30:00.000Z',
      expiresAt: '2026-11-25T07:30:00.000Z',
    });
    addOrder(db, plain(8, '2026-12-09', 'Matter passed over. List on 09.12.2026.',
      'उस समय सुनवाई आगे के लिए रखी गई।', 'Us samay sunwai aage ke liye rakhi gayi.'));
    addOrder(db, {
      ...plain(9, '2026-12-10', 'Matter listed for evidence. Plaintiff shall appear in person. List on 10.12.2026.',
        'मामला सबूत सुनने के लिए रखा गया।', 'Maamla saboot sunne ke liye rakha gaya.'),
      directionSource: 'Matter listed for evidence.',
      attendance: { party: 'plaintiff', source: 'Plaintiff shall appear in person.' },
    });
    addOrder(db, {
      ...plain(10, '2026-12-11', 'Counsel heard. Plaintiff to file certified copy of khatauni. List on 11.12.2026.',
        'वकीलों की बात सुनी गई।', 'Vakilon ki baat suni gayi.'),
      directionSource: 'Counsel heard.',
      document: khatauni,
    });
    addOrder(db, {
      ...plain(11, '2026-12-08', 'Counsel heard. Plaintiff to file certified copy of khatauni. List on 08.12.2026.',
        'वकीलों की बात सुनी गई।', 'Vakilon ki baat suni gayi.'),
      directionSource: 'Counsel heard.',
      document: khatauni,
    });
    addOrder(db, plain(12, '2026-12-12', 'Case adjourned at joint request. List on 12.12.2026.',
      'दोनों पक्षों के अनुरोध पर सुनवाई आगे बढ़ाई गई।', 'Dono pakshon ke anurodh par sunwai aage badhai gayi.'));
    for (let caseId = 1; caseId <= cases.length; caseId++) rescheduleCase(db, caseId);
    db.prepare('UPDATE callers SET consent_reminders = 0 WHERE id = 11').run();
    rescheduleCase(db, 12);
    db.prepare("INSERT INTO settings(key,value) VALUES ('seeded','1')").run();
  })();
}
