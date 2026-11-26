import { randomUUID } from 'node:crypto';
import { buildAnswer, buildCourtInfoAnswer, buildSummaryAnswer, getVerifiedNextDate } from './answers.js';
import type { AnswerIntent } from './answers.js';
import { nowIso, verifyPin } from './db.js';
import type { Db, Role } from './db.js';
import { detectIntent } from './intents.js';
import type { Intent } from './intents.js';
import { parseCaseChoice, parsePin } from './numbers.js';

type Stage = 'pin' | 'pick' | 'questions' | 'locked' | 'ended';
type Kind = 'speech' | 'text' | 'key' | 'silence' | 'end';
type Link = { caseId: number; label: string; court: string; role: Role; scope: 'full' | 'next_date' };
type Reminder = { id: number; callerId: number; caseId: number };
type Prompt = { text: string; gloss: string };
type Confirmation = { type: 'case'; choice: number } | { type: 'intent'; intent: Intent };

interface Session {
  id: string;
  line: string;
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
  source?: ReturnType<typeof buildAnswer>['source'];
  cases?: { number: number; label: string }[];
  event?: 'reminder' | 'callback' | 'missed_call';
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
  reminder: {
    text: 'नमस्ते। यह तारीख़ की याद दिलाने वाली कॉल है। जानकारी सुनने के लिए अपना चार अंक का पिन बोलिए या कीपैड पर दबाइए।',
    gloss: 'Namaste. Yeh Tareekh ki yaad dilaane waali call hai. Jaankari sunne ke liye apna chaar ank ka PIN boliye ya keypad par dabaiye.',
  },
  menu: {
    text: 'आप अगली तारीख़, पिछले आदेश, काग़ज़ों या हाज़िरी के बारे में पूछ सकते हैं।',
    gloss: 'Aap agli tareekh, pichhle aadesh, kaagazon ya haaziri ke baare mein poochh sakte hain.',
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
    text: 'मैं सत्यापित रिकॉर्ड पढ़ सकती हूँ। कानूनी सलाह या नतीजे के लिए अपने वकील से पूछिए। स्वयंसेवक से बात करने के लिए शून्य दबाइए।',
    gloss: 'Main satyaapit record padh sakti hoon. Kaanooni salaah ya nateeje ke liye apne vakil se poochhiye. Swayamsevak se baat karne ke liye zero dabaaiye.',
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

const questions: Record<string, Intent> = {
  '1': 'next_date', '2': 'last_order', '3': 'documents', '4': 'attendance', '5': 'summary',
  '9': 'repeat', '0': 'callback', '#': 'end',
};
const confirmationLabels: Partial<Record<Intent, Prompt>> = {
  next_date: { text: 'अगली तारीख़', gloss: 'Agli tareekh' },
  last_order: { text: 'पिछला आदेश', gloss: 'Pichhla aadesh' },
  documents: { text: 'ज़रूरी काग़ज़', gloss: 'Zaroori kaagaz' },
  attendance: { text: 'ख़ुद हाज़िर होने की बात', gloss: 'Khud haazir hone ki baat' },
  summary: { text: 'पूरी जानकारी', gloss: 'Poori jaankari' },
  court_info: { text: 'अदालत की जानकारी', gloss: 'Adaalat ki jaankari' },
};

function isQuestion(intent: Intent): intent is AnswerIntent {
  return intent === 'next_date' || intent === 'last_order' || intent === 'documents' || intent === 'attendance';
}

class CallError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
  }
}

