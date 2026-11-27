import { randomUUID } from 'node:crypto';
import { buildAnswer, buildCourtInfoAnswer, buildShortAnswer, buildSummaryAnswer, getVerifiedNextDate } from './answers.js';
import type { AnswerIntent } from './answers.js';
import { describeDate, indiaDate } from './dates.js';
import { nowIso, verifyPin } from './db.js';
import type { Db, Role } from './db.js';
import { lookupGlossaryTerm } from './glossary.js';
import { detectIntent } from './intents.js';
import type { Intent } from './intents.js';
import { parseCaseChoice, parsePin, phoneSafeHindi, speakCaseNumber, spokenHindiDate, toSpokenHindi } from './numbers.js';
import { legalAidDestination } from './telephony.js';

type Stage = 'pin' | 'pick' | 'questions' | 'locked' | 'ended';
type Kind = 'speech' | 'text' | 'key' | 'silence' | 'end';
type Link = { caseId: number; label: string; court: string; role: Role; scope: 'full' | 'next_date' };
type Reminder = { id: number; callerId: number; caseId: number };
type Prompt = { text: string; gloss: string };
type Confirmation = { type: 'case'; choice: number } | { type: 'intent'; intent: Intent };

interface Session {
  id: string;
  line: string;
  lockKey: string;
  phoneHash?: string;
  phone?: boolean;
  page?: number;
  more?: boolean;
  inputStarted?: number;
  usedFallback?: boolean;
  stage: Stage;
  digits: string;
  wrongPins: number;
  unheard: number;
  silences: number;
  touched: number;
  confirmation?: Confirmation;
  callerId?: number;
  callerPinHash?: string;
  link?: Link;
  reminder?: Reminder;
  lastIntent?: AnswerIntent | 'summary' | 'court_info';
  askedJudgmentDate?: boolean;
  lastText?: string;
  lastFailure?: string;
  callbackRequested?: boolean;
}

interface Turn extends Prompt {
  sessionId: string;
  stage: Stage;
  intent?: Intent;
  answered?: boolean;
  pace?: number;
  caseLabel?: string;
  court?: string;
  dialNumber?: string;
  source?: ReturnType<typeof buildAnswer>['source'];
  cases?: { number: number; label: string }[];
  event?: 'reminder' | 'callback' | 'missed_call' | 'transfer_15100';
}

