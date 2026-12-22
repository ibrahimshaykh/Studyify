// Answer checks for the RAG eval probes (scripts/rag-eval.ts): a "not in your notes" disclaimer in
// English, Urdu script, Roman Urdu or Arabic, and a reply in Arabic where Urdu (or anything else) was due.
// Non-ASCII is written as \u escapes; the readable forms are in the comments.

const EN = [
  "couldn['’]?t find",
  "could not find",
  "can['’]?t find",
  "cannot find",
  "(?:isn['’]?t|is not|wasn['’]?t|was not|aren['’]?t|are not) (?:in|covered in|mentioned in) your notes",
  "not (?:found )?in your notes",
  "no relevant notes",
  "your notes don['’]?t",
  "your notes do not",
  "don['’]?t have (?:any )?(?:notes|information)",
  "do not have (?:any )?(?:notes|information)",
];
const ROMAN_URDU = [
  "nahi?n? mil(?:a|i|e|\\s*sak)", // nahi mila / nahin mili / nahi mil saka
  "notes? (?:mein|me|main) (?:(?:mojood|maujood) )?nahi?n?", // notes mein nahi
  "maloomat nahi?n?", // maloomat nahi
];
const URDU = [
  "نہیں مل", // nahin mil(a/i/ saka)
  "نوٹس میں (?:موجود )?نہیں", // notes mein (maujood) nahin
  "معلومات نہیں", // maloomat nahin
];
const ARABIC = [
  "لم (?:أ|ا)جد", // lam ajid (I did not find)
  "لم يتم العثور", // lam yatim al-uthur (was not found)
  "ليس(?:ت)? في ملاحظاتك", // laysa fi mulahazatik
  "غير موجود(?:ة)? في ملاحظاتك", // ghayr mawjud fi mulahazatik
  "لا توجد (?:معلومات|ملاحظات)", // la tujad ma'lumat/mulahazat
];

const DISCLAIMER = new RegExp([...EN, ...ROMAN_URDU, ...URDU, ...ARABIC].join("|"), "iu");

/** True when the answer says the material wasn't found in the student's notes (any supported language). */
export function isFalseDisclaimer(answer: string): boolean {
  return DISCLAIMER.test(answer);
}

const ARABIC_SCRIPT = /[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/gu;
// Letters only Urdu (and Persian) use: tteh, ddal, rreh, noon ghunna, do-chashmi heh, heh goal, bari yeh,
// farsi yeh, keheh, gaf, tcheh, peh, jeh.
const URDU_MARKS = /[ٹڈڑںھہۃےیکگچپژ]/gu;
// Arabic-only forms Urdu writes differently: yeh with dots, kaf, teh marbuta, alef maksura.
const ARABIC_MARKS = /[يكةى]/gu;

const count = (s: string, re: RegExp) => s.match(re)?.length ?? 0;

/** True when the answer is mostly Arabic-script text that is Arabic rather than Urdu. */
export function isArabicNotUrdu(answer: string): boolean {
  const letters = count(answer, /\p{L}/gu);
  if (letters === 0 || count(answer, ARABIC_SCRIPT) / letters <= 0.5) return false;
  return count(answer, ARABIC_MARKS) > count(answer, URDU_MARKS);
}
