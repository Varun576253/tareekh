import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dateMentioned, describeDate, parseDate, reminderTime } from '../src/dates.js';
import { GLOSSARY_ENTRIES, lookupGlossaryTerm } from '../src/glossary.js';
import { detectIntent, type Intent } from '../src/intents.js';
import { maskSensitiveNumbers, parseCaseChoice, parsePin, speakCaseNumber, stripAmbientChatter, toSpokenHindi } from '../src/numbers.js';

const utterances: Record<Intent, string[]> = {
  next_date: [
    'Agli tareekh kab hai?', 'next date', 'kab jaana hai', 'peshi kab hai', 'अगली तारीख',
    'aagli tarikh kb hai', 'when is my court hearing?', 'अगली date क्या है?',
    'अगली पेशी बताइए', 'अगली सुनवाई', 'तारीख़ कब है', 'court ki date',
    'jaana kab hai', 'tareekh', 'suniwai kab hai', 'next तारीख', 'Court कब जाना है?',
    'तारीख बताओ', 'तारीख़ क्या है', 'tareekh batao', 'date kya hai', 'hearing date',
    'तालीख कब बा', 'peshi kab ba', 'hamka kab jaay ka hai', 'हमका कब जाए का है?', 'kachahri kab jaana hai',
    'kab bulaya hai', 'hamar case kab lagi', 'mere case ka faisla kab aayega',
    'ಮುಂದಿನ ದಿನಾಂಕ ಯಾವಾಗ?', 'తదుపరి విచారణ తేదీ ఎప్పుడు?',
  ],
  last_order: [
    'pichhli baar kya hua', 'last hearing', 'kya hua tha', 'what happened last time?',
    'पिछली बार क्या हुआ', 'पिछली सुनवाई', 'पिछले आदेश में क्या है?', 'पिछला आदेश', 'पिछला ऑर्डर',
    'last order', 'previous hearing', 'pichli bar kya huwa', 'pichale order ka batao',
    'order me kya likha tha', 'ऑर्डर में क्या लिखा?', 'pichhla aadesh', 'का भयल पिछला आदेश में',
    'jaj saahab ne ka kaha', 'ಹಿಂದಿನ ವಿಚಾರಣೆಯಲ್ಲಿ ಏನಾಯಿತು?', 'గత విచారణలో ఏమైంది?',
  ],
  documents: [
    'kya lana hai', 'kaunse kagaz', 'कोन से कागज़', 'क्या लेकर आना है?', 'क्या ले कर आना है?', 'क्या जमा करना है',
    'kaunsa kagaj', 'kaun sa dastaavez', 'which documents should I bring?', 'what should I file?', 'paper?',
    'certified copy', 'khatauni chahiye?', 'dastavez', 'pichli baar kya laana bola tha', 'explicit directions',
    'कवन कागज़ लावे के बा', 'khatauni lani hai kya', 'kaagad ka laye ka hai',
    'ಯಾವ ದಾಖಲೆಗಳನ್ನು ತರಬೇಕು?', 'ఏ పత్రాలు తీసుకురావాలి?',
  ],
  attendance: [
    'mujhe khud jaana hai?', 'क्या मुझे स्वयं उपस्थित होना है?', 'do I need to attend?',
    'hazir hona hai?', 'jana jaruri hai?', 'मुझे जाना पड़ेगा?', 'kya mujhe haazir hona hai?',
    'personal attendance', 'personally go', 'in person', 'must I appear?', 'हाज़िरी का क्या?',
    'mujhe aana padega', 'मुझे खुद आना है', 'हमका खुद जाए के परी',
    'ನಾನು ಸ್ವತಃ ಹಾಜರಾಗಬೇಕೇ?', 'నేను స్వయంగా హాజరు కావాలా?',
  ],
  summary: ['पूरी जानकारी बताओ', 'सब कुछ बताओ', 'poora batao', 'kal kya karna hai', 'summary', 'mera case kahaan tak pahuncha', 'kya karna padega ab', 'ಪೂರ್ತಿ ಮಾಹಿತಿ ಕೊಡಿ', 'పూర్తి వివరాలు చెప్పండి'],
  court_info: ['कौन सा कोर्ट है?', 'अदालत कहाँ है?', 'which court', 'kaun sa court', 'ಯಾವ ಕೋರ್ಟ್‌ನಲ್ಲಿದೆ?', 'ఏ కోర్టులో ఉంది?'],
  glossary: ['warrant kya hota hai', 'khatauni ka matlab', 'ex parte kya hota hai', 'समन का अर्थ', 'Lok Adalat kya hai', 'ex parte kya hai', 'ವಾರಂಟ್ ಎಂದರೇನು?', 'వారెంట్ అంటే ఏమిటి?'],
  legal_aid: ['15100', 'muft vakil chahiye', 'free legal aid', 'मुफ़्त कानूनी मदद', 'ಉಚಿತ ಕಾನೂನು ನೆರವು', 'ఉచిత న్యాయ సహాయం'],
  safety_money: ['paise maang rahe hain', 'OTP maanga', 'पैसे मांग रहे हैं'],
  safety_threat: ['mujhe dhamki mil rahi hai', 'जान का खतरा है'],
  affirm: ['ji haan', 'haan', 'जी हाँ'],
  slower: ['धीरे बोलो', 'आराम से बताइए', 'dheere bolo', 'speak slowly', 'mujhe kuch samajh nahi aaya', 'nahi samjha', 'ನಿಧಾನವಾಗಿ ಹೇಳಿ', 'నెమ్మదిగా చెప్పండి'],
  repeat: ['dobara', 'phir se bolo', 'repeat', 'फिर बोलो', 'दोबारा बताओ', 'ek baar aur', 'once more', 'fir se tareekh', 'एक बार फिर', 'सुनाई नहीं दिया', 'ಮತ್ತೆ ಹೇಳಿ', 'మళ్ళీ చెప్పండి'],
  callback: [
    'kisi se baat karni hai', 'call back please', 'स्वयंसेवक से बात करनी है', 'कॉल बैक',
    'मुझे इंसान से बात करना है', 'talk to someone', 'human help', 'sahayata chahiye', 'फोन वापस करो',
    'madad chahiye', 'मदद चाहिए', 'help please', 'ಸ್ವಯಂಸೇವಕರೊಂದಿಗೆ ಮಾತನಾಡಬೇಕು', 'వాలంటీర్‌తో మాట్లాడాలి',
  ],
  end: ['bas', 'dhanyavaad', 'band karo', 'धन्यवाद', 'bye', 'फोन काट दो', 'ab call band kar do', 'hang up', 'शुक्रिया', 'ಧನ್ಯವಾದ', 'ధన్యవాదాలు'],
  advice: [
    'case jeetungi?', 'kya karun?', 'क्या करना चाहिए', 'मैं केस जीतूंगी क्या?', 'will I win the case?',
    'what should i do?', 'kya hoga agar main nahi gayi', 'क्या होगा अगर मैं नहीं आई?', 'vakil ka number',
  ],
  menu: ['menu', 'options', 'क्या पूछ सकते हैं?', 'विकल्प बताओ', 'kya pooch sakte hain', 'ಆಯ್ಕೆಗಳು', 'ఎంపికలు'],
  confirm_date: ['confirm date', 'noted the date', 'तारीख़ नोट कर ली', 'ದಿನಾಂಕ ಗುರುತಿಸಿದ್ದೇನೆ', 'తేదీ గుర్తుంచుకున్నాను'],
  unknown: ['namaste', 'hello hello', '', 'mera gaon biswan hai', 'weather in Sitapur', 'theek hai'],
};

