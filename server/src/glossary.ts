export type GlossaryEntry = {
  id: string;
  english: string;
  labelHindi: string;
  labelLatin: string;
  patterns: RegExp[];
  hindi: string;
  gloss: string;
};

const ENTRIES: GlossaryEntry[] = [
  {
    id: 'peshi',
    english: "A hearing is a scheduled appearance before the court.",
    labelHindi: 'पेशी / सुनवाई',
    labelLatin: 'Peshi / Hearing',
    patterns: [/\bpeshi\b/i, /\bhearing\b/i, /पेशी/u, /सुनवाई/u],
    hindi: 'पेशी का मतलब वह दिन है जब अदालत में आपका मामला पुकारा जाता है। अपने वकील से पक्का कीजिए।',
    gloss: 'Peshi ka matlab woh din hai jab adaalat mein aapka maamla pukaara jaata hai. Apne vakil se pakka kijiye.',
  },
  {
    id: 'adjournment',
    english: "An adjournment moves the hearing to another date.",
    labelHindi: 'तारीख़ बढ़ना',
    labelLatin: 'Tareekh badhna / Adjournment',
    patterns: [/\badjourn(?:ed|ment)?\b/i, /\btareekh\s*badh/i, /तारीख़?\s*बढ़/u, /आगे\s*बढ़/u],
    hindi: 'तारीख़ बढ़ने का मतलब है कि अदालत ने सुनवाई आगे के दिन के लिए टाल दी है। अपने वकील से पक्का कीजिए।',
    gloss: 'Tareekh badhne ka matlab hai ki adaalat ne sunwai aage ke din ke liye taal di hai. Apne vakil se pakka kijiye.',
  },
  {
    id: 'certified_copy',
    english: "A certified copy is an official copy authenticated by the issuing authority.",
    labelHindi: 'प्रमाणित प्रति / नक़ल',
    labelLatin: 'Certified copy / Naqal',
    patterns: [/\bcertified\s*copy\b/i, /\bnaqal\b/i, /\bnakal\b/i, /\bpramanit\s*prati\b/i, /प्रमाणित\s*प्रति/u, /नकल/u, /नक़ल/u],
    hindi: 'प्रमाणित प्रति या नक़ल अदालत या तहसील के दफ़्तर से मुहर लगी सरकारी कॉपी होती है। अपने वकील से पक्का कीजिए।',
    gloss: 'Pramanit prati ya naqal adaalat ya tehsil ke daftar se muhar lagi sarkaari copy hoti hai. Apne vakil se pakka kijiye.',
  },
  {
    id: 'khatauni',
    english: "A khatauni is a land revenue record showing recorded landholdings.",
    labelHindi: 'खतौनी',
    labelLatin: 'Khatauni',
    patterns: [/\bkhatauni\b/i, /खतौनी/u, /ಖತೌನಿ/u, /ఖతౌనీ/u],
    hindi: 'खतौनी ज़मीन का सरकारी रजिस्टर रिकॉर्ड है जिसमें खातेदार का नाम और हिस्सा दर्ज होता है। अपने वकील से पक्का कीजिए।',
    gloss: 'Khatauni zameen ka sarkaari register record hai jismein khaatedaar ka naam aur hissa darj hota hai. Apne vakil se pakka kijiye.',
  },
  {
    id: 'khasra',
    english: "A khasra number identifies a particular land parcel in the revenue records.",
    labelHindi: 'खसरा',
    labelLatin: 'Khasra',
    patterns: [/\bkhasra\b/i, /खसरा/u],
    hindi: 'खसरा ज़मीन के प्लॉट नंबर और उस पर खेती या कब्ज़े का सालाना सरकारी रिकॉर्ड होता है। अपने वकील से पक्का कीजिए।',
    gloss: 'Khasra zameen ke plot number aur us par kheti ya kabze ka saalaana sarkaari record hota hai. Apne vakil se pakka kijiye.',
  },
  {
    id: 'halafnama',
    english: "An affidavit is a written statement sworn or affirmed to be true.",
    labelHindi: 'हलफ़नामा',
    labelLatin: 'Halafnama / Affidavit',
    patterns: [/\bhalafnama\b/i, /\baffidavit\b/i, /हलफनामा/u, /हलफ़नामा/u, /शपथ\s*पत्र/u],
    hindi: 'हलफ़नामा शपथ लेकर दिया गया लिखित बयान होता है जिस पर आपके हस्ताक्षर और नोटरी या ओथ कमिश्नर की मुहर होती है। अपने वकील से पक्का कीजिए।',
    gloss: 'Halafnama shapath lekar diya gaya likhit bayaan hota hai jis par aapke hastaakshar aur notary ki muhar hoti hai. Apne vakil se pakka kijiye.',
  },
  {
    id: 'warrant',
    english: "A warrant is a written court order authorising a specified action.",
    labelHindi: 'वारंट',
    labelLatin: 'Warrant',
    patterns: [/\bwarrant\b/i, /वारंट/u, /वारन्ट/u, /ವಾರಂಟ್/u, /వారెంట్/u],
    hindi: 'वारंट अदालत का लिखित आदेश होता है जो किसी व्यक्ति को पेश करने या आदेश लागू करने के लिए पुलिस को दिया जाता है। अपने वकील से पक्का कीजिए।',
    gloss: 'Warrant adaalat ka likhit aadesh hota hai jo kisi vyakti ko pesh karne ya aadesh laagoo karne ke liye police ko diya jaata hai. Apne vakil se pakka kijiye.',
  },
  {
    id: 'summon',
    english: "A summons is a formal notice to appear before the court.",
    labelHindi: 'समन',
    labelLatin: 'Summon',
    patterns: [/\bsummons?\b/i, /समन/u, /सम्मन/u, /ಸಮನ್ಸ್?/u, /సమన్లు?/u],
    hindi: 'समन अदालत की तरफ़ से भेजा गया बुलावा पत्र है जिसमें तय तारीख़ पर हाज़िर होने या जवाब देने को कहा जाता है। अपने वकील से पक्का कीजिए।',
    gloss: 'Saman adaalat ki taraf se bheja gaya bulaava patra hai jismein tay tareekh par haazir hone ko kaha jaata hai. Apne vakil se pakka kijiye.',
  },
  {
    id: 'ex_parte',
    english: "Ex parte refers to a proceeding or order made in the absence of one party.",
    labelHindi: 'एकतरफ़ा आदेश',
    labelLatin: 'Ex parte',
    patterns: [/\bex[\s-]*parte\b/i, /\bek[\s-]*tarfa\b/i, /एकतरफा/u, /एकतरफ़ा/u],
    hindi: 'एकतरफ़ा या एक्स-पार्टी का मतलब है कि दूसरा पक्ष हाज़िर नहीं हुआ और अदालत ने एक ही पक्ष की बात सुनकर कार्रवाई की। अपने वकील से पक्का कीजिए।',
    gloss: 'Ek-tarfa ya ex-parte ka matlab hai ki doosra paksh haazir nahi hua aur adaalat ne ek hi paksh ki baat sunkar kaarravaai ki. Apne vakil se pakka kijiye.',
  },
  {
    id: 'vaadi',
    english: "The plaintiff is the party who brings a civil suit.",
    labelHindi: 'वादी',
    labelLatin: 'Vaadi / Plaintiff',
    patterns: [/\bvaadi\b/i, /\bwadi\b/i, /\bplaintiff\b/i, /(?<!प्रति)वादी/u],
    hindi: 'वादी वह व्यक्ति है जिसने अदालत में सिविल मुकदमा दाखिल किया है। अपने वकील से पक्का कीजिए।',
    gloss: 'Vaadi woh vyakti hai jisne adaalat mein civil mukadma daakhil kiya hai. Apne vakil se pakka kijiye.',
  },
  {
    id: 'prativaadi',
    english: "The defendant is the party against whom a civil suit is brought.",
    labelHindi: 'प्रतिवादी',
    labelLatin: 'Prativaadi / Defendant',
    patterns: [/\bprativaadi\b/i, /\bpratiwadi\b/i, /\bdefendant\b/i, /प्रतिवादी/u],
    hindi: 'प्रतिवादी वह व्यक्ति है जिसके ख़िलाफ़ अदालत में मुकदमा दाखिल किया गया है। अपने वकील से पक्का कीजिए।',
    gloss: 'Prativaadi woh vyakti hai jiske khilaaf adaalat mein mukadma daakhil kiya gaya hai. Apne vakil se pakka kijiye.',
  },
  {
    id: 'evidence',
    english: "Evidence is material presented to establish facts in court.",
    labelHindi: 'साक्ष्य / गवाही (PE / DE)',
    labelLatin: 'Plaintiff / Defendant Evidence',
    patterns: [/\bpe\b/i, /\bde\b/i, /\bevidence\b/i, /सबूत/u, /गवाही/u, /साक्ष्य/u],
    hindi: 'पी ई का मतलब वादी के गवाह व सबूत और डी ई का मतलब प्रतिवादी के गवाह व सबूत सुनने का चरण है। अपने वकील से पक्का कीजिए।',
    gloss: 'PE ka matlab vaadi ke gawaah va saboot aur DE ka matlab prativaadi ke gawaah va saboot sunne ka charan hai. Apne vakil se pakka kijiye.',
  },
  {
    id: 'lok_adalat',
    english: "A Lok Adalat helps parties settle disputes by agreement.",
    labelHindi: 'लोक अदालत',
    labelLatin: 'Lok Adalat',
    patterns: [/\blok\s*adalat\b/i, /लोक\s*अदालत/u],
    hindi: 'लोक अदालत में दोनों पक्ष आपसी सहमति से विवाद जल्दी और बिना अतिरिक्त कोर्ट फ़ीस के सुलझा सकते हैं। अपने वकील से पक्का कीजिए।',
    gloss: 'Lok Adalat mein dono paksh aapsi sehmati se vivaad jaldi aur bina atirikt court fees ke suljha sakte hain. Apne vakil se pakka kijiye.',
  },
  {
    id: 'dlsa',
    english: "The District Legal Services Authority helps eligible people access free legal services.",
    labelHindi: 'जिला विधिक सेवा प्राधिकरण (DLSA)',
    labelLatin: 'DLSA / Legal Aid',
    patterns: [/\bdlsa\b/i, /\bnalsa\b/i, /\blegal\s*aid\b/i, /विधिक\s*सेवा/u, /मुफ्त\s*वकील/u, /मुफ़्त\s*वकील/u],
    hindi: 'डी एल एस ए ज़िले का सरकारी कानूनी सहायता दफ़्तर है जो पात्र नागरिकों को मुफ़्त वकील और सलाह देता है। अपने वकील से पक्का कीजिए।',
    gloss: 'DLSA zile ka sarkaari kaanooni sahayata daftar hai jo paatra naagrikon ko muft vakil aur salaah deta hai. Apne vakil se pakka kijiye.',
  },
  {
    id: 'stay',
    english: "A stay is a temporary pause ordered by a court.",
    labelHindi: 'स्टे / रोक आदेश',
    labelLatin: 'Stay / Injunction',
    patterns: [/\bstay\b/i, /\binjunction\b/i, /स्टे/u, /स्थगन/u],
    hindi: 'स्टे या स्थगन आदेश का मतलब है कि अदालत ने फ़िलहाल किसी काम, निर्माण या कब्ज़े पर अस्थायी रोक लगाई है। अपने वकील से पक्का कीजिए।',
    gloss: 'Stay ya sthagan aadesh ka matlab hai ki adaalat ne filhaal kisi kaam ya kabze par asthaayi rok lagaayi hai. Apne vakil se pakka kijiye.',
  },
  {
    id: 'decree',
    english: "A decree is the formal expression of a civil court decision determining rights in a suit.",
    labelHindi: 'डिक्री',
    labelLatin: 'Decree',
    patterns: [/\bdecree\b/i, /\bdikri\b/i, /डिक्री/u],
    hindi: 'डिक्री में अदालत सिविल मुकदमे में पक्षों के अधिकार तय करती है। डिक्री शुरुआती या अंतिम हो सकती है। अपने वकील से पक्का कीजिए।',
    gloss: 'Decree mein adaalat civil mukadme mein pakshon ke adhikaar tay karti hai. Decree shuruaati ya antim ho sakti hai. Apne vakil se pakka kijiye.',
  },
  {
    id: 'vakalatnama',
    english: "A vakalatnama is a written authority for a lawyer to act for a party.",
    labelHindi: 'वकालतनामा',
    labelLatin: 'Vakalatnama',
    patterns: [/\bvakalatnama\b/i, /वकालतनामा/u],
    hindi: 'वकालतनामा वह हस्ताक्षर किया काग़ज़ है जिससे आप अपने वकील को अदालत में आपकी ओर से पैरवी करने का अधिकार देते हैं। अपने वकील से पक्का कीजिए।',
    gloss: 'Vakalatnama woh hastaakshar kiya kaagaz hai jisse aap apne vakil ko pairvi karne ka adhikaar dete hain. Apne vakil se pakka kijiye.',
  },
  {
    id: 'cnr',
    english: "A CNR is the unique reference number for a case in the eCourts system.",
    labelHindi: 'सी एन आर नंबर',
    labelLatin: 'CNR Number',
    patterns: [/\bcnr\b/i, /सी\s*एन\s*आर/u],
    hindi: 'सी एन आर ई-कोर्ट्स में मामले की पहचान है। इसमें कुल सोलह अक्षर और अंक होते हैं। अपने वकील से पक्का कीजिए।',
    gloss: 'CNR eCourts mein maamle ki pehchaan hai. Isme kul solah akshar aur ank hote hain. Apne vakil se pakka kijiye.',
  },
  {
    id: 'execution',
    english: "Execution is the court process for enforcing a decree or order.",
    labelHindi: 'इजरा / निष्पादन',
    labelLatin: 'Execution / Ijra',
    patterns: [/\bexecution\b/i, /\bijra\b/i, /इजरा/u, /निष्पादन/u],
    hindi: 'इजरा या निष्पादन वह कार्रवाई है जिससे अदालत के फ़ैसले या डिक्री को असल में लागू कराया जाता है। अपने वकील से पक्का कीजिए।',
    gloss: 'Ijra ya nishpaadan woh kaarravaai hai jisse adaalat ke faisle ya decree ko asal mein laagoo karaaya jaata hai. Apne vakil se pakka kijiye.',
  },
  {
    id: 'written_statement',
    english: "A written statement is the defendant’s formal written response in a civil suit.",
    labelHindi: 'जवाब-दावा',
    labelLatin: 'Written Statement / WS',
    patterns: [/\bwritten\s*statement\b/i, /\bws\b/i, /\bjawab[\s-]*daava\b/i, /जवाब\s*दावा/u],
    hindi: 'जवाब-दावा प्रतिवादी द्वारा वादी के आरोपों का लिखित उत्तर होता है जो अदालत में दाखिल किया जाता है। अपने वकील से पक्का कीजिए।',
    gloss: 'Jawab-daava prativaadi dwaara vaadi ke aaropon ka likhit uttar hota hai jo adaalat mein daakhil kiya jaata hai. Apne vakil se pakka kijiye.',
  },
];

export function lookupGlossaryTerm(text: string): GlossaryEntry | undefined {
  const normalized = text.normalize('NFC').replace(/\u093c/gu, '');
  return ENTRIES.find((entry) => entry.patterns.some((pattern) => pattern.test(normalized)));
}

export function findGlossaryTermsInOrder(rawText: string): GlossaryEntry[] {
  const normalized = rawText.normalize('NFC').replace(/\u093c/gu, '');
  return ENTRIES.filter((entry) => entry.patterns.some((pattern) => pattern.test(normalized)));
}

export const GLOSSARY_ENTRIES = ENTRIES;