const prompts = {
  welcome: {
    text: 'नमस्ते। मैं तारीख़ हूँ। तारीख़ कभी पैसे, बैंक की जानकारी या ओटीपी नहीं माँगता। अपना चार अंक का पिन बोलिए या कीपैड पर दबाइए।',
    gloss: 'Namaste. Main Tareekh hoon. Tareekh kabhi paise, bank ki jaankari ya OTP nahin maangta. Apna chaar ank ka PIN boliye ya keypad par dabaiye.',
  },
  missedCall: {
    text: 'नमस्ते। आपने तारीख़ पर मिस्ड कॉल दिया था। जानकारी सुनने के लिए अपना चार अंक का पिन बोलिए या कीपैड पर दबाइए।',
    gloss: 'Namaste. Aapne Tareekh par missed call diya tha. Jaankari sunne ke liye apna chaar ank ka PIN boliye ya keypad par dabaiye.',
  },
  dateChanged: {
    text: 'नमस्ते। आपकी सुनवाई की तारीख़ बदल गई है। नई तारीख़ सुनने के लिए अपना चार अंक का पिन बोलिए या कीपैड पर दबाइए।',
    gloss: 'Namaste. Aapki sunwai ki tareekh badal gayi hai. Nayi tareekh sunne ke liye apna chaar ank ka PIN boliye ya keypad par dabaiye.',
  },
  reminder: {
    text: 'नमस्ते। यह तारीख़ की याद दिलाने वाली कॉल है। जानकारी सुनने के लिए अपना चार अंक का पिन बोलिए या कीपैड पर दबाइए।',
    gloss: 'Namaste. Yeh Tareekh ki yaad dilaane waali call hai. Jaankari sunne ke liye apna chaar ank ka PIN boliye ya keypad par dabaiye.',
  },
  menu: {
    text: 'आप अगली तारीख़, पिछले आदेश, काग़ज़ों या हाज़िरी के बारे में पूछ सकते हैं।',
    gloss: 'Aap agli tareekh, pichhle aadesh, kaagazon ya haaziri ke baare mein poochh sakte hain.',
  },
  phoneMenu: {
    text: 'तारीख़ के लिए एक, पिछला आदेश दो, काग़ज़ तीन, हाज़िरी चार, पूरा हाल पाँच, तारीख़ का स्रोत छह, कानूनी मदद आठ, फिर सुनने के लिए नौ दबाइए।',
    gloss: 'Tareekh ek, pichhla aadesh do, kaagaz teen, haaziri chaar, poora haal paanch, srot chhah, kaanooni madad aath, phir sunne ke liye nau.',
  },
  wrongPin: {
    text: 'यह पिन नहीं मिला। अपना चार अंक का पिन फिर से बोलिए या दबाइए।',
    gloss: 'Yeh PIN nahin mila. Apna chaar ank ka PIN phir se boliye ya dabaaiye.',
  },
  shortPin: {
    text: 'अपना पूरा चार अंक का पिन बोलिए या कीपैड पर दबाइए।',
    gloss: 'Apna poora chaar ank ka PIN boliye ya keypad par dabaaiye.',
  },
  locked: {
    text: 'तीन कोशिशें हो गई हैं। स्वयंसेवक से मदद माँगने के लिए शून्य दबाइए, या कॉल बंद कीजिए।',
    gloss: 'Teen koshishein ho gayi hain. Swayamsevak se madad maangne ke liye zero dabaaiye, ya call band kijiye.',
  },
  restricted: {
    text: 'इस फ़ोन पर यह जानकारी बोलने की अनुमति नहीं है। स्वयंसेवक से बात करने के लिए शून्य दबाइए।',
    gloss: 'Is phone par yeh jaankari bolne ki anumati nahin hai. Swayamsevak se baat karne ke liye zero dabaaiye.',
  },
  limited: {
    text: 'आपकी अनुमति में सिर्फ़ अगली तारीख़ शामिल है। और जानकारी के लिए शून्य दबाकर स्वयंसेवक से मदद माँगिए।',
    gloss: 'Aapki anumati mein sirf agli tareekh shaamil hai. Aur jaankari ke liye zero dabaakar swayamsevak se madad maangiye.',
  },
  unsure: {
    text: 'मुझे साफ़ सुनाई नहीं दिया। एक बार फिर कहिए।',
    gloss: 'Mujhe saaf sunaai nahin diya. Ek baar phir kahiye.',
  },
  keys: {
    text: 'आप कीपैड इस्तेमाल कर सकते हैं। स्वयंसेवक से मदद माँगने के लिए शून्य दबाइए।',
    gloss: 'Aap keypad istemaal kar sakte hain. Swayamsevak se madad maangne ke liye zero dabaaiye.',
  },
  pinKeys: {
    text: 'अपना पूरा पिन कीपैड पर दबाइए। मदद चाहिए तो कॉलबैक बोलिए।',
    gloss: 'Apna poora PIN keypad par dabaaiye. Madad chahiye to callback boliye.',
  },
  advice: {
    text: 'मैं सत्यापित रिकॉर्ड पढ़ सकती हूँ। कानूनी सलाह या नतीजे के लिए अपने वकील से पूछिए। मुफ़्त कानूनी सहायता के लिए 15100 पर कॉल कीजिए, या 8 दबाइए, मैं जोड़ देती हूँ।',
    gloss: 'Main satyaapit record padh sakti hoon. Kaanooni salaah ya nateeje ke liye apne vakil se poochhiye. Muft kaanooni sahayata ke liye 15100 par call kijiye, ya 8 dabaaiye, main jod deti hoon.',
  },
  legalAid: {
    text: 'मुफ़्त कानूनी सहायता के लिए 15100 पर कॉल कीजिए। मैं आपको 15100 से जोड़ रही हूँ।',
    gloss: 'Muft kaanooni sahayata ke liye 15100 par call kijiye. Main aapko 15100 se jod rahi hoon.',
  },
  safetyMoney: {
    text: 'तारीख़ या अदालत कभी फ़ोन पर पैसे या ओटीपी नहीं माँगती। किसी को पैसे या ओटीपी मत दीजिए। मदद के लिए शून्य दबाइए।',
    gloss: 'Tareekh ya court kabhi phone par paise ya OTP nahin maangta. Kisi ko paise ya OTP mat dijiye. Madad ke liye zero dabaaiye.',
  },
  safetyThreat: {
    text: 'अगर आपको धमकी मिल रही है या खतरा है, तो अभी 112 पर कॉल कीजिए। स्वयंसेवक से बात करने के लिए शून्य दबाइए।',
    gloss: 'Agar aapko dhamki mil rahi hai ya khatra hai, to abhi 112 par call kijiye. Swayamsevak se baat karne ke liye zero dabaaiye.',
  },
  glossaryUnknown: {
    text: 'इस शब्द की जानकारी शब्दकोश में नहीं मिली। कृपया शब्द फिर से बोलिए या अपने वकील से पक्का कीजिए।',
    gloss: 'Is shabd ki jaankari shabdkosh mein nahi mili. Kripya shabd phir se boliye ya apne vakil se pakka kijiye.',
  },
  callback: {
    text: 'आपकी मदद का अनुरोध दर्ज हो गया है। स्वयंसेवक इसे देखेंगे।',
    gloss: 'Aapki madad ka anurodh darj ho gaya hai. Swayamsevak ise dekhenge.',
  },
  ended: {
    text: 'धन्यवाद। कॉल समाप्त हो गई है।',
    gloss: 'Dhanyavaad. Call samaapt ho gayi hai.',
  },
};

