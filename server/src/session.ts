import { randomUUID } from 'node:crypto';
import { caseEvidence, buildAnswer, buildCourtInfoAnswer, buildShortAnswer, buildSummaryAnswer, getVerifiedNextDate } from './answers.js';
import type { AnswerIntent } from './answers.js';
import { describeDate, indiaDate } from './dates.js';
import { nowIso, verifyPin } from './db.js';
import type { Db, Role } from './db.js';
import { lookupGlossaryTerm } from './glossary.js';
import { detectIntent } from './intents.js';
import type { Intent } from './intents.js';
import { maskSensitiveNumbers, parseCaseChoice, parsePin, phoneSafeHindi, speakCaseNumber, spokenHindiDate, toSpokenHindi } from './numbers.js';
import { canRouteOpenQuestion, localOpenQuestion, type Topic } from './open-question.js';
import { generateCaseReply, groqConfigured, type CaseExchange } from './groq.js';
import { legalAidDestination } from './telephony.js';

type Stage = 'language' | 'pin' | 'pick' | 'questions' | 'locked' | 'ended';
type Kind = 'speech' | 'text' | 'key' | 'silence' | 'end';
type Link = { caseId: number; label: string; court: string; role: Role; scope: 'full' | 'next_date' };
type Reminder = { id: number; callerId: number; caseId: number };
type Language = 'hi' | 'en' | 'kn' | 'te';
type Prompt = { text: string; gloss: string; english?: string; kannada?: string; telugu?: string };
type Confirmation = { type: 'case'; choice: number } | { type: 'intent'; intent: Intent };

export type CallbackTurn = { role: 'caller' | 'ai'; text: string; intent?: Intent };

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
  language?: Language;
  dialect?: 'hi' | 'awadhi';
  chooseLanguage?: boolean;
  digits: string;
  wrongPins: number;
  unheard: number;
  clarified?: boolean;
  silences: number;
  touched: number;
  confirmation?: Confirmation;
  pendingAction?: 'callback' | 'confirm_date';
  callerId?: number;
  callerPinHash?: string;
  link?: Link;
  reminder?: Reminder;
  lastIntent?: AnswerIntent | 'summary' | 'court_info';
  askedJudgmentDate?: boolean;
  lastText?: string;
  lastFailure?: string;
  callbackRequested?: boolean;
  confirmedCaseId?: number;
}

interface Turn extends Prompt {
  sessionId: string;
  language: Language;
  stage: Stage;
  intent?: Intent;
  answered?: boolean;
  confirmableDate?: boolean;
  dateConfirmed?: boolean;
  pace?: number;
  caseLabel?: string;
  court?: string;
  hearingDate?: string;
  dialNumber?: string;
  source?: ReturnType<typeof buildAnswer>['source'];
  cases?: { number: number; label: string }[];
  event?: 'reminder' | 'callback' | 'missed_call' | 'transfer_15100';
}

const languagePrompt = {
  text: 'हिंदी में जवाब सुनने के लिए एक दबाइए। अंग्रेज़ी के लिए दो दबाइए।',
  gloss: 'Hindi replies: press 1. English replies: press 2.',
};

function allowedReplyLanguages(): Set<Language> {
  const raw = (process.env.REPLY_LANGUAGES || 'hi,en').toLowerCase().split(',').map((s) => s.trim());
  const set = new Set<Language>();
  if (raw.includes('hi')) set.add('hi');
  if (raw.includes('en')) set.add('en');
  if (raw.includes('kn')) set.add('kn');
  if (raw.includes('te')) set.add('te');
  if (!set.size) set.add('hi');
  return set;
}

function parseLanguage(value: string): Language | undefined {
  const choice = value.trim().normalize('NFC').replace(/[.!?।]+$/u, '').replace(/\u093c/g, '');
  if (/^(?:1|१|one|ek|एक|hindi|हिंदी|हिन्दी)$/iu.test(choice)) return 'hi';
  if (/^(?:2|२|two|do|दो|english|इंग्लिश|अंग्रेजी)$/iu.test(choice)) return 'en';
  if (/^(?:3|३|three|teen|तीन|kannada|ಕನ್ನಡ|कन्नड़|कन्नड)$/iu.test(choice)) return 'kn';
  if (/^(?:4|४|four|chaar|char|चार|telugu|తెలుగు|तेलुगु|तेलुगू)$/iu.test(choice)) return 'te';
}

function parseLanguageSwitch(value: string): Language | undefined {
  const choice = value.trim().normalize('NFC').replace(/[.!?।]+$/u, '').replace(/\u093c/g, '');
  if (/^(?:(?:speak|reply|talk|switch)?\s*(?:in|to)?\s*)?(?:english|इंग्लिश|अंग्रेजी)(?:\s+(?:please|mein|में|में बोलो|में बोलिए|बोलिए|बोलो))?$/iu.test(choice)) return 'en';
  if (/^(?:(?:speak|reply|talk|switch)?\s*(?:in|to)?\s*)?(?:hindi|हिंदी|हिन्दी)(?:\s+(?:please|mein|में|में बोलो|में बोलिए|बोलिए|बोलो))?$/iu.test(choice)) return 'hi';
  if (/^(?:(?:speak|reply|talk|switch)?\s*(?:in|to)?\s*)?(?:kannada|ಕನ್ನಡ|कन्नड़|कन्नड)$/iu.test(choice)) return 'kn';
  if (/^(?:(?:speak|reply|talk|switch)?\s*(?:in|to)?\s*)?(?:telugu|తెలుగు|तेलुगु|तेलुगू)$/iu.test(choice)) return 'te';
}

/** Checks whether input requests switching to a configured reply language. */
export function isAllowedLanguageSwitch(value: string): boolean {
  const switched = parseLanguageSwitch(value);
  return Boolean(switched && allowedReplyLanguages().has(switched));
}

