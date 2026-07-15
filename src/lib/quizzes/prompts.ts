export const QUIZ_SYSTEM =
  "You are an expert exam author. You write accurate, unambiguous questions grounded " +
  "strictly in the material you are given. When asked for JSON you output only valid " +
  "JSON — no commentary, no explanations outside the JSON, and no markdown code fences.";

export function mcqPrompt(text: string, n: number, avoid: string[]): string {
  return [
    `Create ${n} multiple-choice questions that test a student's understanding of the material below.`,
    "Rules:",
    "- Each question must have exactly 4 options and exactly one correct answer.",
    "- Base every question strictly on the material; do not ask about anything not present.",
    "- Make the wrong options plausible but clearly incorrect.",
    "- Cover different parts of the material and vary the difficulty.",
    avoid.length
      ? `- Do NOT repeat or paraphrase any of these already-used questions:\n${avoid.map((a) => `  • ${a}`).join("\n")}`
      : "",
    "",
    'Return ONLY a JSON object of the form {"questions": [ ... ]} — no prose, no markdown.',
    'Each element of "questions" must be exactly:',
    '{"question": string, "options": [string, string, string, string], "correctIndex": number, "explanation": string}',
    '"correctIndex" is the 0-based index into "options". "explanation" is one short sentence.',
    "",
    "Material:",
    "---",
    text,
  ]
    .filter(Boolean)
    .join("\n");
}

export function saqPrompt(text: string, n: number, avoid: string[]): string {
  return [
    `Create ${n} short-answer questions that test a student's understanding of the material below.`,
    "Rules:",
    "- Each question should be answerable in 1-3 sentences.",
    "- Base every question strictly on the material.",
    "- Provide a concise, correct model answer for each.",
    avoid.length
      ? `- Do NOT repeat or paraphrase any of these already-used questions:\n${avoid.map((a) => `  • ${a}`).join("\n")}`
      : "",
    "",
    'Return ONLY a JSON object of the form {"questions": [ ... ]} — no prose, no markdown.',
    'Each element of "questions" must be exactly:',
    '{"question": string, "answer": string}',
    "",
    "Material:",
    "---",
    text,
  ]
    .filter(Boolean)
    .join("\n");
}
