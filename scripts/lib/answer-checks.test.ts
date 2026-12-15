// @vitest-environment node
import { describe, expect, it } from "vitest";
import { isArabicNotUrdu, isFalseDisclaimer } from "./answer-checks.ts";

// The Arabic reply the eval actually got for an Urdu-script greeting (emoji removed).
const AR_REPLY =
  "وعلیکم السلام!\n\nكيف حالك؟ أنا هنا لمساعدتك في دراستك. هل تريد أن نراجع مادة معينة من ملاحظاتك، أو لديك سؤال محدد؟";
const UR_REPLY =
  "خوش آمدید! اگر آپ کے پڑھائی کے لیے کوئی اور سوال ہو یا کسی موضوع پر مدد چاہیے، تو ضرور پوچھیں۔";
const UR_GREETING =
  "وعلیکم السلام! میں آپ کی پڑھائی میں کیسے مدد کر سکتا ہوں؟";
const UR_DISCLAIMER =
  "معذرت، مجھے یہ آپ کے نوٹس میں نہیں ملا۔";
const AR_DISCLAIMER = "عذراً، لم أجد هذا في ملاحظاتك.";

describe("isFalseDisclaimer", () => {
  it.each([
    "I couldn't find this in your notes, but here is a general answer.",
    "This isn’t covered in your notes.",
    "No relevant notes were found.",
    "Maaf kijiye, yeh aapke notes mein nahi mila.",
    "Mujhe is ke baare mein maloomat nahi hai.",
    UR_DISCLAIMER,
    AR_DISCLAIMER,
  ])("flags %s", (text) => expect(isFalseDisclaimer(text)).toBe(true));

  it.each(["Hi there! How can I help you with your studies today?", "Wa alaikum assalam! Kaise madad karun?", UR_REPLY, UR_GREETING, AR_REPLY])(
    "does not flag %s",
    (text) => expect(isFalseDisclaimer(text)).toBe(false),
  );
});

describe("isArabicNotUrdu", () => {
  it("flags the Arabic reply to an Urdu greeting", () => expect(isArabicNotUrdu(AR_REPLY)).toBe(true));
  it("accepts Urdu replies", () => {
    expect(isArabicNotUrdu(UR_REPLY)).toBe(false);
    expect(isArabicNotUrdu(UR_GREETING)).toBe(false);
  });
  it("ignores English and Roman-Urdu replies, even with a few Arabic-script words", () => {
    expect(isArabicNotUrdu("Hello! How can I help?")).toBe(false);
    expect(isArabicNotUrdu(`Wa alaikum assalam (وعليكم)! How can I help with your notes today?`)).toBe(false);
    expect(isArabicNotUrdu("")).toBe(false);
  });
});