function isAwadhiPhrase(value: string): boolean {
  const normalized = value.normalize('NFC').toLowerCase().replace(/\u093c/gu, '');
  return /(?:हमका|हमरे|हमार|कागद|जाय\s*का|लाए\s*का|लइके|लागी|लागल|भयल|भईल|कहिस|कहिन|पिछलका|बतावा|कवन|कउन|नाहीं|के\s*परी|का\s*बा|होखे|hamka|humka|hamar|kagad|kaagad|jaay\s*ka|laye\s*ka|laave|bhayil|bhayal|kahis|batawa|kavan|pichhlaka)/iu.test(normalized);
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
    english: "Ask about your next hearing, the last order, documents, or attendance. You can also ask a question in your own words.",
    kannada: "ಮುಂದಿನ ವಿಚಾರಣೆ ದಿನಾಂಕ, ಹಿಂದಿನ ಆದೇಶ, ದಾಖಲೆಗಳು ಅಥವಾ ಹಾಜರಾತಿ ಬಗ್ಗೆ ಕೇಳಿ. ನಿಮ್ಮದೇ ಮಾತುಗಳಲ್ಲಿ ಪ್ರಶ್ನೆ ಕೇಳಬಹುದು.",
    telugu: "తదుపరి విచారణ తేదీ, క్రితం ఆదేశం, పత్రాలు లేదా హాజరు గురించి అడగండి. మీ స్వంత మాటల్లో కూడా ప్రశ్న అడగవచ్చు.",
    text: 'आप अगली तारीख़, पिछले आदेश, काग़ज़ों या हाज़िरी के बारे में पूछ सकते हैं।',
    gloss: 'Aap agli tareekh, pichhle aadesh, kaagazon ya haaziri ke baare mein poochh sakte hain.',
  },
  phoneMenu: {
    english: "Ask a case question, or press one for the date, two for the last order, three for documents, four for attendance, five for a summary, six for the source, eight for legal aid, or nine to repeat.",
    kannada: "ದಿನಾಂಕಕ್ಕೆ 1, ಹಿಂದಿನ ಆದೇಶಕ್ಕೆ 2, ದಾಖಲೆಗಳಿಗೆ 3, ಹಾಜರಾತಿಗೆ 4, ಸಾರಾಂಶಕ್ಕೆ 5, ಮೂಲಕ್ಕೆ 6, ಕಾನೂನು ಸಹಾಯಕ್ಕೆ 8, ಪುನಃ ಕೇಳಲು 9 ಒತ್ತಿರಿ.",
    telugu: "తేదీ కోసం 1, క్రితం ఆదేశం 2, పత్రాలు 3, హాజరు 4, సారాంశం 5, మూలం 6, న్యాయ సహాయం 8, మళ్ళీ వినడానికి 9 నొక్కండి.",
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
    english: "This phone is not authorised to hear the case record. Press zero for volunteer help.",
    kannada: "ಈ ಫೋನ್ ಸಂಖ್ಯೆಗೆ ಪ್ರಕರಣದ ಮಾಹಿತಿ ಕೇಳಲು ಅನುಮತಿ ಇಲ್ಲ. ಸಹಾಯಕ್ಕಾಗಿ ಸೊನ್ನೆ ಒತ್ತಿರಿ.",
    telugu: "ఈ ఫోన్ నంబరుకు కేసు వివరాలు వినడానికి అనుమతి లేదు. సహాయం కోసం సున్నా నొక్కండి.",
    text: 'इस फ़ोन पर यह जानकारी बोलने की अनुमति नहीं है। स्वयंसेवक से बात करने के लिए शून्य दबाइए।',
    gloss: 'Is phone par yeh jaankari bolne ki anumati nahin hai. Swayamsevak se baat karne ke liye zero dabaaiye.',
  },
  limited: {
    english: "Your access covers the next hearing date. Press zero to ask a volunteer for help.",
    kannada: "ನಿಮ್ಮ ಅನುಮತಿ ಮುಂದಿನ ವಿಚಾರಣೆ ದಿನಾಂಕಕ್ಕೆ ಮಾತ್ರ ಸೀಮಿತವಾಗಿದೆ. ಹೆಚ್ಚಿನ ಸಹಾಯಕ್ಕೆ ಸೊನ್ನೆ ಒತ್ತಿರಿ.",
    telugu: "మీ అనుమతి తదుపరి విచారణ తేదీకి మాత్రమే పరిమితం. సహాయం కోసం సున్నా నొక్కండి.",
    text: 'आपकी अनुमति में सिर्फ़ अगली तारीख़ शामिल है। और जानकारी के लिए शून्य दबाकर स्वयंसेवक से मदद माँगिए।',
    gloss: 'Aapki anumati mein sirf agli tareekh shaamil hai. Aur jaankari ke liye zero dabaakar swayamsevak se madad maangiye.',
  },
  unsure: {
    english: "I did not hear that clearly. Please try again.",
    kannada: "ನನಗೆ ಸ್ಪಷ್ಟವಾಗಿ ಕೇಳಿಸಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಮತ್ತೊಮ್ಮೆ ಹೇಳಿ.",
    telugu: "నాకు స్పష్టంగా వినిపించలేదు. దయచేసి మళ్ళీ చెప్పండి.",
    text: 'मुझे साफ़ सुनाई नहीं दिया। एक बार फिर कहिए।',
    gloss: 'Mujhe saaf sunaai nahin diya. Ek baar phir kahiye.',
  },
  keys: {
    english: "You can use the keypad. Press zero for volunteer help.",
    kannada: "ನೀವು ಕೀಪ್ಯಾಡ್ ಬಳಸಬಹುದು. ಸ್ವಯಂಸೇವಕರ ಸಹಾಯಕ್ಕೆ ಸೊನ್ನೆ ಒತ್ತಿರಿ.",
    telugu: "మీరు కీప్యాడ్ ఉపయోగించవచ్చు. సహాయం కోసం సున్నా నొక్కండి.",
    text: 'आप कीपैड इस्तेमाल कर सकते हैं। स्वयंसेवक से मदद माँगने के लिए शून्य दबाइए।',
    gloss: 'Aap keypad istemaal kar sakte hain. Swayamsevak se madad maangne ke liye zero dabaaiye.',
  },
  pinKeys: {
    text: 'अपना पूरा पिन कीपैड पर दबाइए। मदद चाहिए तो कॉलबैक बोलिए।',
    gloss: 'Apna poora PIN keypad par dabaaiye. Madad chahiye to callback boliye.',
  },
  advice: {
    english: "I can read the verified record. Ask your lawyer for legal advice or an outcome prediction. For free legal aid, call 15100 or press eight.",
    kannada: "ನಾನು ಪರಿಶೀಲಿಸಿದ ದಾಖಲೆಗಳನ್ನು ಮಾತ್ರ ಓದಬಲ್ಲೆ. ಕಾನೂನು ಸಲಹೆಗಾಗಿ ನಿಮ್ಮ ವಕೀಲರನ್ನು ಕೇಳಿ. ಉಚಿತ ಕಾನೂನು ಸಹಾಯಕ್ಕಾಗಿ 15100 ಗೆ ಕರೆ ಮಾಡಿ ಅಥವಾ 8 ಒತ್ತಿರಿ.",
    telugu: "నేను పరిశీలించిన రికార్డులను మాత్రమే చదవగలను. న్యాయ సలహా కోసం మీ న్యాయవాదిని అడగండి. ఉచిత న్యాయ సహాయానికి 15100 కు కాల్ చేయండి లేదా 8 నొక్కండి.",
    text: 'मैं सत्यापित रिकॉर्ड पढ़ सकती हूँ। कानूनी सलाह या नतीजे के लिए अपने वकील से पूछिए। मुफ़्त कानूनी सहायता के लिए 15100 पर कॉल कीजिए, या 8 दबाइए, मैं जोड़ देती हूँ।',
    gloss: 'Main satyaapit record padh sakti hoon. Kaanooni salaah ya nateeje ke liye apne vakil se poochhiye. Muft kaanooni sahayata ke liye 15100 par call kijiye, ya 8 dabaaiye, main jod deti hoon.',
  },
  legalAid: {
    english: "Call 15100 for free legal aid. I am connecting you now.",
    kannada: "ಉಚಿತ ಕಾನೂನು ಸಹಾಯಕ್ಕಾಗಿ 15100 ಗೆ ಕರೆ ಮಾಡಿ. ನಾನು ಈಗ ಸಂಪರ್ಕಿಸುತ್ತಿದ್ದೇನೆ.",
    telugu: "ఉచిత న్యాయ సహాయం కోసం 15100 కు కాల్ చేయండి. నేను కనెక్ట్ చేస్తున్నాను.",
    text: 'मुफ़्त कानूनी सहायता के लिए 15100 पर कॉल कीजिए। मैं आपको 15100 से जोड़ रही हूँ।',
    gloss: 'Muft kaanooni sahayata ke liye 15100 par call kijiye. Main aapko 15100 se jod rahi hoon.',
  },
  safetyMoney: {
    english: "Tareekh and the court do not ask for money or one-time passwords by phone. Do not share them. Press zero for help.",
    kannada: "ತಾರೀಖ್ ಅಥವಾ ನ್ಯಾಯಾಲಯವು ಫೋನ್ ಮೂಲಕ ಹಣ ಅಥವಾ ಓಟಿಪಿ ಕೇಳುವುದಿಲ್ಲ. ಯಾರಿಗೂ ಹಂಚಿಕೊಳ್ಳಬೇಡಿ. ಸಹಾಯಕ್ಕೆ ಸೊನ್ನೆ ಒತ್ತಿರಿ.",
    telugu: "తారీఖ్ లేదా కోర్టు ఫోన్‌లో డబ్బులు లేదా ఓటీపీ అడగవు. ఎవరికీ ఇవ్వకండి. సహాయం కోసం సున్నా నొక్కండి.",
    text: 'तारीख़ या अदालत कभी फ़ोन पर पैसे या ओटीपी नहीं माँगती। किसी को पैसे या ओटीपी मत दीजिए। मदद के लिए शून्य दबाइए।',
    gloss: 'Tareekh ya court kabhi phone par paise ya OTP nahin maangta. Kisi ko paise ya OTP mat dijiye. Madad ke liye zero dabaaiye.',
  },
  safetyThreat: {
    english: "If you are in danger or being threatened, call 112 now. Press zero for volunteer help.",
    kannada: "ನಿಮಗೆ ಬೆದರಿಕೆ ಅಥವಾ ಅಪಾಯವಿದ್ದರೆ ತಕ್ಷಣ 112 ಗೆ ಕರೆ ಮಾಡಿ. ಸ್ವಯಂಸೇವಕರ ಸಹಾಯಕ್ಕೆ ಸೊನ್ನೆ ಒತ್ತಿರಿ.",
    telugu: "మీకు బెదిరింపు లేదా ప్రమాదం ఉంటే వెంటనే 112 కు కాల్ చేయండి. సహాయం కోసం సున్నా నొక్కండి.",
    text: 'अगर आपको धमकी मिल रही है या खतरा है, तो अभी 112 पर कॉल कीजिए। स्वयंसेवक से बात करने के लिए शून्य दबाइए।',
    gloss: 'Agar aapko dhamki mil rahi hai ya khatra hai, to abhi 112 par call kijiye. Swayamsevak se baat karne ke liye zero dabaaiye.',
  },
  glossaryUnknown: {
    english: "I could not find that term in the glossary. Please repeat it or ask your lawyer.",
    kannada: "ಈ ಪದದ ಅರ್ಥ ಶಬ್ದಕೋಶದಲ್ಲಿ ಸಿಗಲಿಲ್ಲ. ದಯವಿಟ್ಟು ಮತ್ತೊಮ್ಮೆ ಹೇಳಿ ಅಥವಾ ನಿಮ್ಮ ವಕೀಲರನ್ನು ಕೇಳಿ.",
    telugu: "ఈ పదం అర్థం నిఘంటువులో దొరకలేదు. దయచేసి మళ్ళీ చెప్పండి లేదా మీ న్యాయవాదిని అడగండి.",
    text: 'इस शब्द की जानकारी शब्दकोश में नहीं मिली। कृपया शब्द फिर से बोलिए या अपने वकील से पक्का कीजिए।',
    gloss: 'Is shabd ki jaankari shabdkosh mein nahi mili. Kripya shabd phir se boliye ya apne vakil se pakka kijiye.',
  },
  callback: {
    english: "I have recorded your request for volunteer help.",
    kannada: "ಸ್ವಯಂಸೇವಕರ ಸಹಾಯಕ್ಕಾಗಿ ನಿಮ್ಮ ವಿನಂತಿಯನ್ನು ದಾಖಲಿಸಲಾಗಿದೆ.",
    telugu: "స్వయంసేవకుడి సహాయం కోసం మీ అభ్యర్థన నమోదు చేయబడింది.",
    text: 'आपकी मदद का अनुरोध दर्ज हो गया है। स्वयंसेवक इसे देखेंगे।',
    gloss: 'Aapki madad ka anurodh darj ho gaya hai. Swayamsevak ise dekhenge.',
  },
  ended: {
    english: "Thank you. The call has ended.",
    kannada: "ಧನ್ಯವಾದಗಳು. ಕರೆ ಮುಕ್ತಾಯವಾಗಿದೆ.",
    telugu: "ధన్యవాదాలు. కాల్ ముగిసింది.",
    text: 'धन्यवाद। कॉल समाप्त हो गई है।',
    gloss: 'Dhanyavaad. Call samaapt ho gayi hai.',
  },
  dateConfirmed: {
    english: 'Thank you. We recorded that you noted your hearing date. Ask another question or hang up when done.',
    kannada: 'ಧನ್ಯವಾದ. ನೀವು ವಿಚಾರಣಾ ದಿನಾಂಕವನ್ನು ಗುರುತಿಸಿದ್ದೀರಿ ಎಂದು ದಾಖಲಿಸಲಾಗಿದೆ. ಬೇರೆ ಪ್ರಶ್ನೆ ಕೇಳಿ ಅಥವಾ ಕರೆ ಮುಗಿಸಿ.',
    telugu: 'ధన్యవాదాలు. మీరు విచారణ తేదీని గుర్తుంచుకున్నారని నమోదు చేయబడింది. మరో ప్రశ్న అడగండి లేదా కాల్ ముగించండి.',
    text: 'धन्यवाद। हमने दर्ज कर लिया है कि आपने सुनवाई की तारीख़ नोट कर ली है। आप कोई और सवाल पूछ सकते हैं या कॉल बंद करने के लिए हैश दबाइए।',
    gloss: 'Dhanyavaad. Humne darj kar liya hai ki aapne sunwai ki tareekh note kar li hai. Aap koi aur sawaal poochh sakte hain.',
  },
};