describe('Hindi and Hinglish intent recognition', () => {
  for (const [intent, variants] of Object.entries(utterances)) {
    it.each(variants)(intent + ' ← %s', (utterance) => expect(detectIntent(utterance)).toBe(intent));
  }

  it('routes the synthetic speech prompts and observed recognition variants', () => {
    const fixture: { reference: string; expected: Intent }[] =
      JSON.parse(readFileSync(new URL('synthetic-speech-prompts.json', import.meta.url), 'utf8'));
    expect(fixture).toHaveLength(40);
    for (const { reference, expected } of fixture) expect(detectIntent(reference), reference).toBe(expected);
    expect(detectIntent('तारीखिया का परी।')).toBe('next_date');
    expect(detectIntent('खटौनी लावे का परी?')).toBe('documents');
    expect(detectIntent('हम काका जमा करे का है?')).toBe('documents');
    expect(detectIntent('हमका समझ में नहीं आवा।')).toBe('slower');
    expect(detectIntent('हमका कोनो से बात करे का है।')).toBe('callback');
  });
});

describe('PIN and case-choice recognition', () => {
  it.each([
    ['1234', '1234'], ['1 2 3 4', '1234'], ['एक दो तीन चार', '1234'], ['ek do teen chaar', '1234'],
    ['baarah chautees', '1234'], ['बारह चौंतीस', '1234'], ['१२ ३४', '1234'],
    ['मेरा पिन है १ 2 ३ four', '1234'], ['PIN twelve 34', '1234'], ['my pin is zero nine naU 8', '0998'],
    ['twelve thirty four', '1234'], ['twenty one forty five', '2145'],
    ['double ek double do', '1122'], ['डबल दो डबल तीन', '2233'], ['double 5 six 7', '5567'],
    ['1234 है', '1234'], ['१२३४५', null], ['123', null], ['one two three four five', null],
    ['muJhe 1234 bolo', null], ['#', null], ['खुद चार', null], ['double', null],
  ])('parses PIN %s', (input, expected) => expect(parsePin(input)).toBe(expected));

  it.each([
    ['pehla', 1], ['पहला वाला', 1], ['पहला मामला', 1], ['1 दबाइए', 1], ['doosra case', 2], ['case number one', 1],
    ['इस नंबर 1', 1], ['मेरा केस नंबर 2 बताओ', 2],
    ['अरे भाई एक मिनट रुकना, हाँ केस नंबर 1', 1], ['अच्छा पहला वाला बताओ', 1], ['जी केस नंबर दो', 2],
    ['२', 2], ['तीसरा', 3], ['0', null], ['1 2', null], ['order 1', null], ['4 december', null], ['neither', null],
  ])('parses case choice %s', (input, expected) => expect(parseCaseChoice(input)).toBe(expected));

  it('strips ambient rural chatter and masks sensitive numbers without harming case numbers', () => {
    expect(stripAmbientChatter('अरे भाई एक मिनट रुकना, हाँ तो अगली तारीख़ कब है?')).toContain('अगली तारीख़ कब है?');
    expect(detectIntent('अरे भाई एक मिनट रुकना, हाँ तो अगली तारीख़ कब है?')).toBe('next_date');
    expect(detectIntent('hello madam please batana kya laana hai')).toBe('documents');
    expect(maskSensitiveNumbers('मेरा पिन 4567 है और केस OS 214/2019 है')).toBe('मेरा पिन •••• है और केस OS 214/2019 है');
    expect(maskSensitiveNumbers('फोन नंबर 9876543210 है')).toBe('फोन नंबर •••••••••• है');
  });
});