const phoneAdvice: Prompt = {
  text: 'मैं सत्यापित रिकॉर्ड पढ़ सकती हूँ। कानूनी सलाह या नतीजे के लिए अपने वकील से पूछिए। मुफ़्त कानूनी सहायता के लिए, एक पाँच एक शून्य शून्य पर कॉल कीजिए, या आठ दबाइए।',
  gloss: prompts.advice.gloss,
};
const legalAidConnect: Prompt = {
  text: 'मुफ़्त कानूनी सहायता के लिए मैं आपकी कॉल जोड़ रही हूँ।',
  gloss: prompts.legalAid.gloss,
};
const legalAidDirect: Prompt = {
  text: 'मुफ़्त कानूनी सहायता के लिए, एक पाँच एक शून्य शून्य, पर कॉल कीजिए। फिर से सुनिए, एक पाँच एक शून्य शून्य। आप आगे कोई भी सवाल पूछ सकते हैं।',
  gloss: 'Muft kaanooni sahayata ke liye ek paanch ek shunya shunya par call kijiye. Phir se suniye, ek paanch ek shunya shunya.',
};
const phoneSafetyThreat: Prompt = {
  text: 'अगर आपको धमकी मिल रही है या खतरा है, तो अभी एक एक दो पर कॉल कीजिए। स्वयंसेवक से बात करने के लिए शून्य दबाइए।',
  gloss: prompts.safetyThreat.gloss,
};
export const dialFailurePrompt: Prompt = {
  text: 'जुड़ नहीं पाया, एक पाँच एक शून्य शून्य पर खुद कॉल कीजिए। आप आगे कोई भी सवाल पूछ सकते हैं।',
  gloss: 'Jud nahi paaya, 15100 par khud call kijiye. Aap aage koi bhi sawaal poochh sakte hain.',
};

const questions: Record<string, Intent> = {
  '1': 'next_date', '2': 'last_order', '3': 'documents', '4': 'attendance', '5': 'summary',
  '8': 'legal_aid', '9': 'repeat', '0': 'callback', '#': 'end',
};
export const fixedPhonePrompts = [
  ...[...Object.values(prompts), phoneAdvice, legalAidConnect, phoneSafetyThreat, dialFailurePrompt]
    .map(({ text }) => ({ text: phoneSafeHindi(text), pace: 0.9 })),
  { text: phoneSafeHindi(legalAidDirect.text), pace: 0.85 },
];

function spokenPages(value: string): string[] {
  const pages: string[] = [];
  let page = '';
  for (const sentence of value.split(/(?<=[।.!?])\s+/u)) {
    const combined = page ? page + ' ' + sentence : sentence;
    if (page && combined.split(/\s+/u).length > 24) {
      pages.push(page);
      page = sentence;
    } else page = combined;
  }
  if (page) pages.push(page);
  return pages;
}

const confirmationLabels: Partial<Record<Intent, Prompt>> = {
  next_date: { text: 'अगली तारीख़', gloss: 'Agli tareekh' },
  last_order: { text: 'पिछला आदेश', gloss: 'Pichhla aadesh' },
  documents: { text: 'ज़रूरी काग़ज़', gloss: 'Zaroori kaagaz' },
  attendance: { text: 'ख़ुद हाज़िर होने की बात', gloss: 'Khud haazir hone ki baat' },
  summary: { text: 'पूरी जानकारी', gloss: 'Poori jaankari' },
  court_info: { text: 'अदालत की जानकारी', gloss: 'Adaalat ki jaankari' },
  glossary: { text: 'कानूनी शब्द का मतलब', gloss: 'Kaanooni shabd ka matlab' },
  legal_aid: { text: '15100 कानूनी सहायता', gloss: '15100 kaanooni sahayata' },
};

function isQuestion(intent: Intent): intent is AnswerIntent {
  return intent === 'next_date' || intent === 'last_order' || intent === 'documents' || intent === 'attendance';
}

export class CallError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