const phoneAdvice: Prompt = {
  english: prompts.advice.english,
  text: 'मैं सत्यापित रिकॉर्ड पढ़ सकती हूँ। कानूनी सलाह या नतीजे के लिए अपने वकील से पूछिए। मुफ़्त कानूनी सहायता के लिए, एक पाँच एक शून्य शून्य पर कॉल कीजिए, या आठ दबाइए।',
  gloss: prompts.advice.gloss,
};
const legalAidConnect: Prompt = {
  english: 'I am connecting you to free legal aid.',
  text: 'मुफ़्त कानूनी सहायता के लिए मैं आपकी कॉल जोड़ रही हूँ।',
  gloss: prompts.legalAid.gloss,
};
const legalAidDirect: Prompt = {
  english: 'Call 15100 for free legal aid. You may ask another question.',
  text: 'मुफ़्त कानूनी सहायता के लिए, एक पाँच एक शून्य शून्य, पर कॉल कीजिए। फिर से सुनिए, एक पाँच एक शून्य शून्य। आप आगे कोई भी सवाल पूछ सकते हैं।',
  gloss: 'Muft kaanooni sahayata ke liye ek paanch ek shunya shunya par call kijiye. Phir se suniye, ek paanch ek shunya shunya.',
};
const phoneSafetyThreat: Prompt = {
  english: prompts.safetyThreat.english,
  text: 'अगर आपको धमकी मिल रही है या खतरा है, तो अभी एक एक दो पर कॉल कीजिए। स्वयंसेवक से बात करने के लिए शून्य दबाइए।',
  gloss: prompts.safetyThreat.gloss,
};
export const dialFailurePrompt: Prompt = {
  english: 'I could not connect the call. You can dial 15100 directly or ask another question.',
  text: 'जुड़ नहीं पाया, एक पाँच एक शून्य शून्य पर खुद कॉल कीजिए। आप आगे कोई भी सवाल पूछ सकते हैं।',
  gloss: 'Jud nahi paaya, 15100 par khud call kijiye. Aap aage koi bhi sawaal poochh sakte hain.',
};