export function createCallService(db: Db) {
  const sessions = new Map<string, Session>();
  const attempts = new Map<string, { count: number; until: number }>();
  const incoming: Reminder[] = [];
  const expiry = 25 * 60_000;
  const pinWindow = 60_000;

  function reply(session: Session, prompt: Prompt, extra: Partial<Turn> = {}): Turn {
    session.lastText = prompt.text;
    const caseContext = session.stage === 'questions' && session.link ? { caseLabel: session.link.label, court: session.link.court } : {};
    return { sessionId: session.id, stage: session.stage, text: prompt.text, gloss: prompt.gloss, ...caseContext, ...extra };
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

  function start(line: string, options: boolean | { reminder?: boolean; missedCall?: boolean } = false) {
    const reminder = typeof options === 'boolean' ? options : Boolean(options.reminder);
    const missedCall = typeof options === 'object' && Boolean(options.missedCall) && !reminder;
    const now = Date.now();
    for (const [id, previous] of sessions) {
      if (now - previous.touched > expiry) sessions.delete(id);
    }
    for (const [key, attempt] of attempts) {
      if (attempt.until <= now) attempts.delete(key);
    }
    if (sessions.size >= 1000) throw new CallError(503, 'The call simulator is busy. Please try again.');
    cleanIncoming();
    const locked = (attempts.get(line)?.count ?? 0) >= 3;
    const selected = reminder && !locked ? incoming.shift() : undefined;
    if (reminder && !locked && !selected) throw new CallError(404, 'There is no pending reminder.');
    const session: Session = {
      id: randomUUID(), line, stage: locked ? 'locked' : 'pin', digits: '', wrongPins: 0,
      unheard: 0, silences: 0, touched: now, reminder: selected,
    };
    sessions.set(session.id, session);
    return reply(
      session,
      session.stage === 'locked' ? prompts.locked : selected ? prompts.reminder : missedCall ? prompts.missedCall : prompts.welcome,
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

  function answer(session: Session, intent: AnswerIntent | 'summary' | 'court_info', repeat = false): Turn {
    const link = links(session.callerId!).find((item) => item.caseId === session.link?.caseId);
    if (!speakAllowed(session) || !link) return reply(session, prompts.restricted);
    if (link.scope === 'next_date' && intent !== 'next_date') {
      return logged(session, repeat ? 'repeat' : intent, reply(session, prompts.limited, { answered: false }));
    }
    session.lastIntent = intent;
    const result = intent === 'summary'
      ? buildSummaryAnswer(db, { caseId: link.caseId, role: link.role, scope: link.scope })
      : intent === 'court_info'
        ? buildCourtInfoAnswer(db, link.caseId, link.scope)
        : buildAnswer(db, { caseId: link.caseId, role: link.role, scope: link.scope, intent });
    session.lastFailure = result.reason;
    return logged(session, repeat ? 'repeat' : intent, reply(session, result, {
      answered: result.answered, source: result.source,
    }));
  }

  function logged(session: Session, intent: Intent, turn: Turn) {
    db.prepare('INSERT INTO call_log (session_id, intent, answered, needed_repeat, ts) VALUES (?, ?, ?, ?, ?)')
      .run(session.id, intent, Number(turn.answered ?? false), Number(intent === 'repeat'), nowIso(db));
    return { ...turn, intent };
  }

  function callback(session: Session) {
    const failureReasons: Record<string, string> = {
      stale: 'Record review expired', conflict: 'Conflicting records', missing: 'Verified fact unavailable',
    };
    const reason = session.stage === 'locked' ? 'PIN recovery'
      : failureReasons[session.lastFailure ?? ''] ?? 'Caller requested help';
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
    return logged(session, 'callback', reply(session, prompts.callback, { answered: true, event: 'callback' }));
  }

  function choose(session: Session, link: Link) {
    session.link = link;
    session.stage = 'questions';
    if (session.reminder) return answer(session, 'next_date');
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
    if (!pin) return reply(session, prompts.shortPin);
    const previous = attempts.get(session.line);
    const count = previous && previous.until > Date.now() ? previous.count : 0;
    if (count >= 3) {
      session.stage = 'locked';
      return reply(session, prompts.locked);
    }
    const callers = db.prepare('SELECT id, pin_hash FROM callers ORDER BY id').all() as {
      id: number; pin_hash: string;
    }[];
    let matched: typeof callers[number] | undefined;
    for (const caller of callers) {
      if (verifyPin(pin, caller.pin_hash)) matched = caller;
    }
    if (matched === undefined || (session.reminder && session.reminder.callerId !== matched.id)) {
      attempts.set(session.line, { count: count + 1, until: Date.now() + pinWindow });
      if (++session.wrongPins >= 3 || count >= 2) session.stage = 'locked';
      return reply(session, session.stage === 'locked' ? prompts.locked : prompts.wrongPin);
    }
    attempts.delete(session.line);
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
    const text = cases.map(({ number, label }) => `${number} दबाइए, मामला ${label}`).join('। ');
    const gloss = cases.map(({ number, label }) => `${number} dabaaiye, maamla ${label}`).join('. ');
    return reply(session, {
      text: `आपके ${cases.length} मामले हैं। ${text}। कौन सा मामला सुनना है?`,
      gloss: `Aapke ${cases.length} maamle hain. ${gloss}. Kaunsa maamla sunna hai?`,
    }, { cases });
  }

  function askAgain(session: Session) {
    const fallback = session.stage === 'pin' ? prompts.pinKeys : prompts.keys;
    return reply(session, ++session.unheard >= 2 ? fallback : prompts.unsure, { intent: 'unknown' });
  }

  function adviceTurn(session: Session) {
    if (!speakAllowed(session)) return logged(session, 'advice', reply(session, prompts.advice, { answered: false }));
    const row = db.prepare('SELECT lawyer_contact FROM callers WHERE id = ?').get(session.callerId!) as { lawyer_contact: string | null } | undefined;
    const contact = row?.lawyer_contact?.trim();
    if (!contact) return logged(session, 'advice', reply(session, prompts.advice, { answered: false }));
    return logged(session, 'advice', reply(session, {
      text: `मैं सत्यापित रिकॉर्ड पढ़ सकती हूँ। कानूनी सलाह या नतीजे के लिए अपने वकील से पूछिए। आपका दर्ज कानूनी सहायता संपर्क: ${contact}। स्वयंसेवक से बात करने के लिए शून्य दबाइए।`,
      gloss: `Main satyaapit record padh sakti hoon. Kaanooni salaah ya nateeje ke liye apne vakil se poochhiye. Aapka darj kaanooni sahayata sampark: ${contact}. Swayamsevak se baat karne ke liye zero dabaaiye.`,
    }, { answered: false }));
  }

  function resolveIntent(session: Session, intent: Intent) {
    if (intent === 'callback') return callback(session);
    if (intent === 'menu') return logged(session, 'menu', reply(session, prompts.menu, { answered: true }));
    if (intent === 'slower') {
      const target = session.lastIntent;
      if (target) {
        const turn = answer(session, target, true);
        return { ...turn, intent: 'slower' as const, pace: 0.75 };
      }
      return logged(session, 'slower', reply(session, {
        text: `ठीक है, मैं धीरे बोलती हूँ। ${prompts.menu.text}`,
        gloss: `Theek hai, main dheere bolti hoon. ${prompts.menu.gloss}`,
      }, { answered: true, pace: 0.75 }));
    }
    if (intent === 'summary') return answer(session, 'summary');
    if (intent === 'court_info') return answer(session, 'court_info');
    if (intent === 'repeat') {
      return session.lastIntent ? answer(session, session.lastIntent, true)
        : logged(session, 'repeat', reply(session, prompts.menu));
    }
    if (intent === 'advice') return adviceTurn(session);
    if (isQuestion(intent)) return answer(session, intent);
    return logged(session, 'unknown', askAgain(session));
  }

  function input(line: string, id: string, kind: Kind, value: string, confidence?: number): Turn {
    const session = sessions.get(id);
    if (!session || session.line !== line || Date.now() - session.touched > expiry) {
      throw new CallError(404, 'This call has expired. Start a new call.');
    }
    session.touched = Date.now();
    if (session.stage === 'ended') return reply(session, prompts.ended);
    const intent = kind === 'key' ? questions[value] ?? 'unknown' : detectIntent(value);
    if (kind === 'end' || (kind === 'key' && value === '#') || intent === 'end') {
      session.stage = 'ended';
      session.digits = '';
      return logged(session, 'end', reply(session, prompts.ended, { answered: true }));
    }
    if (kind === 'silence') return reply(session, ++session.silences === 1 ? prompts.unsure
      : session.stage === 'pin' ? prompts.pinKeys : prompts.keys);
    session.silences = 0;
    if (session.stage === 'locked') return intent === 'callback' ? callback(session) : reply(session, prompts.locked);

    const uncertain = kind === 'speech' && confidence !== undefined && confidence < 0.55;
    if (session.stage === 'pin') {
      if (uncertain) return askAgain(session);
      if (kind !== 'key' && intent === 'callback') return callback(session);
      session.unheard = 0;
      return authenticate(session, kind, value);
    }

    const confirmation = session.confirmation;
    session.confirmation = undefined;
    const agreed = /^(?:yes|haan|han|ha|ह[ाँां]+|हाँ जी|sahi|सही)[.!?।]*$/i.test(value.trim());
    const denied = /^(?:no|nahi|nahin|नहीं|नही)[.!?।]*$/i.test(value.trim());
    if (confirmation && (uncertain || denied)) return askAgain(session);

    if (session.stage === 'pick') {
      if (intent === 'callback') return callback(session);
      if (!speakAllowed(session)) return reply(session, prompts.restricted);
      const choice = confirmation?.type === 'case' && agreed ? confirmation.choice : parseCaseChoice(value);
      const authorized = links(session.callerId!).filter((item) => !session.reminder || session.reminder.caseId === item.caseId);
      const link = choice === null ? undefined : authorized[choice - 1];
      if (!link) return askAgain(session);
      if (uncertain) {
        if (session.unheard++ >= 1) return reply(session, prompts.keys);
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
      if (session.unheard++ >= 1) return reply(session, prompts.keys);
      session.confirmation = { type: 'intent', intent: picked };
      return reply(session, { text: `क्या आपने “${label.text}” पूछा?`, gloss: `Kya aapne “${label.gloss}” poochha?` });
    }
    if (picked !== 'unknown') session.unheard = 0;
    return resolveIntent(session, picked);
  }

  return {
    start, input,
    enqueue(reminders: Reminder[]) { incoming.unshift(...reminders.sort((a, b) => b.id - a.id)); },
    hasIncoming() { cleanIncoming(); return incoming.length > 0; },
    allowProvider(id: string, line: string, text?: string) {
      const session = sessions.get(id);
      if (!session || session.line !== line || Date.now() - session.touched >= expiry) return false;
      if (text !== undefined) return session.lastText === text && (session.stage !== 'questions' || speakAllowed(session));
      return session.stage === 'questions' && speakAllowed(session);
    },
  };
}

export type CallService = ReturnType<typeof createCallService>;
