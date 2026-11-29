import { lookupGlossaryTerm } from './glossary.js';
import { stripAmbientChatter } from './numbers.js';

export type AnswerIntent = 'next_date' | 'last_order' | 'documents' | 'attendance';
export type Intent =
  | AnswerIntent
  | 'summary'
  | 'court_info'
  | 'glossary'
  | 'legal_aid'
  | 'safety_money'
  | 'safety_threat'
  | 'affirm'
  | 'slower'
  | 'repeat'
  | 'callback'
  | 'end'
  | 'advice'
  | 'menu'
  | 'confirm_date'
  | 'record_question'
  | 'unknown';

const patterns: [Exclude<Intent, 'unknown'>, RegExp][] = [
  ['safety_threat', /(?:dhamki|threat|maar\s*daal|jaan\s*ka\s*khatra|hamla|police|धमकी|जान\s*का\s*खतरा|मारने\s*की|हमला)/u],
  ['safety_money', /(?:paise\s*maang|paisa\s*maang|otp\s*maang|bank\s*(?:details|account|khata)|upi\s*pin|rishwat|ghoos|पैसे\s*मांग|पैसे\s*माँग|ओटीपी\s*मांग|ओटीपी\s*माँग|रिश्वत|घूस|खाता\s*नंबर)/u],
  ['legal_aid', /(?:15100|muft\s*(?:vakil|kanooni|kaanooni|madad|sahayata)|free\s*(?:legal\s*aid|lawyer)|legal\s*aid\s*helpline|मुफ्त\s*(?:वकील|कानूनी)|मुफ़्त\s*(?:वकील|कानूनी)|कानूनी\s*मदद\s*चाहिए|ಉಚಿತ\s*(?:ವಕೀಲ|ಕಾನೂನು\s*(?:ಸಹಾಯ|ನೆರವು))|ఉచిత\s*(?:న్యాయ\s*సహాయం|వకీలు))/u],
  ['slower', /(?:dheere|dhire|aaram\s*se|aahista|slow(?:ly|er)?|धीरे|आराम\s*से|आहिस्ता)\s*(?:bolo|boliye|batao|bataiye|padho|बोलो|बोलिए|बताओ|बताइए|पढ़ो|बतावा)?|^(?:dheere|dhire|slow|slowly|धीरे|आहिस्ता|ನಿಧಾನವಾಗಿ|నెమ్మదిగా)$|(?:samajh\s*(?:me|mein)?\s*(?:nahi|nahin|na)\s*(?:aaya|aa)|(?:nahi|nahin)\s*samjh[aei]?|समझ\s*(?:में\s*)?(?:नहीं|ना)\s*(?:आया|आ)|नहीं\s*समझ[ाीे]?)|(?:समझ\s*(?:(?:में|मा)\s*)?(?:नहीं|नाहीं|ना)\s*(?:आया|आवा)|स्लो\s*बोल)|(?:ನಿಧಾನವಾಗಿ\s*(?:ಹೇಳಿ|ತಿಳಿಸಿ)|ಅರ್ಥವಾಗಲಿಲ್ಲ|నెమ్మదిగా\s*చెప్పండి|అర్థం\s*కాలేదు)/u],
  ['menu', /(?:^|\b)(?:menu|options)(?:\b|$)|(?:kya|क्या)\s*(?:kya\s*)?(?:poochh?|puchh?|puch|पूछ)\s*(?:sakt[aei]|सकते|सकता|सकती)|(?:विकल्प|मेन्यू|मेनू)\s*(?:बताओ|बताइए|क्या हैं)?|(?:options|kya bata sakti)|(?:ಆಯ್ಕೆಗಳು|ಏನು\s*ಕೇಳಬಹುದು|మెనూ|ఎంపికలు|ఏమి\s*అడగవచ్చు)/u],
  ['callback', /(?:call\s*back|कॉल\s*बैक|फोन\s*(?:करो|करवा|करना)|(?:volunteer|swayamsevak|वॉलंटियर|स्वयंसेवक|इंसान|किसी)\s+(?:से|se)|(?:kisi|insaan|aadmi|swayamsevak)\s+se\s+(?:baat|bat)|(?:baat|bat)\s+(?:karni|karwao|karvao|karao)|(?:बात|संपर्क)\s+(?:करना|करनी|कराओ)|बात करनी|(?:madad|sahayata)\s*(?:chahiye|karo|kijiye|chaahi)?|help\s*(?:chahiye|me|please)?|मदद|सहायता|human help|talk to someone|speak to someone|फोन वापस)|(?:क(?:उ|ो)नो\s*से\s*बात)|(?:(?:ಸ್ವಯಂಸೇವಕ|ವ್ಯಕ್ತಿ|ಯಾರೊಂದಿಗೆ)[^\n]{0,20}ಮಾತನಾಡ|ಮರಳಿ\s*ಕರೆ|ಸಹಾಯ\s*ಬೇಕು|(?:వాలంటీర్|మనుషులతో|ఎవరితో)[^\n]{0,20}మాట్లాడ|తిరిగి\s*కాల్|సహాయం\s*కావాలి)/u],
  ['repeat', /(?:^|\s)(?:dobara|dobaara|dubara|doobara|repeat|again|दोबारा|दुबारा)(?:\s|$)|phir\s+se|fir\s+se|फिर से|एक बार (?:और|फिर)|ek baar (?:aur|phir|fir)|once more|फिर बोलो|फिर से बतावा|सुनाई नहीं (?:दिया|देत)|sunaai nahi diya|(?:एक\s*बार\s*अउर|रिपीट)|(?:(?:ಮತ್ತೆ|ಮತ್ತೊಮ್ಮೆ|ಪುನಃ)\s*(?:ಹೇಳಿ|ತಿಳಿಸಿ)|(?:మళ్ళీ|మరోసారి)\s*చెప్పండి)/u],
  ['end', /^(?:(?:bas|बस|धन्यवाद|dhanyavaad|dhanyavad|thank you|thanks|goodbye|bye|अलविदा|ಧನ್ಯವಾದ|ನಮಸ್ಕಾರ|ధన్యవాదాలు)(?:\s+(?:ab|अब|ji|जी|बहुत|shukriya|शुक्रिया|धन्यवाद|dhanyavaad))?$)|(?:call|कॉल|फोन)?\s*(?:band karo|band kar do|बंद करो|बंद कर दो|काट दो|kaat do|hang up|end call|समाप्त करो)|(?:^|\s)(?:shukriya|शुक्रिया)(?:\s|$)|(?:ಕರೆ\s*ನಿಲ್ಲಿಸಿ|ಕರೆ\s*ಮುಗಿಸಿ|కాల్\s*ఆపండి|కాల్\s*ముగించు)/u],
  ['advice', /(?:jeet|har ja|haar ja|जीत|हार जाऊ|हार जाए|जीतेंगे|win the case|lose the case|chances|lawyer.{0,12}change|settle|samjhauta|समझौता|रणनीति|strategy|(?:kya|क्या)\s*(?:karun|karoon|karu|karna chahiye|करूँ|करूं|करना चाहिए)|what should i do|kya hoga agar|क्या होगा अगर|saza|सज़ा|सजा|consequences|vakil ka number|वकील का नंबर|lawyer contact|ಗೆಲ್ಲುತ್ತೇನಾ|ಏನು\s*ಮಾಡಬೇಕು|గెలుస్తానా|ఏమి\s*చేయాలి)/u],
  ['summary', /(?:poor[ai]|pur[ai]|sab\s*kuch|saari\s*(?:jaankari|baat)|sari\s*(?:jankari|baat)|summary|brief|पूरी\s*जानकारी|सब\s*कुछ|सारी\s*बात|सारांश)\s*(?:batao|bataiye|batawa|sunao|बताओ|बताइए|सुनाओ|बतावा)?|kal\s+kya\s+karna\s+hai|कल\s+क्या\s+करना\s+है|kya\s+karna\s+(?:padega|hoga)|क्या\s+करना\s+(?:पडेगा|होगा)|(?:mera\s+)?(?:case|mukadma|maamla)\s+(?:kahaan|kahan)\s+tak\s+pahuncha|(?:मेरा\s+)?(?:केस|मामला|मुकदमा)\s*(?:कहाँ|कहां)\s*तक\s*(?:पहुँचा|पहुंचा)|(?:(?:ಸಂಪೂರ್ಣ|ಪೂರ್ತಿ)\s*(?:ವಿವರ|ಮಾಹಿತಿ)|(?:పూర్తి|మొత్తం)\s*(?:సమాచారం|వివరాలు|వివరం))/u],
  ['court_info', /(?:kaun\s*s[aei]\s*(?:court|kachahari|kachahri)|kis\s*(?:court|kachahari|kachahri)|(?:court|kachahari|kachahri)\s*kahan|adaalat\s*(?:kahan|kaun|ka\s*naam)|(?:court|kachahari|kachahri)\s*ka\s*naam|which\s*court|cnr\s*(?:number|kya)|कौन\s*स[ाी]\s*(?:कोर्ट|अदालत|कचहरी)|किस\s*(?:कोर्ट|अदालत|कचहरी)|अदालत\s*(?:कहाँ|का नाम)|कोर्ट\s*(?:कहाँ|का नाम)|सी\s*एन\s*आर)|(?:कौन\s*(?:अदालत|कोर्ट|कचहरी)\s*(?:में|मा))|(?:(?:ಯಾವ|ಎಲ್ಲಿ)\s*(?:ನ್ಯಾಯಾಲಯ|ಕೋರ್ಟ್)|(?:ನ್ಯಾಯಾಲಯ|ಕೋರ್ಟ್)\s*(?:ಎಲ್ಲಿ|ಹೆಸರು|ಯಾವುದು)|(?:ಏ|ఏ|ఎక్కడ)\s*(?:కోర్టు|న్యాయస్థానం)|కోర్టు\s*(?:ఎక్కడ|పేరు))/u],
  ['next_date', /(?:\b(?:next|upcoming)\s+(?:court\s+|hearing\s+)?(?:date|hearing|peshi)|\bwhen\s+(?:is|do i).{0,20}(?:court|hearing|case|go)|\b(?:agli|aglee|agle|agla|aagali|agali|aagli)\s+(?:ta(?:r|ar)(?:ee|i|e|ii)kh?|taalikh|date|pe(?:s|sh)i|sunwai)|\b(?:pe(?:s|sh)i|sunvai|sunwai|tareekh|tarikh|tarik|taalikh|date|hearing|court|kachahri|kachahari|faisla|judg?ment)\s+(?:ab\s+)?(?:kab|kb|kav|baa?|kya hai|batao|bataiye|batawa)|\b(?:kab|kb)\s+(?:hai\s+|ba\s+)?(?:jaana|jana|jaay|jaai|bulaya|lagi|lage|court|kachahri|date|peshi|tareekh|laagal)|(?:case|maamla|mukadma)\s+kab\s+(?:lagi|lage|hai)|(?:hamka|humka)\s+kab\s+(?:jaay|jaai|jana|jaana)|\b(?:jana|jaana|jaay|jaai)\s+kab|suniwai kab|aage ki tar|court (?:ki )?date|hearing date|अगली\s*(?:तारीख|तारिक|तालीख|डेट|पेशी|सुनवाई)|अगला\s*(?:तारीख|तारिक|डेट)|(?:पेशी|सुनवाई|तारीख|तारिक|तालीख|डेट|कोर्ट|कचहरी|फैसला|फ़ैसला)\s*(?:अब\s*)?(?:कब|बा|क्या है|बताओ|बताइए|बतावा)|कब\s*(?:जाना|जाय|जाए|जाई|बुलाया|लगी|लगे|पेशी|सुनवाई|तारीख|तारिक|लागल|कोर्ट|कचहरी)|हमका\s*कब\s*(?:जाय|जाए)|मेरी\s*तारीख|आगे की तारीख|अगली\s+date|next\s+तारीख)|(?:नेक्स्ट\s*(?:हियरिंग|डेट|पेशी)|तारीखिया\s*(?:कब|का)\s*परी)|(?:ಮುಂದಿನ\s*(?:ದಿನಾಂಕ|ವಿಚಾರಣೆ)|ಯಾವಾಗ\s*ಹೋಗಬೇಕು|yavaga|mundina\s*dinanka|ತದುಪರಿ|తదుపరి\s*(?:విచారణ\s*)?(?:తేదీ|విచారణ)|విచారణ\s*తేదీ\s*ఎప్పుడు|ఎప్పుడు\s*వెళ్ళాలి|eppudu|tarikh\s*eppudu)/u],
  ['documents', /(?:\b(?:kya|ka|kaunse|kaunsa|kavan|kaun\s+se|kaun\s+sa|kons[eia]|kon\s+s[eia])\s+(?:kya\s+)?(?:laana|lana|laave|laye\s*ka|le\s*aawe|lekar|le\s+kar|leke|le jana|kaagaz|kagaz|kagaj|kaagaj|kaagad|kagad|paper|document|dastaavez|dastavez|jama)|\b(?:documents?|papers?|certified copy|khatauni|kagaz|kagaj|kaagaz|kaagad|kagad|dastavez|directions?|instructions?)\b|what (?:do i|should i|to) (?:bring|file|take)|(?:कौन|कवन|कउन|का)\s*(?:सा|सी|से)?\s*(?:कागज|कागज़|कागद|दस्तावेज|पेपर|नकल|लाए\s*का|लावे\s*का)|क्या\s*(?:लाना|लानी|लाए\s*का|लावे|ले जाना|ले\s*कर|लेके|जमा करना)|कागज|कागज़|कागद|कागजात|दस्तावेज|खतौनी|पेपर|दाखिल|(?:नकल|लानी)\s*(?:कौन|क्या|है))|(?:(?:का|क्या)(?:\s*का)?\s*(?:लइके\s*जाई|लेके\s*जाई|जमा\s*कर(?:ना|े|ें)|फाइल\s*करना)|डॉक्?यूमेंट्स?|खटौनी\s*लाव)|(?:ದಾಖಲೆ|ಏನು\s*ತರಬೇಕು|ಪತ್ರಗಳು|పత్రాలు|ఏమి\s*తీసుకురావాలి|కాగితాలు)/u],
  ['attendance', /(?:\b(?:khud|svayam|swayam|personally|in person|personal attendance|hazir|haazir|hajir|upasthit|present myself)\b|\b(?:haaziri|haziri|hajiri)\b.*?(?:zaroori|jaruri|anivarya|hai)|\b(?:jana|jaana|aana|an[aā])\s+(?:zaroori|jaruri|padega|hai mujhe|hai kya|ke pari)|(?:mujhe|mjhe|hamka|humka)\s+(?:khud\s+)?(?:jana|jaana|jaye|jaay|aana)\s+(?:hai|hoga|padega|ke pari)|need\s+to\s+(?:go|attend|appear)|do i (?:have|need) to (?:go|attend|appear)|must i (?:go|attend|appear)|खुद|स्वयं|हाजिर|उपस्थित|(?:जाना|आना|जाए|जाय)\s*(?:है|पडेगा|के परी|जरूरी)|हाजिरी|अनिवार्य)|(?:पर्सनली\s*(?:अपीयर|हाजिर)|(?:हमरे|हमारे|मेरे)\s*बिना\s*वकील\s*जा)|(?:ಸ್ವತಃ\s*ಹಾಜರಾಗ|ಖುದ್ದಾಗಿ\s*ಬರಬೇಕಾ|ಹಾಜರು|స్వయంగా\s*హాజరు|నేను\s*వెళ్ళాలా|హాజరు\s*కావాలా)/u],
  ['last_order', /(?:\b(?:pichh?l[iae]|peechhli|pichali|pichale|pichli|pichhlaka)\s+(?:bar|baar|sunwai|peshi|date|tareekh|order|aadesh)|\blast\s+(?:court\s+)?(?:hearing|order|date)|\bprevious\s+(?:hearing|order|date)|\bkya\s+(?:hua|huwa|howa|huva|bhayil|bhayal)(?:\s+tha)?|\bwhat\s+happened|(?:order|aadesh)\s+(?:mein|me|mai)\s+kya|(?:jaj|judge)\s*(?:saahab|sahab|ji)?\s*ne\s*(?:kya|ka)\s*(?:kaha|kahis|bola|likha)|पिछल[ाीे](?:का)?\s*(?:बार|सुनवाई|पेशी|आदेश|ऑर्डर|फैसला|तारीख)|(?:क्या|का)\s*(?:हुआ|भयल|भईल|कहा|कहिस|लिखा था)|(?:जज|साहब)\s*ने\s*(?:क्या|का)\s*(?:कहा|कहिस)|(?:आदेश|ऑर्डर)\s*में\s*(?:क्या|का)|पिछला\s+order|last\s+सुनवाई)|(?:पिछलका\s*(?:बार|सुनवाई|पेशी|आदेश|ऑर्डर)|जज\s*(?:साहब\s*)?(?:ने\s*)?(?:क्या|का)\s*(?:कहा|कहिस|कहिन|बोला)|(?:आदेश|ऑर्डर)\s*मा\s*(?:क्या|का))|(?:ಹಿಂದಿನ\s*(?:ವಿಚಾರಣೆ|ಆದೇಶ)|ಕಳೆದ\s*ಬಾರಿ\s*ಏನಾಯಿತು|(?:క్రితం|గత|గతంలో)\s*(?:విచారణ|ఆదేశం|ఏం\s*జరిగింది|ఏమైంది))/u],
  ['confirm_date', /(?:confirm\s*date|date\s*confirmed|noted\s*(?:the\s*)?date|तारीख़?\s*नोट|नोट\s*कर\s*ल[ाी]|ದಿನಾಂಕ\s*(?:ಗುರುತಿಸ|ದೃಢೀಕರಿಸ)|తేదీ\s*(?:గుర్తుంచు|నిర్ధారించ))/u],
  ['affirm', /^(?:ji\s*haan|haan\s*ji|haan|han|yes|जी\s*हाँ|हाँ\s*जी|हाँ|हां)$/u],
  ['next_date', /^(?:tareekh|taarikh|tarikh|tarik|taalikh|peshi|date|तारीख|तारिक|तालीख|पेशी|डेट)$/u],
];