const questions: Record<string, Intent> = {
  '1': 'next_date', '2': 'last_order', '3': 'documents', '4': 'attendance', '5': 'summary',
  '7': 'confirm_date', '8': 'legal_aid', '9': 'repeat', '0': 'callback', '#': 'end',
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
  const openTurns = new WeakMap<Session, { question: string; topics: Topic[] }>();
  const generatedTurns = new WeakMap<Session, { history: CaseExchange[]; evidence: string; prompt: Prompt; source: Turn['source'] }>();
  const revisions = new WeakMap<Session, number>();
  const sessionContexts = new Map<string, CallbackTurn[]>();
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

  function appendContext(session: Session, entry: CallbackTurn) {
    const clean = maskSensitiveNumbers(entry.text).trim();
    if (!clean) return;
    const prev = sessionContexts.get(session.id) ?? [];
    sessionContexts.set(session.id, [...prev, { ...entry, text: clean.slice(0, 280) }].slice(-6));
  }

  function reply(session: Session, prompt: Prompt, extra: Partial<Turn> = {}): Turn {
    const localized = session.language === 'en' ? prompt.english
      : session.language === 'kn' ? prompt.kannada
      : session.language === 'te' ? prompt.telugu
      : undefined;
    const spokenText = localized ?? (session.phone && prompt.text ? phoneSafeHindi(prompt.text) : prompt.text);
    session.lastText = spokenText;
    if (session.stage !== 'pin' && extra.event !== 'callback' && spokenText.trim()) {
      appendContext(session, { role: 'ai', text: spokenText, intent: extra.intent });
    }
    saveSession(session);
    const caseContext = session.stage === 'questions' && session.link ? { caseLabel: session.link.label, court: session.link.court } : {};
    return { sessionId: session.id, stage: session.stage, language: session.language ?? 'hi', text: spokenText, gloss: localized ?? prompt.gloss, ...caseContext, ...extra };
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

  function start(line: string, options: boolean | { reminder?: boolean; reminderId?: number; missedCall?: boolean; phoneHash?: string; phone?: boolean; chooseLanguage?: boolean } = false) {
    const reminder = typeof options === 'boolean' ? options : Boolean(options.reminder || options.reminderId);
    const reminderId = typeof options === 'object' ? options.reminderId : undefined;
    const missedCall = typeof options === 'object' && Boolean(options.missedCall) && !reminder;
    const phoneHash = typeof options === 'object' ? options.phoneHash : undefined;
    const lockKey = phoneHash ? `phone:${phoneHash}` : line;
    const now = Date.now();
    for (const [id, previous] of sessions) {
      if (now - previous.touched > expiry) { sessions.delete(id); sessionContexts.delete(id); }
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
      language: 'hi', dialect: 'hi', unheard: 0, silences: 0, touched: now, reminder: selected, chooseLanguage: typeof options === 'object' && options.chooseLanguage,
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
    openTurns.delete(session);
    generatedTurns.delete(session);
    session.lastIntent = intent;
    if (!continuation && !repeat) session.page = 0;
    const dialect = session.language === 'hi' ? (session.dialect ?? 'hi') : 'hi';
    let result = session.phone && intent === 'next_date'
      ? buildShortAnswer(db, { caseId: link.caseId, role: link.role, scope: link.scope, intent, phone: session.phone, dialect })
      : intent === 'summary'
      ? buildSummaryAnswer(db, { caseId: link.caseId, role: link.role, scope: link.scope, phone: session.phone, dialect })
      : intent === 'court_info'
        ? buildCourtInfoAnswer(db, link.caseId, link.scope, session.phone, dialect)
        : buildAnswer(db, { caseId: link.caseId, role: link.role, scope: link.scope, intent, phone: session.phone, dialect });
    if (intent === 'next_date' && result.answered && session.askedJudgmentDate) {
      result = {
        ...result,
        english: `The court decides when to give judgment. ${result.english}`,
        kannada: `ತೀರ್ಪಿನ ದಿನಾಂಕವನ್ನು ನ್ಯಾಯಾಲಯವು ನಿರ್ಧರಿಸುತ್ತದೆ. ${result.kannada ?? result.english}`,
        telugu: `తీర్పు తేదీని కోర్టు నిర్ణయిస్తుంది. ${result.telugu ?? result.english}`,
        text: `फ़ैसला अदालत तय करती है। ${result.text}`,
        gloss: `Faisla adaalat tay karti hai. ${result.gloss}`,
      };
    }
    session.lastFailure = result.reason;
    let spoken = result;
    if (session.phone && result.answered) {
      const text = spokenPages(result.text);
      const gloss = spokenPages(result.gloss);
      const english = spokenPages(result.english);
      const kannada = result.kannada ? spokenPages(result.kannada) : english;
      const telugu = result.telugu ? spokenPages(result.telugu) : english;
      const pages = session.language === 'en' ? english
        : session.language === 'kn' ? kannada
        : session.language === 'te' ? telugu
        : text;
      const page = Math.min(session.page ?? 0, pages.length - 1);
      session.more = page + 1 < pages.length;
      spoken = {
        ...result,
        english: (english[page] ?? result.english) + (session.more ? ' Press two to hear more.' : ''),
        kannada: (kannada[page] ?? result.kannada ?? result.english) + (session.more ? ' ಇನ್ನಷ್ಟು ಕೇಳಲು ಎರಡು ಒತ್ತಿರಿ.' : ''),
        telugu: (telugu[page] ?? result.telugu ?? result.english) + (session.more ? ' మరింత వినడానికి రెండు నొక్కండి.' : ''),
        text: (text[page] ?? result.text) + (session.more ? ' और सुनने के लिए दो दबाइए।' : ''),
        gloss: gloss[page] ?? result.gloss,
      };
    } else session.more = false;
    const verifiedDate = (intent === 'next_date' || intent === 'summary') && result.answered
      ? getVerifiedNextDate(db, link.caseId, nowIso(db))
      : undefined;
    const confirmableDate = Boolean(result.answered && (intent === 'next_date' || intent === 'summary')
      && session.confirmedCaseId !== link.caseId && verifiedDate?.ok);
    return logged(session, repeat ? 'repeat' : intent, reply(session, spoken, {
      answered: result.answered, source: result.source, confirmableDate,
      ...(verifiedDate?.ok ? { hearingDate: verifiedDate.date } : {}),
    }), continuation);
  }

  function logged(session: Session, intent: Intent, turn: Turn, continuation = false) {
    const question = !continuation && (intent === 'summary' || intent === 'record_question' || isQuestion(intent));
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
      const requestedAt = nowIso(db);
      const turns = sessionContexts.get(session.id);
      const contextJson = turns?.length ? JSON.stringify(turns) : null;
      db.transaction(() => {
        const match = db.prepare(`
          SELECT id FROM callbacks WHERE caller_id IS ? AND case_id IS ? AND reason = ? AND status = 'open'
          ORDER BY id DESC LIMIT 1
        `).get(callerId, caseId, reason) as { id: number } | undefined;
        if (match) {
          db.prepare('UPDATE callbacks SET last_requested_at = ?, context_json = COALESCE(?, context_json) WHERE id = ?')
            .run(requestedAt, contextJson, match.id);
        } else {
          db.prepare(`
            INSERT INTO callbacks (caller_id, case_id, reason, created_at, last_requested_at, status, context_json)
            VALUES (?, ?, ?, ?, ?, 'open', ?)
          `).run(callerId, caseId, reason, requestedAt, requestedAt, contextJson);
        }
      }).immediate();
      session.callbackRequested = true;
    }
    const callbackPrompt = session.dialect === 'awadhi' ? {
      english: prompts.callback.english,
      text: 'रउआ के मदद के अरजी लिख लीहल गइल बा। स्वयंसेवक देखहें।',
      gloss: 'Raua ke madad ke arji likh leehal gail ba. Swayamsevak dekhahen.',
    } : prompts.callback;
    if (customReason) return reply(session, callbackPrompt, { answered: true, event: 'callback' });
    return logged(session, 'callback', reply(session, callbackPrompt, { answered: true, event: 'callback' }));
  }

  function callbackStatusTurn(session: Session) {
    const callerId = session.callerId !== undefined
      && db.prepare('SELECT 1 FROM callers WHERE id = ? AND pin_hash = ?')
        .get(session.callerId, session.callerPinHash ?? '') ? session.callerId : null;
    if (callerId === null) return callback(session);
    const caseId = links(callerId).find((link) => link.caseId === session.link?.caseId)?.caseId ?? null;
    const latest = db.prepare(`
      SELECT status, reason FROM callbacks
      WHERE caller_id = ? AND (case_id IS ? OR ? IS NULL)
      ORDER BY id DESC LIMIT 1
    `).get(callerId, caseId, caseId) as { status: string; reason: string } | undefined;
    if (!latest) {
      return logged(session, 'callback', reply(session, {
        english: 'No callback request is on file yet. Press zero or say callback to request volunteer help.',
        kannada: 'ಇನ್ನೂ ಯಾವುದೇ ಕಾಲ್‌ಬ್ಯಾಕ್ ವಿನಂತಿ ದಾಖಲಾಗಿಲ್ಲ. ಸಹಾಯಕ್ಕಾಗಿ ಸೊನ್ನೆ ಒತ್ತಿರಿ.',
        telugu: 'ఇంకా ఎలాంటి కాల్‌బ్యాక్ అభ్యర్థన నమోదు కాలేదు. సహాయం కోసం సున్నా నొక్కండి.',
        text: 'अभी कोई कॉलबैक अनुरोध दर्ज नहीं है। स्वयंसेवक से मदद के लिए शून्य दबाइए या कॉलबैक बोलिए।',
        gloss: 'Abhi koi callback anurodh darj nahi hai. Madad ke liye zero dabaaiye ya callback boliye.',
      }, { answered: true }));
    }
    if (latest.status === 'open') {
      return logged(session, 'callback', reply(session, {
        english: 'Your callback request is already on file and pending. A volunteer will contact you soon.',
        kannada: 'ನಿಮ್ಮ ಕಾಲ್‌ಬ್ಯಾಕ್ ವಿನಂತಿ ಈಗಾಗಲೇ ದಾಖಲಾಗಿದೆ ಮತ್ತು ಬಾಕಿ ಇದೆ. ಸ್ವಯಂಸೇವಕರು ಶೀಘ್ರದಲ್ಲೇ ಸಂಪರ್ಕಿಸುತ್ತಾರೆ.',
        telugu: 'మీ కాల్‌బ್ಯಾక్ అభ్యర్థన ఇప్పటికే నమోదైంది. వాలంటీర్ త్వరలో మిమ్మల్ని సంప్రదిస్తారు.',
        text: 'आपका कॉलबैक अनुरोध पहले से दर्ज है और अभी लंबित है। स्वयंसेवक जल्द आपसे संपर्क करेंगे।',
        gloss: 'Aapka callback anurodh pehle se darj hai aur abhi lambit hai. Swayamsevak jald sampark karenge.',
      }, { answered: true }));
    }
    return logged(session, 'callback', reply(session, {
      english: 'Your previous callback request is marked completed. Press zero if you need a new callback.',
      kannada: 'ನಿಮ್ಮ ಹಿಂದಿನ ಕಾಲ್‌ಬ್ಯಾಕ್ ವಿನಂತಿ ಪೂರ್ಣಗೊಂಡಿದೆ. ಹೊಸ ವಿನಂತಿಗಾಗಿ ಸೊನ್ನೆ ಒತ್ತಿರಿ.',
      telugu: 'మీ మునుపటి కాల్‌బ್ಯಾక్ అభ్యర్థన పూర్తయింది. కొత్త అభ్యర్థన కోసం సున్నా నొక్కండి.',
      text: 'आपका पिछला कॉलबैक अनुरोध पूरा हो चुका है। नया अनुरोध दर्ज करने के लिए शून्य दबाइए।',
      gloss: 'Aapka pichhla callback anurodh poora ho chuka hai. Naya anurodh darj karne ke liye zero dabaaiye.',
    }, { answered: true }));
  }

  function choose(session: Session, link: Link) {
    session.link = link;
    session.stage = 'questions';
    if (session.reminder) return answer(session, 'next_date');
    if (session.phone) {
      const spoken = speakCaseNumber(link.label);
      return reply(session, { text: `मामला ${spoken.hindi}। ${prompts.phoneMenu.text}`, gloss: prompts.phoneMenu.gloss, english: `Case ${link.label}. ${prompts.phoneMenu.english}` });
    }
    return reply(session, {
      english: `Case ${link.label} is open. ${prompts.menu.english}`,
      kannada: `ಪ್ರಕರಣ ${link.label} ತೆರೆಯಲಾಗಿದೆ. ${prompts.menu.kannada}`,
      telugu: `కేసు ${link.label} తెరవబడింది. ${prompts.menu.telugu}`,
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
    session.language = session.language ?? 'hi';
    return selectCase(session);
  }

  function selectCase(session: Session) {
    if (!speakAllowed(session)) { session.stage = 'questions'; return reply(session, prompts.restricted); }
    const authorized = links(session.callerId!).filter((link) => !session.reminder || session.reminder.caseId === link.caseId);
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
      english: 'Choose a case. ' + cases.map(({ number, label }) => `Press ${number} for case ${label}.`).join(' '),
      kannada: 'ಪ್ರಕರಣವನ್ನು ಆಯ್ಕೆಮಾಡಿ. ' + cases.map(({ number, label }) => `${number} ಒತ್ತಿರಿ, ಪ್ರಕರಣ ${label}.`).join(' '),
      telugu: 'కేసును ఎంచుకోండి. ' + cases.map(({ number, label }) => `${number} నొక్కండి, కేసు ${label}.`).join(' '),
      text: `आपके ${countLabel} मामले हैं। ${text}। कौन सा मामला सुनना है?`,
      gloss: `Aapke ${cases.length} maamle hain. ${gloss}. Kaunsa maamla sunna hai?`,
    }, { cases });
  }

  function askAgain(session: Session, firstPrompt: Prompt = prompts.unsure) {
    session.unheard += 1;
    if (session.unheard >= 3) {
      callback(session, 'Repeated unheard speech');
      session.stage = 'ended';
      return reply(session, {
        english: 'I recorded your request for volunteer help. Thank you for calling.',
        kannada: 'ಸ್ವಯಂಸೇವಕರ ಸಹಾಯಕ್ಕಾಗಿ ನಿಮ್ಮ ವಿನಂತಿಯನ್ನು ದಾಖಲಿಸಲಾಗಿದೆ. ಕರೆ ಮಾಡಿದ್ದಕ್ಕೆ ಧನ್ಯವಾದಗಳು.',
        telugu: 'స్వయంసేవకుడి సహాయం కోసం మీ అభ్యర్థన నమోదు చేయబడింది. కాల్ చేసినందుకు ధన్యవాదాలు.',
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
      english: `${basePrompt.english} (${contact})`,
      text: `मैं सत्यापित रिकॉर्ड पढ़ सकती हूँ। कानूनी सलाह या नतीजे के लिए अपने वकील से पूछिए। मुफ़्त कानूनी सहायता के लिए 15100 पर कॉल कीजिए, या 8 दबाइए, मैं जोड़ देती हूँ। (${contact})`,
      gloss: `Main satyaapit record padh sakti hoon. Kaanooni salaah ya nateeje ke liye apne vakil se poochhiye. Muft kaanooni sahayata ke liye 15100 par call kijiye, ya 8 dabaaiye, main jod deti hoon. (${contact})`,
    }, { answered: false }));
  }

  const noCaseAnswer = {
    text: 'इस सवाल का जवाब जाँचे हुए केस रिकॉर्ड में नहीं मिला। स्वयंसेवक से मदद के लिए शून्य दबाइए।',
    gloss: 'Is sawaal ka jawaab jaanche hue case record mein nahi mila. Madad ke liye zero dabaaiye.',
    english: 'I could not find an answer in the verified case record. Press zero for volunteer help.',
    kannada: 'ಪರಿಶೀಲಿಸಿದ ಪ್ರಕರಣದ ದಾಖಲೆಯಲ್ಲಿ ಉತ್ತರ ಸಿಗಲಿಲ್ಲ. ಸಹಾಯಕ್ಕಾಗಿ ಸೊನ್ನೆ ಒತ್ತಿರಿ.',
    telugu: 'పరిశీలించిన కేసు రికార్డులో సమాధానం దొరకలేదు. సహాయం కోసం సున్నా నొక్కండి.',
  };

  async function askCase(line: string, id: string, question: string, startedAt: number, confidence?: number) {
    if (!groqConfigured() || !question || question.length > 400 || parsePin(question)
      || isAllowedLanguageSwitch(question) || (confidence !== undefined && confidence < 0.55)) return;
    const intent = detectIntent(question);
    if (!['unknown', 'next_date', 'last_order', 'documents', 'attendance', 'summary', 'court_info'].includes(intent)) return;
    const needsSynthesis = intent === 'unknown'
      || /\band\b|\balso\b|और|तथा|purpose|why|reason|किसलिए|क्यों/iu.test(question);
    if (!needsSynthesis) return;
    const session = loadSession(line, id);
    if (!session?.language || session.stage !== 'questions' || !speakAllowed(session)) return;
    const link = links(session.callerId!).find((item) => item.caseId === session.link?.caseId);
    if (!link) return;
    const evidence = caseEvidence(db, link.caseId, link.scope);
    const snapshot = JSON.stringify(evidence);
    const version = (revisions.get(session) ?? 0) + 1;
    revisions.set(session, version);
    const previous = generatedTurns.get(session);
    const history = previous?.evidence === snapshot ? previous.history : [];
    const answer = await generateCaseReply({ question, language: session.language, evidence, history });

    if (loadSession(line, id) !== session || session.stage !== 'questions' || revisions.get(session) !== version) {
      throw new CallError(409, 'The call moved on. Please ask your question again.');
    }
    session.touched = Date.now();
    session.unheard = 0;
    session.clarified = false;
    session.silences = 0;
    session.confirmation = undefined;
    session.inputStarted = startedAt;
    session.usedFallback = false;
    session.lastIntent = undefined;
    session.more = false;
    session.lastFailure = undefined;
    appendContext(session, { role: 'caller', text: question });
    openTurns.delete(session);
    generatedTurns.delete(session);
    const live = links(session.callerId!).find((item) => item.caseId === link.caseId);
    if (!speakAllowed(session) || !live || live.scope !== link.scope || live.role !== link.role) return reply(session, prompts.restricted);
    const changedRecord = JSON.stringify(caseEvidence(db, live.caseId, live.scope)) !== snapshot;
    const result = changedRecord ? { status: 'unverified' as const } : answer;
    if (result.status !== 'answered') {
      if (result.status === 'unsupported') session.lastFailure = 'missing';
      const prompt = result.status === 'unsupported' ? noCaseAnswer : result.status === 'unverified' ? {
        text: 'अभी रिकॉर्ड से इस जवाब की पुष्टि नहीं हो सकी। फिर से पूछिए या स्वयंसेवक से मदद के लिए शून्य दबाइए।',
        gloss: 'Abhi record se is jawaab ki pushti nahi ho saki. Phir se poochhiye ya zero dabaaiye.',
        english: 'I could not verify an answer from the current record. Ask again or press zero for volunteer help.',
        kannada: 'ಪ್ರಸ್ತುತ ದಾಖಲೆಯಿಂದ ಉತ್ತರವನ್ನು ದೃಢೀಕರಿಸಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ. ಮತ್ತೆ ಕೇಳಿ ಅಥವಾ ಸೊನ್ನೆ ಒತ್ತಿರಿ.',
        telugu: 'ప్రస్తుత రికార్డు నుండి సమాధానాన్ని నిర్ధారించలేకపోయాము. మళ్ళీ అడగండి లేదా సున్నా నొక్కండి.',
      } : {
        text: 'अभी आपके सवाल का जवाब नहीं दे पा रही हूँ। फिर से पूछिए या स्वयंसेवक से मदद के लिए शून्य दबाइए।',
        gloss: 'Abhi aapke sawaal ka jawaab nahi de paa rahi hoon. Phir se poochhiye ya zero dabaaiye.',
        english: 'The answering service is temporarily unavailable. Please ask again or press zero for volunteer help.',
        kannada: 'ಉತ್ತರಿಸುವ ಸೇವೆ ತಾತ್ಕಾಲಿಕವಾಗಿ ಲಭ್ಯವಿಲ್ಲ. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ ಅಥವಾ ಸೊನ್ನೆ ಒತ್ತಿರಿ.',
        telugu: 'సమాధాన సేవ తాత్కాలికంగా అందుబాటులో లేదు. మళ్ళీ ప్రయత్నించండి లేదా సున్నా నొక్కండి.',
      };
      if (!changedRecord && previous?.evidence === snapshot) generatedTurns.set(session, previous);
      return logged(session, 'record_question', reply(session, prompt, { answered: false }));
    }
    const partialSuffix = session.language === 'hi'
      ? ' बाकी सवाल की पुष्टि रिकॉर्ड से नहीं हो सकी।'
      : session.language === 'kn' ? ' ಉಳಿದ ಭಾಗವನ್ನು ದಾಖಲೆಯಿಂದ ದೃಢೀಕರಿಸಲು ಸಾಧ್ಯವಾಗಲಿಲ್ಲ.'
      : session.language === 'te' ? ' మిగిలిన భాగాన్ని రికార్డు నుండి నిర్ధారించలేకపోయాము.'
      : ' I could not verify the rest from the record.';
    const text = result.text + (result.partial ? partialSuffix : '');
    const prompt = { text, gloss: text, english: text, kannada: text, telugu: text };
    generatedTurns.set(session, { history: [...history, { question, answer: result.text }].slice(-3), evidence: snapshot, prompt, source: result.source });
    const verifiedDate = getVerifiedNextDate(db, live.caseId, nowIso(db));
    const citedDate = verifiedDate.ok && result.source?.supportingText === verifiedDate.source.supportingText
      ? verifiedDate.date : undefined;
    const confirmableDate = session.confirmedCaseId !== live.caseId && verifiedDate.ok;
    return logged(session, 'record_question', reply(session, prompt, {
      answered: true, source: result.source, confirmableDate, ...(citedDate ? { hearingDate: citedDate } : {}),
    }));
  }

  function openAnswer(session: Session, question: string, topics: Topic[] = [], mode: 'open' | 'repeat' | 'slower' = 'open') {
    const link = links(session.callerId!).find((item) => item.caseId === session.link?.caseId);
    if (!link || !speakAllowed(session)) return reply(session, prompts.restricted);
    const result = localOpenQuestion(db, { ...link, phone: session.phone }, question, topics);
    if (!result) return;
    session.lastIntent = undefined;
    session.more = false;
    session.lastFailure = result.reason;
    openTurns.set(session, { question, topics });
    const confirmableDate = Boolean(result.answered && session.confirmedCaseId !== link.caseId && getVerifiedNextDate(db, link.caseId, nowIso(db)).ok);
    return logged(session, mode === 'open' ? 'record_question' : mode, reply(session, result, {
      answered: result.answered, source: result.source, pace: mode === 'slower' ? 0.75 : undefined, confirmableDate,
    }));
  }

  function confirmHearingDate(session: Session) {
    const link = session.callerId !== undefined
      ? links(session.callerId).find((item) => item.caseId === session.link?.caseId)
      : undefined;
    if (!speakAllowed(session) || !link) return reply(session, prompts.restricted);
    const verifiedDate = getVerifiedNextDate(db, link.caseId, nowIso(db));
    if (!verifiedDate.ok) return logged(session, 'confirm_date', reply(session, noCaseAnswer, { answered: false }));
    const confirmedAt = nowIso(db);
    db.prepare(`UPDATE reminders SET confirmed_at = ?
      WHERE id = (SELECT id FROM reminders WHERE caller_id = ? AND case_id = ? AND status <> 'cancelled' ORDER BY id DESC LIMIT 1)`)
      .run(confirmedAt, session.callerId!, link.caseId);
    session.confirmedCaseId = link.caseId;
    return logged(session, 'confirm_date', reply(session, prompts.dateConfirmed, {
      answered: true, dateConfirmed: true, confirmableDate: false,
    }));
  }

  function resolveIntent(session: Session, intent: Intent, rawValue = '') {
    if (intent === 'callback') return callback(session);
    if (intent === 'confirm_date') return confirmHearingDate(session);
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
      return logged(session, 'glossary', reply(session, { text: entry.hindi, gloss: entry.gloss, english: entry.english, kannada: entry.english, telugu: entry.english }, { answered: true }));
    }
    if (intent === 'menu' || intent === 'affirm') {
      const menuPrompt = session.dialect === 'awadhi' && !session.phone ? {
        english: prompts.menu.english,
        text: 'रउआ अगली तारीख, पिछला आदेश, कागद या हाज़िरी के बारे में पूछ सकत बानी।',
        gloss: 'Raua agli tareekh, pichhla aadesh, kagad ya haaziri ke baare mein poochh sakat baani.',
      } : (session.phone ? prompts.phoneMenu : prompts.menu);
      return logged(session, intent, reply(session, menuPrompt, { answered: true }));
    }
    if (intent === 'repeat' || intent === 'slower') {
      const generated = generatedTurns.get(session);
      if (generated) {
        const link = links(session.callerId!).find((item) => item.caseId === session.link?.caseId);
        if (!link || !speakAllowed(session)) return reply(session, prompts.restricted);
        if (JSON.stringify(caseEvidence(db, link.caseId, link.scope)) !== generated.evidence) {
          generatedTurns.delete(session);
          return logged(session, intent, reply(session, noCaseAnswer, { answered: false }));
        }
        return logged(session, intent, reply(session, generated.prompt, {
          answered: true, source: generated.source, pace: intent === 'slower' ? 0.75 : undefined,
        }));
      }
      const previous = openTurns.get(session);
      if (previous) {
        const turn = openAnswer(session, previous.question, previous.topics, intent);
        if (turn) return turn;
        openTurns.delete(session);
        return reply(session, { text: 'यह जवाब अब सत्यापित रिकॉर्ड में नहीं मिला।', gloss: 'Yeh jawaab ab satyaapit record mein nahi mila.', english: 'I can no longer verify that answer in the case record.' }, { answered: false });
      }
    }
    if (intent === 'slower') {
      const target = session.lastIntent;
      if (target) {
        const link = links(session.callerId!).find((item) => item.caseId === session.link?.caseId);
        if (!speakAllowed(session) || !link) return reply(session, prompts.restricted);
        if (link.scope === 'next_date' && target !== 'next_date') {
          return logged(session, 'slower', reply(session, prompts.limited, { answered: false, pace: 0.75 }));
        }
        const short = buildShortAnswer(db, {
          caseId: link.caseId, role: link.role, scope: link.scope, intent: target, phone: session.phone,
          dialect: session.language === 'hi' ? (session.dialect ?? 'hi') : 'hi',
        });
        return logged(session, 'slower', reply(session, short, {
          answered: short.answered, source: short.source, pace: 0.75,
        }));
      }
      return logged(session, 'slower', reply(session, {
        english: `I will speak more slowly. ${session.phone ? prompts.phoneMenu.english : prompts.menu.english}`,
        kannada: `ನಾನು ನಿಧಾನವಾಗಿ ಮಾತನಾಡುತ್ತೇನೆ. ${session.phone ? prompts.phoneMenu.kannada : prompts.menu.kannada}`,
        telugu: `నేను నెమ్మదిగా మాట్లాడతాను. ${session.phone ? prompts.phoneMenu.telugu : prompts.menu.telugu}`,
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
    confidence?: number, overrideIntent?: Intent, startedAt = performance.now(), alternatives?: string[], openTopics: Topic[] = [],
  ): Turn {
    const session = loadSession(line, id);
    if (!session || session.line !== line || Date.now() - session.touched > expiry) {
      throw new CallError(404, 'This call has expired. Start a new call.');
    }
    session.touched = Date.now();
    revisions.set(session, (revisions.get(session) ?? 0) + 1);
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
              english: `The record is dated ${date.latin} and was checked on ${checked.latin}.`,
              kannada: `ದಾಖಲೆ ದಿನಾಂಕ ${date.kannada} ಮತ್ತು ${checked.kannada} ರಂದು ಪರಿಶೀಲಿಸಲಾಗಿದೆ.`,
              telugu: `రికార్డు తేదీ ${date.telugu} మరియు ${checked.telugu} న తనిఖీ చేశారు.`,
              text: `रिकॉर्ड ${spokenHindiDate(source.date)} का है। इसे ${spokenHindiDate(indiaDate(source.verifiedAt))} को जाँचा गया।`,
              gloss: `Record ${date.latin} ka hai. Ise ${checked.latin} ko jaancha gaya.`,
            });
          }
        }
        return reply(session, prompts.unsure);
      }
    }
    if (session.stage === 'ended') return reply(session, prompts.ended);
    if (session.stage !== 'pin' && (kind === 'speech' || kind === 'text') && resolvedValue.trim()) {
      appendContext(session, { role: 'caller', text: resolvedValue });
    }
    const intent = resolvedIntent;
    if (kind === 'end' || (kind === 'key' && value === '#') || intent === 'end') {
      session.stage = 'ended';
      session.digits = '';
      return logged(session, 'end', reply(session, prompts.ended, { answered: true }));
    }
    const switchedLanguage = kind !== 'key' ? [value, ...altList].map(parseLanguageSwitch).find(Boolean) : undefined;
    if (switchedLanguage && allowedReplyLanguages().has(switchedLanguage) && (kind !== 'speech' || confidence === undefined || confidence >= 0.55)) {
      session.language = switchedLanguage;
      session.dialect = 'hi';
      session.unheard = 0;
      session.silences = 0;
      if (session.stage === 'language') return selectCase(session);
      if (session.stage === 'pick') return selectCase(session);
      if (session.stage === 'pin') {
        return reply(session, {
          english: 'I will reply in English. Please say or enter your four-digit PIN.',
          text: 'ठीक है, अब हिंदी में जवाब मिलेगा। अपना चार अंक का पिन बोलिए या दबाइए।',
          gloss: 'Theek hai, ab Hindi mein jawaab milega. Apna chaar ank ka PIN boliye ya dabaiye.',
        });
      }
      if (session.stage === 'questions') {
        if (session.lastIntent) return answer(session, session.lastIntent);
        const menuPrompt = session.phone ? prompts.phoneMenu : prompts.menu;
        return reply(session, {
          english: `I will reply in English now. ${menuPrompt.english}`,
          text: `ठीक है, अब हिंदी में जवाब मिलेगा। ${menuPrompt.text}`,
          gloss: `Theek hai, ab Hindi mein jawaab milega. ${menuPrompt.gloss}`,
        });
      }
    }
    if ((kind === 'speech' || kind === 'text') && isAwadhiPhrase(resolvedValue)) {
      session.dialect = 'awadhi';
    }
    if (session.stage === 'language') {
      if (intent === 'callback') return callback(session);
      if (kind === 'silence') {
        if (++session.silences < 3) return reply(session, languagePrompt);
        session.stage = 'ended';
        return reply(session, prompts.ended);
      }
      session.silences = 0;
      const selected = [value, ...altList].map(parseLanguage).find(Boolean);
      if (selected && allowedReplyLanguages().has(selected) && (kind !== 'speech' || confidence === undefined || confidence === 0 || confidence >= 0.55)) {
        session.language = selected;
        session.unheard = 0;
        return selectCase(session);
      }
      session.language = 'hi';
      session.unheard = 0;
      const nextTurn = selectCase(session);
      if (nextTurn.stage === 'pick') {
        const choice = parseCaseChoice(resolvedValue);
        const authorized = links(session.callerId!).filter((item) => !session.reminder || session.reminder.caseId === item.caseId);
        const picked = choice === null ? undefined : authorized[choice - 1];
        if (!picked) return nextTurn;
        return choose(session, picked);
      }
      if (nextTurn.stage !== 'questions') return nextTurn;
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

    const uncertain = kind === 'speech' && confidence !== undefined && confidence > 0 && confidence < 0.55;
    if (session.stage === 'pin') {
      if (uncertain) return askAgain(session);
      if (kind !== 'key' && intent === 'callback') return callback(session);
      return authenticate(session, kind, resolvedValue);
    }

    const confirmation = session.confirmation;
    session.confirmation = undefined;
    const pendingAction = session.pendingAction;
    session.pendingAction = undefined;
    const agreed = /^(?:yes|haan|han|ha|ह[ाँां]+|जी\s*हाँ|हाँ\s*जी|sahi|सही|ok|theek\s*hai|ठीक\s*है)[.!?।]*$/i.test(resolvedValue.trim());
    const denied = /^(?:no|nahi|nahin|नहीं|नही|ruko|रुको|cancel|रद्द|mat\s*karo|मत\s*करो)[.!?।]*$/i.test(resolvedValue.trim());
    if (pendingAction) {
      if (denied) {
        session.unheard = 0;
        session.clarified = false;
        const menuPrompt = session.phone ? prompts.phoneMenu : prompts.menu;
        return reply(session, {
          english: `Okay, cancelled. ${menuPrompt.english}`,
          kannada: `ಸರಿ, ರದ್ದು ಮಾಡಲಾಗಿದೆ. ${menuPrompt.kannada}`,
          telugu: `సరే, రద్దు చేయబడింది. ${menuPrompt.telugu}`,
          text: `ठीक है, रद्द कर दिया। ${menuPrompt.text}`,
          gloss: `Theek hai, radd kar diya. ${menuPrompt.gloss}`,
        });
      }
      if (agreed || intent === pendingAction) {
        session.unheard = 0;
        session.clarified = false;
        return pendingAction === 'callback' ? callback(session) : confirmHearingDate(session);
      }
    }
    const confirmedCase = confirmation?.type === 'case' && (agreed || parseCaseChoice(resolvedValue) === confirmation.choice);
    const confirmedIntent = confirmation?.type === 'intent' && (agreed || intent === confirmation.intent);
    if (confirmation && (denied || (uncertain && !confirmedCase && !confirmedIntent))) return askAgain(session);

    if (session.stage === 'questions' && (kind === 'speech' || kind === 'text')
      && /(?:callback\s*status|कॉलबैक.*(?:स्थिति|स्टेटस|कब|हुआ|मिला)|meri\s*madad.*kya\s*hua|did.*callback|status.*callback)/iu.test(resolvedValue)) {
      return callbackStatusTurn(session);
    }
    const needsActionConfirm = kind === 'speech' && confidence !== undefined && confidence > 0 && confidence < 0.75;
    if (needsActionConfirm && (intent === 'callback' || intent === 'confirm_date')) {
      session.pendingAction = intent;
      session.unheard = 0;
      if (intent === 'callback') {
        return reply(session, {
          english: 'Should I book a volunteer callback for you? Say yes or no, or press zero.',
          kannada: 'ನಿಮಗಾಗಿ ಸ್ವಯಂಸೇವಕರ ಕಾಲ್‌ಬ್ಯಾಕ್ ಬುಕ್ ಮಾಡಲೇ? ಹೌದು ಅಥವಾ ಇಲ್ಲ ಎಂದು ಹೇಳಿ, ಅಥವಾ ಸೊನ್ನೆ ಒತ್ತಿರಿ.',
          telugu: 'మీ కోసం వాలంటీర్ కాల్‌బ్యాక్ బుక్ చేయాలా? అవును లేదా కాదు అని చెప్పండి, లేదా సున్నా నొక్కండి.',
          text: 'क्या आप स्वयंसेवक से कॉलबैक बुक करना चाहते हैं? हाँ या नहीं बोलिए, या शून्य दबाइए।',
          gloss: 'Kya aap swayamsevak se callback book karna chahte hain? Haan ya nahi boliye, ya zero dabaiye.',
        });
      }
      return reply(session, {
        english: 'Should I confirm that you noted the next hearing date? Say yes or no.',
        kannada: 'ಮುಂದಿನ ವಿಚಾರಣಾ ದಿನಾಂಕವನ್ನು ಗುರುತಿಸಿದ್ದೀರಿ ಎಂದು ದೃಢೀಕರಿಸಲೇ? ಹೌದು ಅಥವಾ ಇಲ್ಲ ಎಂದು ಹೇಳಿ.',
        telugu: 'తదుపరి విచారణ తేదీని గుర్తుంచుకున్నారని నిర్ధారించాలా? అవును లేదా కాదు అని చెప్పండి.',
        text: 'क्या मैं अगली सुनवाई की तारीख़ पक्की मान लूँ? हाँ या नहीं बोलिए।',
        gloss: 'Kya main agli sunwai ki tareekh pakki maan loon? Haan ya nahi boliye.',
      });
    }

    if (session.stage === 'pick') {
      if (intent === 'callback') return callback(session);
      if (!speakAllowed(session)) return reply(session, prompts.restricted);
      const choice = confirmedCase ? confirmation!.choice : parseCaseChoice(resolvedValue);
      const authorized = links(session.callerId!).filter((item) => !session.reminder || session.reminder.caseId === item.caseId);
      const link = choice === null ? undefined : authorized[choice - 1];
      if (!link) return askAgain(session);
      if (uncertain && !confirmedCase) {
        if (session.clarified) return askAgain(session);
        session.clarified = true;
        session.confirmation = { type: 'case', choice: choice! };
        return reply(session, { english: `Did you say case number ${choice}?`, text: `मामला नंबर ${choice} कहा था?`, gloss: `Maamla number ${choice} kaha tha?` });
      }
      session.unheard = 0;
      session.clarified = false;
      return choose(session, link);
    }

    const picked = confirmedIntent ? confirmation!.intent : intent;
    if (uncertain && !confirmedIntent) {
      const label = confirmationLabels[picked];
      if (!label) return askAgain(session);
      if (session.clarified) return askAgain(session);
      session.clarified = true;
      session.confirmation = { type: 'intent', intent: picked };
      return reply(session, { english: `Did you ask about ${picked.replaceAll("_", " ")}?`, text: `क्या आपने “${label.text}” पूछा?`, gloss: `Kya aapne “${label.gloss}” poochha?` });
    }
    if (session.language && (kind === 'text' || kind === 'speech') && resolvedValue.trim()) {
      if (canRouteOpenQuestion(resolvedValue, picked)) {
        const turn = openAnswer(session, resolvedValue, openTopics);
        if (turn) {
          session.unheard = 0;
          session.clarified = false;
          return turn;
        }
      }
      if (picked === 'unknown') {
        session.unheard = 0;
        session.clarified = false;
        return logged(session, 'unknown', reply(session, {
          text: 'इस सवाल का जवाब जाँचे हुए केस रिकॉर्ड में नहीं मिला। कोई और सवाल पूछिए, या स्वयंसेवक से मदद के लिए शून्य दबाइए।',
          gloss: 'Is sawaal ka jawaab jaanche hue case record mein nahi mila. Koi aur sawaal poochhiye, ya madad ke liye zero dabaaiye.',
          english: 'I could not find an answer in the verified case record. Ask another case question, or press zero for volunteer help.',
          kannada: 'ಪರಿಶೀಲಿಸಿದ ಪ್ರಕರಣದ ದಾಖಲೆಯಲ್ಲಿ ಉತ್ತರ ಸಿಗಲಿಲ್ಲ. ಇನ್ನೊಂದು ಪ್ರಶ್ನೆ ಕೇಳಿ ಅಥವಾ ಸಹಾಯಕ್ಕೆ ಸೊನ್ನೆ ಒತ್ತಿರಿ.',
          telugu: 'పరిశీలించిన కేసు రికార్డులో సమాధానం దొరకలేదు. మరో ప్రశ్న అడగండి లేదా సహాయానికి సున్నా నొక్కండి.',
        }, { answered: false }));
      }
    }
    if (picked !== 'unknown') { session.unheard = 0; session.clarified = false; }
    return resolveIntent(session, picked, resolvedValue);
  }

  return {
    start, input, askCase,
    stage(id: string, line: string) { return loadSession(line, id)?.stage; },
    reset() {
      sessions.clear();
      sessionContexts.clear();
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
    openQuestionScope(id: string, line: string, question: string) {
      const session = loadSession(line, id);
      if (!session?.language || session.stage !== 'questions' || !speakAllowed(session)) return;
      const link = links(session.callerId!).find((item) => item.caseId === session.link?.caseId);
      if (!link || localOpenQuestion(db, { ...link, phone: session.phone }, question)) return;
      return link.scope;
    },
    languageChosen(id: string, line: string) { return Boolean(loadSession(line, id)?.language); },
    language(id: string, line: string) { return loadSession(line, id)?.language ?? 'hi'; },
    allowProvider(id: string, line: string, text?: string) {
      const session = loadSession(line, id);
      if (!session || session.line !== line || Date.now() - session.touched >= expiry) return false;
      if (text !== undefined) return session.lastText === text && (session.stage !== 'questions' || speakAllowed(session));
      return session.stage === 'questions' && speakAllowed(session);
    },
  };
}

export type CallService = ReturnType<typeof createCallService>;
