export type AnswerIntent = 'next_date' | 'last_order' | 'documents' | 'attendance';
export type Intent = AnswerIntent | 'repeat' | 'callback' | 'end' | 'advice' | 'unknown';

const patterns: [Exclude<Intent, 'unknown'>, RegExp][] = [
  ['callback', /(?:call\s*back|कॉल\s*बैक|फोन\s*(?:करो|करवा|करना)|(?:volunteer|वॉलंटियर|स्वयंसेवक|इंसान|किसी)\s+(?:से|se)|(?:kisi|insaan|aadmi)\s+se\s+(?:baat|bat)|(?:baat|bat)\s+karni|(?:बात|संपर्क)\s+करना|बात करनी|sahayata|human help|talk to someone|speak to someone|फोन वापस)/u],
  ['repeat', /(?:^|\s)(?:dobara|dobaara|dubara|doobara|repeat|again|दोबारा|दुबारा)(?:\s|$)|phir\s+se|fir\s+se|फिर से|एक बार और|ek baar aur|once more|फिर बोलो/u],
  ['end', /^(?:(?:bas|बस|धन्यवाद|dhanyavaad|dhanyavad|thank you|thanks|goodbye|bye|अलविदा)(?:\s+(?:ab|अब|ji|जी|बहुत|shukriya|शुक्रिया))?$)|(?:call|कॉल|फोन)?\s*(?:band karo|band kar do|बंद करो|बंद कर दो|काट दो|kaat do|hang up|end call|समाप्त करो)|(?:^|\s)(?:shukriya|शुक्रिया)(?:\s|$)/u],
  ['advice', /(?:jeet|har ja|haar ja|जीत|हार जाऊ|हार जाए|जीतेंगे|win the case|lose the case|chances|lawyer.{0,12}change|settle|समझौता|रणनीति|strategy|(?:kya|क्या)\s*(?:karun|karoon|karu|karna chahiye|करूँ|करूं|करना चाहिए)|what should i do|kya hoga agar|क्या होगा अगर|saza|सज़ा|सजा|consequences|vakil ka number|वकील का नंबर|lawyer contact)/u],
  ['next_date', /(?:\b(?:next|upcoming)\s+(?:court\s+|hearing\s+)?(?:date|hearing|peshi)|\bwhen\s+(?:is|do i).{0,20}(?:court|hearing|case|go)|\b(?:agli|aglee|agle|aagali|agali|aagli)\s+(?:ta(?:r|ar)(?:ee|i|e|ii)kh?|date|pe(?:s|sh)i|sunwai)|\b(?:pe(?:s|sh)i|sunvai|sunwai|tareekh|tarikh|tarik|date|court)\s+(?:ab\s+)?(?:kab|kb|kav)|\b(?:kab|kb)\s+(?:hai\s+)?(?:jaana|jana|court|date|peshi|tareekh)|\b(?:jana|jaana)\s+kab|suniwai kab|aage ki tar|court ki date|अगली\s*(?:तारीख|डेट|पेशी|सुनवाई)|(?:पेशी|सुनवाई|तारीख|डेट|कोर्ट)\s*(?:अब\s*)?कब|कब\s*(?:जाना|पेशी|सुनवाई|तारीख|कोर्ट)|आगे की तारीख|अगली\s+date|next\s+तारीख)/u],
  ['documents', /(?:\b(?:kya|kaunse|kaunsa|kaun\s+se|kaun\s+sa|kons[eia]|kon\s+s[eia])\s+(?:kya\s+)?(?:laana|lana|lekar|leke|le jana|kaagaz|kagaz|kagaj|kaagaj|paper|document|dastaavez|dastavez|jama)|\b(?:documents?|papers?|certified copy|khatauni|kagaz|kagaj|kaagaz|dastavez|directions?|instructions?)\b|what (?:do i|should i|to) (?:bring|file|take)|कौन\s*(?:सा|से)\s*(?:कागज|कागज़|दस्तावेज|पेपर)|क्या\s*(?:लाना|ले जाना|लेकर|लेके|जमा करना)|कागज|कागज़|कागजात|दस्तावेज|खतौनी|पेपर|दाखिल)/u],
  ['attendance', /(?:\b(?:khud|svayam|swayam|personally|in person|personal attendance|hazir|haazir|hajir|upasthit|present myself)\b|\b(?:jana|jaana|aana|an[aā])\s+(?:zaroori|jaruri|padega|hai mujhe|hai kya)|need\s+to\s+(?:go|attend|appear)|do i (?:have|need) to (?:go|attend|appear)|must i (?:go|attend|appear)|खुद|स्वयं|हाजिर|उपस्थित|जाना\s*(?:है|पडेगा|जरूरी)|हाजिरी|अनिवार्य)/u],
  ['last_order', /(?:\b(?:pichh?l[iae]|peechhli|pichali|pichale|pichli)\s+(?:bar|baar|sunwai|peshi|date|tareekh|order)|\blast\s+(?:court\s+)?(?:hearing|order|date)|\bprevious\s+(?:hearing|order|date)|\bkya\s+(?:hua|huwa|howa|huva)(?:\s+tha)?|\bwhat\s+happened|order\s+(?:mein|me|mai)\s+kya|पिछल[ीे]\s*(?:बार|सुनवाई|पेशी|आदेश|तारीख)|क्या\s*(?:हुआ|लिखा था)|(?:आदेश|ऑर्डर)\s*में\s*क्या|पिछला\s+order|last\s+सुनवाई)/u],
  ['next_date', /^(?:tareekh|taarikh|tarikh|tarik|peshi|date|तारीख|पेशी|डेट)$/u],
];

export function detectIntent(text: string): Intent {
  const normalized = text.normalize('NFC').toLowerCase().replace(/\u093c/gu, '').replace(/[^\p{L}\p{M}\d]+/gu, ' ').trim();
  return patterns.find(([, pattern]) => pattern.test(normalized))?.[0] ?? 'unknown';
}