const glossaryOverrideRe = /(?:kya\s*hota\s*hai|ka\s*matlab|matlab|kise\s*kehte|ka\s*hot|arth|samjhao|explain|what\s*(?:is|does)|क्या\s*होता\s*है|किसे\s*कहते|का\s*होत|मतलब|अर्थ|समझाओ|ಅರ್ಥ\s*ಏನು|ಎಂದರೇನು|ಏನು\s*ಎಂದರೆ|అర్థం\s*ఏమిటి|అంటే\s*ఏమిటి)/u;
const glossaryAskRe = /(?:kya\s*(?:hota\s*)?hai|ka\s*matlab|matlab|kise\s*kehte|ka\s*hot|arth|samjhao|explain|what\s*(?:is|does)|क्या\s*(?:होता\s*)?है|किसे\s*कहते|का\s*होत|मतलब|अर्थ|समझाओ|ಅರ್ಥ\s*ಏನು|ಎಂದರೇನು|ಏನು\s*ಎಂದರೆ|అర్థం\s*ఏమిటి|అంటే\s*ఏమిటి)/u;

function matchIntentText(normalized: string): Intent {
  const matched = patterns.find(([, pattern]) => pattern.test(normalized))?.[0];
  if (matched) {
    if ((matched === 'documents' || matched === 'court_info') && glossaryOverrideRe.test(normalized)
      && lookupGlossaryTerm(normalized)) return 'glossary';
    return matched;
  }
  if (glossaryAskRe.test(normalized) && lookupGlossaryTerm(normalized)) return 'glossary';
  return 'unknown';
}

export function detectIntent(text: string): Intent {
  const normalize = (value: string) => value.normalize('NFC').toLowerCase().replace(/\u093c/gu, '').replace(/[^\p{L}\p{M}\d]+/gu, ' ').trim();
  const raw = normalize(text);
  const direct = matchIntentText(raw);
  if (direct !== 'unknown') return direct;
  const stripped = normalize(stripAmbientChatter(text));
  return stripped && stripped !== raw ? matchIntentText(stripped) : 'unknown';
}