export function createCallService(db: Db) {
  const sessions = new Map<string, Session>();
  const attempts = new Map<string, { count: number; until: number }>();
  const incoming: Reminder[] = [];
  const turnLogs = new WeakMap<Turn, number>();
  const expiry = 15 * 60_000;
  const pinWindow = 60_000;

  function saveSession(session: Session) {
    db.prepare('INSERT OR REPLACE INTO call_sessions (id, line, data_json, expires_at) VALUES (?, ?, ?, ?)')
      .run(session.id, session.line, JSON.stringify({ ...session, digits: '' }), session.touched + expiry);
  }

  function loadSession(line: string, id: string): Session | undefined {
    const cached = sessions.get(id);
    if (cached && cached.line === line && Date.now() - cached.touched <= expiry) return cached;
    if (cached && Date.now() - cached.touched > expiry) sessions.delete(id);
    const row = db.prepare('SELECT data_json, expires_at FROM call_sessions WHERE id = ? AND line = ?')
      .get(id, line) as { data_json: string; expires_at: number } | undefined;
    if (!row) return undefined;
    if (row.expires_at <= Date.now()) {
      db.prepare('DELETE FROM call_sessions WHERE id = ?').run(id);
      return undefined;
    }
    try {
      const parsed = JSON.parse(row.data_json) as Session;
      parsed.digits = '';
      sessions.set(parsed.id, parsed);
      return parsed;
    } catch {
      return undefined;
    }
  }

  function reply(session: Session, prompt: Prompt, extra: Partial<Turn> = {}): Turn {
    const spokenText = session.phone && prompt.text ? phoneSafeHindi(prompt.text) : prompt.text;
    session.lastText = spokenText;
    saveSession(session);
    const caseContext = session.stage === 'questions' && session.link ? { caseLabel: session.link.label, court: session.link.court } : {};
    return { sessionId: session.id, stage: session.stage, text: spokenText, gloss: prompt.gloss, ...caseContext, ...extra };
  }

  function hasAccess(reminder: Reminder): boolean {
    const delivery = db.prepare(`
      SELECT r.hearing_date, r.scheduled_for FROM reminders r
      JOIN callers c ON c.id = r.caller_id
      JOIN caller_cases l ON l.caller_id = r.caller_id AND l.case_id = r.case_id
      WHERE r.id = ? AND r.status = 'sent' AND c.consent_spoken = 1 AND c.consent_reminders = 1
    `).get(reminder.id) as { hearing_date: string; scheduled_for: string } | undefined;
    const now = nowIso(db);
    if (!delivery || Date.parse(now) >= Date.parse(delivery.scheduled_for) + 2 * 60 * 60_000) return false;
    const next = getVerifiedNextDate(db, reminder.caseId, now);
    return next.ok && next.date === delivery.hearing_date;
  }

  function cleanIncoming() {
    for (let i = incoming.length - 1; i >= 0; i--) {
      if (!hasAccess(incoming[i])) incoming.splice(i, 1);
    }
  }

  function start(line: string, options: boolean | { reminder?: boolean; reminderId?: number; missedCall?: boolean; phoneHash?: string; phone?: boolean } = false) {
    const reminder = typeof options === 'boolean' ? options : Boolean(options.reminder || options.reminderId);
    const reminderId = typeof options === 'object' ? options.reminderId : undefined;
    const missedCall = typeof options === 'object' && Boolean(options.missedCall) && !reminder;
    const phoneHash = typeof options === 'object' ? options.phoneHash : undefined;
    const lockKey = phoneHash ? `phone:${phoneHash}` : line;
    const now = Date.now();
    for (const [id, previous] of sessions) {
      if (now - previous.touched > expiry) sessions.delete(id);
    }
    db.prepare('DELETE FROM call_sessions WHERE expires_at <= ?').run(now);
    for (const [key, attempt] of attempts) {
      if (attempt.until <= now) attempts.delete(key);
    }
    if (sessions.size >= 1000) throw new CallError(503, 'The call simulator is busy. Please try again.');
    cleanIncoming();
    const locked = (attempts.get(lockKey)?.count ?? 0) >= 3;
    let selected: Reminder | undefined;
    let reminderKind = 'day_before';
    if (reminder && !locked) {
      if (reminderId !== undefined) {
        const idx = incoming.findIndex((item) => item.id === reminderId);
        if (idx >= 0) selected = incoming.splice(idx, 1)[0];
        else {
          const row = db.prepare('SELECT id, caller_id AS callerId, case_id AS caseId, kind FROM reminders WHERE id = ?')
            .get(reminderId) as (Reminder & { kind: string }) | undefined;
          if (row && hasAccess(row)) {
            selected = { id: row.id, callerId: row.callerId, caseId: row.caseId };
            reminderKind = row.kind;
          }
        }
      } else {
        selected = incoming.shift();
      }
      if (selected) {
        const meta = db.prepare('SELECT kind FROM reminders WHERE id = ?').get(selected.id) as { kind: string } | undefined;
        if (meta?.kind) reminderKind = meta.kind;
      }
    }
    if (reminder && !locked && !selected) throw new CallError(404, 'There is no pending reminder.');
    const session: Session = {
      id: randomUUID(), line, lockKey, phoneHash, phone: typeof options === 'object' && options.phone, stage: locked ? 'locked' : 'pin', digits: '', wrongPins: 0,
      unheard: 0, silences: 0, touched: now, reminder: selected,
    };
    sessions.set(session.id, session);
    const startPrompt = session.stage === 'locked'
      ? prompts.locked
      : selected
        ? (reminderKind === 'date_changed' ? prompts.dateChanged : prompts.reminder)
        : missedCall ? prompts.missedCall : prompts.welcome;
    return reply(
      session,
      startPrompt,
      selected ? { event: 'reminder' } : missedCall ? { event: 'missed_call' } : {},
    );
  }

  function links(callerId: number) {
    return db.prepare(`
      SELECT c.id AS caseId, c.case_no AS label, c.court AS court, l.role, l.scope
      FROM caller_cases l JOIN cases c ON c.id = l.case_id
      WHERE l.caller_id = ? ORDER BY c.id
    `).all(callerId) as Link[];
  }

  function speakAllowed(session: Session) {
    if (session.callerId === undefined) return false;
    const caller = db.prepare('SELECT consent_spoken, consent_reminders FROM callers WHERE id = ? AND pin_hash = ?')
      .get(session.callerId, session.callerPinHash ?? '') as { consent_spoken: number; consent_reminders: number } | undefined;
    return !!caller?.consent_spoken && (!session.reminder || (!!caller.consent_reminders && hasAccess(session.reminder)));
  }

  function answer(session: Session, intent: AnswerIntent | 'summary' | 'court_info', repeat = false, continuation = false): Turn {
    const link = links(session.callerId!).find((item) => item.caseId === session.link?.caseId);
    if (!speakAllowed(session) || !link) return reply(session, prompts.restricted);
    if (link.scope === 'next_date' && intent !== 'next_date') {
      return logged(session, repeat ? 'repeat' : intent, reply(session, prompts.limited, { answered: false }));
    }
    session.lastIntent = intent;
    if (!continuation && !repeat) session.page = 0;
    let result = session.phone && intent === 'next_date'
      ? buildShortAnswer(db, { caseId: link.caseId, role: link.role, scope: link.scope, intent, phone: session.phone })
      : intent === 'summary'
      ? buildSummaryAnswer(db, { caseId: link.caseId, role: link.role, scope: link.scope, phone: session.phone })
      : intent === 'court_info'
        ? buildCourtInfoAnswer(db, link.caseId, link.scope, session.phone)
        : buildAnswer(db, { caseId: link.caseId, role: link.role, scope: link.scope, intent, phone: session.phone });
    if (intent === 'next_date' && result.answered && session.askedJudgmentDate) {
      result = {
        ...result,
        text: `फ़ैसला अदालत तय करती है। ${result.text}`,
        gloss: `Faisla adaalat tay karti hai. ${result.gloss}`,
      };
    }
    session.lastFailure = result.reason;
    let spoken = result;
    if (session.phone && result.answered) {
      const text = spokenPages(result.text);
      const gloss = spokenPages(result.gloss);
      const page = Math.min(session.page ?? 0, text.length - 1);
      session.more = page + 1 < text.length;
      spoken = {
        ...result,
        text: text[page] + (session.more ? ' और सुनने के लिए दो दबाइए।' : ''),
        gloss: gloss[page] ?? result.gloss,
      };
    } else session.more = false;
    return logged(session, repeat ? 'repeat' : intent, reply(session, spoken, {
      answered: result.answered, source: result.source,
    }), continuation);
  }

  function logged(session: Session, intent: Intent, turn: Turn, continuation = false) {
    const question = !continuation && (intent === 'summary' || isQuestion(intent));
    const logicMs = session.inputStarted === undefined ? null : performance.now() - session.inputStarted;
    const row = db.prepare(`INSERT INTO call_log (session_id, intent, answered, needed_repeat, ts, verified_answer, fallback_used, latency_ms, logic_ms)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(session.id, intent, Number(turn.answered ?? false),
      Number(intent === 'repeat' || intent === 'slower'), nowIso(db), question ? Number(!!turn.source && !!turn.answered) : null,
      Number(!!session.usedFallback), logicMs, logicMs);
    const result = { ...turn, intent };
    turnLogs.set(result, Number(row.lastInsertRowid));
    return result;
  }

  function callback(session: Session, customReason?: string) {
    const failureReasons: Record<string, string> = {
      stale: 'Record review expired', conflict: 'Conflicting records', missing: 'Verified fact unavailable',
    };
    const reason = customReason
      ?? (session.stage === 'locked' ? 'PIN recovery'
        : failureReasons[session.lastFailure ?? ''] ?? 'Caller requested help');
    if (!session.callbackRequested) {
      const callerId = session.callerId !== undefined
        && db.prepare('SELECT 1 FROM callers WHERE id = ? AND pin_hash = ?')
          .get(session.callerId, session.callerPinHash ?? '') ? session.callerId : null;
      const caseId = callerId === null ? null
        : links(callerId).find((link) => link.caseId === session.link?.caseId)?.caseId ?? null;
      db.prepare(`
        INSERT INTO callbacks (caller_id, case_id, reason, created_at, status)
        SELECT ?, ?, ?, ?, 'open'
        WHERE NOT EXISTS (
          SELECT 1 FROM callbacks WHERE caller_id IS ? AND case_id IS ? AND reason = ? AND status = 'open'
        )
      `).run(callerId, caseId, reason, nowIso(db), callerId, caseId, reason);
      session.callbackRequested = true;
    }
    if (customReason) return reply(session, prompts.callback, { answered: true, event: 'callback' });
    return logged(session, 'callback', reply(session, prompts.callback, { answered: true, event: 'callback' }));
  }

  function choose(session: Session, link: Link) {
    session.link = link;
    session.stage = 'questions';
    if (session.reminder) return answer(session, 'next_date');
    if (session.phone) {
      const spoken = speakCaseNumber(link.label);
      return reply(session, { text: `मामला ${spoken.hindi}। ${prompts.phoneMenu.text}`, gloss: prompts.phoneMenu.gloss });
    }
    return reply(session, {
      text: `मामला ${link.label} खुल गया। ${prompts.menu.text}`,
      gloss: `Maamla ${link.label} khul gaya. ${prompts.menu.gloss}`,
    });
  }

  function authenticate(session: Session, kind: Kind, value: string) {
    if (kind === 'key' && /^\d$/.test(value)) {
      session.digits += value;
      if (session.digits.length < 4) return reply(session, { text: '', gloss: '' });
      value = session.digits;
    }
    session.digits = '';
    const pin = parsePin(value);
    if (!pin) return askAgain(session, prompts.shortPin);
    session.unheard = 0;
    const previous = attempts.get(session.lockKey);
    const count = previous && previous.until > Date.now() ? previous.count : 0;
    if (count >= 3) {
      session.stage = 'locked';
      return reply(session, prompts.locked);
    }
    const byPhone = session.phoneHash
      ? db.prepare('SELECT id, pin_hash FROM callers WHERE phone_hash = ? ORDER BY id').all(session.phoneHash) as { id: number; pin_hash: string }[]
      : [];
    const callers = session.reminder
      ? db.prepare('SELECT id, pin_hash FROM callers WHERE id = ?').all(session.reminder.callerId) as typeof byPhone
      : byPhone.length ? byPhone : db.prepare('SELECT id, pin_hash FROM callers ORDER BY id').all() as typeof byPhone;
    const matches = callers.filter((caller) => verifyPin(pin, caller.pin_hash));
    const matched = matches.length === 1 ? matches[0] : undefined;
    if (matched === undefined || (session.reminder && session.reminder.callerId !== matched.id)) {
      const windowMs = session.phoneHash ? 15 * 60_000 : pinWindow;
      attempts.set(session.lockKey, { count: count + 1, until: Date.now() + windowMs });
      if (++session.wrongPins >= 3 || count >= 2) session.stage = 'locked';
      return reply(session, session.stage === 'locked' ? prompts.locked : prompts.wrongPin);
    }
    attempts.delete(session.lockKey);
    session.callerId = matched.id;
    session.callerPinHash = matched.pin_hash;
    if (!speakAllowed(session)) {
      session.stage = 'questions';
      return reply(session, prompts.restricted);
    }
    const authorized = links(matched.id).filter((link) => !session.reminder || session.reminder.caseId === link.caseId);
    if (authorized.length === 0) {
      session.stage = 'questions';
      return reply(session, prompts.restricted);
    }
    if (authorized.length === 1) return choose(session, authorized[0]);
    session.stage = 'pick';
    const cases = authorized.map(({ label }, index) => ({ number: index + 1, label }));
    const text = session.phone
      ? cases.map(({ number, label }) => `${toSpokenHindi(number)} दबाइए, मामला ${speakCaseNumber(label).hindi}`).join('। ')
      : cases.map(({ number, label }) => `${number} दबाइए, मामला ${label}`).join('। ');
    const gloss = cases.map(({ number, label }) => `${number} dabaaiye, maamla ${label}`).join('. ');
    const countLabel = session.phone ? toSpokenHindi(cases.length) : String(cases.length);
    return reply(session, {
      text: `आपके ${countLabel} मामले हैं। ${text}। कौन सा मामला सुनना है?`,
      gloss: `Aapke ${cases.length} maamle hain. ${gloss}. Kaunsa maamla sunna hai?`,
    }, { cases });
  }

  function askAgain(session: Session, firstPrompt = prompts.unsure) {
    session.unheard += 1;
    if (session.unheard >= 3) {
      callback(session, 'Repeated unheard speech');
      session.stage = 'ended';
      return reply(session, {
        text: 'आपकी मदद का अनुरोध दर्ज हो गया है। स्वयंसेवक आपसे संपर्क करेंगे। धन्यवाद, कॉल समाप्त हो गई है।',
        gloss: 'Aapki madad ka anurodh darj ho gaya hai. Swayamsevak aapse sampark karenge. Dhanyavaad, call samaapt ho gayi hai.',
      }, { intent: 'callback', answered: true, event: 'callback' });
    }
    if (session.unheard === 2) {
      const fallback = session.stage === 'pin' ? prompts.pinKeys : session.phone ? prompts.phoneMenu : prompts.keys;
      return reply(session, fallback, { intent: 'unknown' });
    }
    return reply(session, firstPrompt, { intent: 'unknown' });
  }

  function adviceTurn(session: Session) {
    const basePrompt = session.phone ? phoneAdvice : prompts.advice;
    if (!speakAllowed(session)) return logged(session, 'advice', reply(session, basePrompt, { answered: false }));
    const row = db.prepare('SELECT lawyer_contact FROM callers WHERE id = ?').get(session.callerId!) as { lawyer_contact: string | null } | undefined;
    const contact = row?.lawyer_contact?.trim();
    if (!contact || session.phone) return logged(session, 'advice', reply(session, basePrompt, { answered: false }));
    return logged(session, 'advice', reply(session, {
      text: `मैं सत्यापित रिकॉर्ड पढ़ सकती हूँ। कानूनी सलाह या नतीजे के लिए अपने वकील से पूछिए। मुफ़्त कानूनी सहायता के लिए 15100 पर कॉल कीजिए, या 8 दबाइए, मैं जोड़ देती हूँ। (${contact})`,
      gloss: `Main satyaapit record padh sakti hoon. Kaanooni salaah ya nateeje ke liye apne vakil se poochhiye. Muft kaanooni sahayata ke liye 15100 par call kijiye, ya 8 dabaaiye, main jod deti hoon. (${contact})`,
    }, { answered: false }));
  }

  function resolveIntent(session: Session, intent: Intent, rawValue = '') {
    if (intent === 'callback') return callback(session);
    if (intent === 'safety_money') return logged(session, 'safety_money', reply(session, prompts.safetyMoney, { answered: true }));
    if (intent === 'safety_threat') {
      const prompt = session.phone ? phoneSafetyThreat : prompts.safetyThreat;
      return logged(session, 'safety_threat', reply(session, prompt, { answered: true }));
    }
    if (intent === 'legal_aid') {
      if (session.phone) {
        const legalAidDial = legalAidDestination();
        if (legalAidDial) {
          return logged(session, 'legal_aid', reply(session, legalAidConnect,
            { answered: true, dialNumber: legalAidDial, event: 'transfer_15100' }));
        }
        return logged(session, 'legal_aid', reply(session, legalAidDirect,
          { answered: true, pace: 0.85, event: 'transfer_15100' }));
      }
      return logged(session, 'legal_aid', reply(session, prompts.legalAid, {
        answered: true, dialNumber: '15100', event: 'transfer_15100',
      }));
    }
    if (intent === 'glossary') {
      const entry = lookupGlossaryTerm(rawValue);
      if (!entry) return logged(session, 'glossary', reply(session, prompts.glossaryUnknown, { answered: false }));
      return logged(session, 'glossary', reply(session, { text: entry.hindi, gloss: entry.gloss }, { answered: true }));
    }
    if (intent === 'menu' || intent === 'affirm') {
      return logged(session, intent, reply(session, session.phone ? prompts.phoneMenu : prompts.menu, { answered: true }));
    }
    if (intent === 'slower') {
      const target = session.lastIntent;
      if (target) {
        const link = links(session.callerId!).find((item) => item.caseId === session.link?.caseId);
        if (!speakAllowed(session) || !link) return reply(session, prompts.restricted);
        if (link.scope === 'next_date' && target !== 'next_date') {
          return logged(session, 'slower', reply(session, prompts.limited, { answered: false, pace: 0.75 }));
        }
        const short = buildShortAnswer(db, { caseId: link.caseId, role: link.role, scope: link.scope, intent: target, phone: session.phone });
        return logged(session, 'slower', reply(session, short, {
          answered: short.answered, source: short.source, pace: 0.75,
        }));
      }
      return logged(session, 'slower', reply(session, {
        text: `ठीक है, मैं धीरे बोलती हूँ। ${session.phone ? prompts.phoneMenu.text : prompts.menu.text}`,
        gloss: `Theek hai, main dheere bolti hoon. ${prompts.menu.gloss}`,
      }, { answered: true, pace: 0.75 }));
    }
    if (intent === 'summary') return answer(session, 'summary');
    if (intent === 'court_info') return answer(session, 'court_info');
    if (intent === 'repeat') {
      return session.lastIntent ? answer(session, session.lastIntent, true)
        : logged(session, 'repeat', reply(session, session.phone ? prompts.phoneMenu : prompts.menu));
    }
    if (intent === 'advice') return adviceTurn(session);
    if (isQuestion(intent)) return answer(session, intent);
    const turn = askAgain(session);
    return logged(session, turn.intent ?? 'unknown', turn);
  }

  function input(
    line: string, id: string, kind: Kind, value: string,
    confidence?: number, overrideIntent?: Intent, startedAt = performance.now(), alternatives?: string[],
  ): Turn {
    const session = loadSession(line, id);
    if (!session || session.line !== line || Date.now() - session.touched > expiry) {
      throw new CallError(404, 'This call has expired. Start a new call.');
    }
    session.touched = Date.now();
    session.usedFallback = overrideIntent !== undefined;
    session.inputStarted = startedAt;
    const altList = Array.isArray(alternatives) ? alternatives : [];
    let resolvedValue = value;
    let resolvedIntent: Intent = overrideIntent ?? (kind === 'key' ? questions[value] ?? 'unknown' : detectIntent(value));
    if (kind !== 'key' && !overrideIntent) {
      if (session.stage === 'pin' && !parsePin(value)) {
        const altPin = altList.find((alt) => parsePin(alt));
        if (altPin) resolvedValue = altPin;
      } else if (session.stage === 'pick' && parseCaseChoice(value) === null) {
        const altPick = altList.find((alt) => parseCaseChoice(alt) !== null);
        if (altPick) resolvedValue = altPick;
      } else if (resolvedIntent === 'unknown') {
        for (const alt of altList) {
          const altIntent = detectIntent(alt);
          if (altIntent !== 'unknown') {
            resolvedIntent = altIntent;
            resolvedValue = alt;
            break;
          }
        }
      }
    }
    session.askedJudgmentDate = (kind === 'speech' || kind === 'text')
      && /(?:faisla|फैसला|फ़ैसला|judg?ment|verdict)/iu.test(resolvedValue);
    if (session.phone && session.stage === 'questions' && session.lastIntent) {
      if (kind === 'key' && value === '2' && session.more) {
        session.page = (session.page ?? 0) + 1;
        return answer(session, session.lastIntent, false, true);
      }
      if ((kind === 'key' && value === '6') || /^(?:source|source date|kab jaancha|कब ज[ााँ]*चा|स्रोत)[?। ]*$/iu.test(value.trim())) {
        const link = session.link;
        if (link && speakAllowed(session) && links(session.callerId!).some((item) => item.caseId === link.caseId)) {
          const options = { caseId: link.caseId, role: link.role, scope: link.scope, phone: session.phone };
          const source = session.lastIntent === 'summary' ? buildSummaryAnswer(db, options).source
            : session.lastIntent === 'court_info' ? undefined
            : buildAnswer(db, { ...options, intent: session.lastIntent }).source;
          if (source) {
            const date = describeDate(source.date);
            const checked = describeDate(indiaDate(source.verifiedAt));
            return reply(session, {
              text: `रिकॉर्ड ${spokenHindiDate(source.date)} का है। इसे ${spokenHindiDate(indiaDate(source.verifiedAt))} को जाँचा गया।`,
              gloss: `Record ${date.latin} ka hai. Ise ${checked.latin} ko jaancha gaya.`,
            });
          }
        }
        return reply(session, prompts.unsure);
      }
    }
    if (session.stage === 'ended') return reply(session, prompts.ended);
    const intent = resolvedIntent;
    if (kind === 'end' || (kind === 'key' && value === '#') || intent === 'end') {
      session.stage = 'ended';
      session.digits = '';
      return logged(session, 'end', reply(session, prompts.ended, { answered: true }));
    }
    if (kind === 'silence') {
      session.silences += 1;
      return askAgain(session);
    }
    session.silences = 0;
    if (intent === 'safety_money' || intent === 'safety_threat' || intent === 'legal_aid') {
      session.unheard = 0;
      return resolveIntent(session, intent, resolvedValue);
    }
    if (session.stage === 'locked') return intent === 'callback' ? callback(session) : reply(session, prompts.locked);

    const uncertain = kind === 'speech' && confidence !== undefined && confidence < 0.55;
    if (session.stage === 'pin') {
      if (uncertain) return askAgain(session);
      if (kind !== 'key' && intent === 'callback') return callback(session);
      return authenticate(session, kind, resolvedValue);
    }

    const confirmation = session.confirmation;
    session.confirmation = undefined;
    const agreed = /^(?:yes|haan|han|ha|ह[ाँां]+|जी\s*हाँ|हाँ\s*जी|sahi|सही)[.!?।]*$/i.test(resolvedValue.trim());
    const denied = /^(?:no|nahi|nahin|नहीं|नही)[.!?।]*$/i.test(resolvedValue.trim());
    if (confirmation && (uncertain || denied)) return askAgain(session);

    if (session.stage === 'pick') {
      if (intent === 'callback') return callback(session);
      if (!speakAllowed(session)) return reply(session, prompts.restricted);
      const choice = confirmation?.type === 'case' && agreed ? confirmation.choice : parseCaseChoice(resolvedValue);
      const authorized = links(session.callerId!).filter((item) => !session.reminder || session.reminder.caseId === item.caseId);
      const link = choice === null ? undefined : authorized[choice - 1];
      if (!link) return askAgain(session);
      if (uncertain) {
        if (session.unheard >= 1) return askAgain(session);
        session.unheard++;
        session.confirmation = { type: 'case', choice: choice! };
        return reply(session, { text: `मामला नंबर ${choice} कहा था?`, gloss: `Maamla number ${choice} kaha tha?` });
      }
      session.unheard = 0;
      return choose(session, link);
    }

    const picked = confirmation?.type === 'intent' && agreed ? confirmation.intent : intent;
    if (uncertain) {
      const label = confirmationLabels[picked];
      if (!label) return askAgain(session);
      if (session.unheard >= 1) return askAgain(session);
      session.unheard++;
      session.confirmation = { type: 'intent', intent: picked };
      return reply(session, { text: `क्या आपने “${label.text}” पूछा?`, gloss: `Kya aapne “${label.gloss}” poochha?` });
    }
    if (picked !== 'unknown') session.unheard = 0;
    return resolveIntent(session, picked, resolvedValue);
  }

  return {
    start, input,
    reset() {
      sessions.clear();
      attempts.clear();
      incoming.length = 0;
      db.prepare('DELETE FROM call_sessions').run();
    },
    enqueue(reminders: Reminder[]) { incoming.unshift(...reminders.sort((a, b) => b.id - a.id)); },
    hasIncoming() { cleanIncoming(); return incoming.length > 0; },
    recordTurnTimings(turn: Turn, { sttMs = null, logicMs, ttsMs, totalMs }: {
      sttMs?: number | null; logicMs: number; ttsMs: number; totalMs: number;
    }) {
      const id = turnLogs.get(turn);
      if (id !== undefined) {
        db.prepare('UPDATE call_log SET stt_ms = ?, logic_ms = ?, tts_ms = ?, latency_ms = ? WHERE id = ?')
          .run(sttMs, logicMs, ttsMs, totalMs, id);
      } else {
        db.prepare(`INSERT INTO call_log (session_id, intent, answered, ts, stt_ms, logic_ms, tts_ms, latency_ms)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(turn.sessionId, turn.intent ?? 'flow', Number(!!turn.answered), nowIso(db), sttMs, logicMs, ttsMs, totalMs);
      }
    },
    allowProvider(id: string, line: string, text?: string) {
      const session = loadSession(line, id);
      if (!session || session.line !== line || Date.now() - session.touched >= expiry) return false;
      if (text !== undefined) return session.lastText === text && (session.stage !== 'questions' || speakAllowed(session));
      return session.stage === 'questions' && speakAllowed(session);
    },
  };
}

export type CallService = ReturnType<typeof createCallService>;