describe('calendar dates and India reminder time', () => {
  it.each([
    ['04.12.2026', '2026-12-04'], ['०४/१२/२०२६', '2026-12-04'], ['2026-12-04', '2026-12-04'],
    ['4 Dec 2026', '2026-12-04'], ['December 4, 2026', '2026-12-04'], ['4 दिसंबर 2026', '2026-12-04'], ['29/02/2028', '2028-02-29'],
    ['31/11/2026', null], ['29/02/2026', null], ['04/12.2026', null], ['4 December', null], ['02/31/2026', null],
  ])('validates %s', (input, expected) => expect(parseDate(input)).toBe(expected));

  it('computes Friday for the documented Ramkali date in every host timezone', () => {
    expect(describeDate('2026-12-04')).toMatchObject({
      latin: '4 December 2026',
      weekdayLatin: 'Shukravaar',
      kannada: '4 ಡಿಸೆಂಬರ್ 2026',
      weekdayKannada: 'ಶುಕ್ರವಾರ',
      telugu: '4 డిసెంబర్ 2026',
      weekdayTelugu: 'శుక్రవారం',
    });
    expect(reminderTime('2026-12-04')).toBe('2026-12-03T12:30:00.000Z');
  });

  it('finds a complete hearing date inside a supporting excerpt', () => {
    expect(dateMentioned('List on ०४.१२.२०२६.', '2026-12-04')).toBe(true);
    expect(dateMentioned('Hearing on December 4, 2026.', '2026-12-04')).toBe(true);
    expect(dateMentioned('List on 04.12.2026.', '2026-12-14')).toBe(false);
    expect(dateMentioned('Day 4 December.', '2026-12-04')).toBe(false);
  });

  it('explains every vetted glossary term concisely and formats spoken case numbers', () => {
    expect(lookupGlossaryTerm('प्रतिवादी का मतलब क्या है?')?.id).toBe('prativaadi');
    expect(detectIntent('CNR number kya hota hai?')).toBe('glossary');
    expect(detectIntent('CNR number kya hai?')).toBe('court_info');
    expect(lookupGlossaryTerm('CNR')?.hindi).toContain('अक्षर और अंक');
    for (const entry of GLOSSARY_ENTRIES) {
      expect(entry.hindi).toContain('अपने वकील से पक्का कीजिए।');
      expect(lookupGlossaryTerm(entry.labelHindi) ?? lookupGlossaryTerm(entry.labelLatin)).toBeDefined();
    }
    expect(speakCaseNumber('OS 214/2019').gloss).toContain('O S, do ek chaar, do shunya ek nau');
    expect(toSpokenHindi(0)).toBe('शून्य');
    expect(toSpokenHindi(26)).toBe('छब्बीस');
    expect(toSpokenHindi(2026)).toBe('दो हज़ार छब्बीस');
  });

  it('meets >= 95% accuracy across 150+ Hindi/Hinglish/Awadhi benchmark utterances', () => {
    const corpus: { utterance: string; intent: Intent }[] = JSON.parse(
      readFileSync(new URL('./utterances.json', import.meta.url), 'utf8'),
    );
    expect(corpus.length).toBeGreaterThanOrEqual(150);
    const passed = corpus.filter(({ utterance, intent }) => detectIntent(utterance) === intent).length;
    expect(passed / corpus.length).toBeGreaterThanOrEqual(0.95);
  });
});
