import fs from "node:fs";
import path from "node:path";
import type { Locator, Page } from "@playwright/test";
import { apiFromPage, expect, noteRow, readRunState, test, updateRunState } from "./helpers";
import { FIXTURE_FILES, SCREENS_DIR, WIKI_URL, noteTitleOf } from "./paths";

test.describe.configure({ mode: "serial" });

/** Free-tier courtesy: at least this long between two chat sends. */
const SEND_SPACING_MS = 3_500;
const REPLY_TIMEOUT = 120_000;
let lastSend = 0;

const MODEL_LABELS = ["Qwen (fast responses)", "GPT (deeper analysis)"];
const MODEL_HELPERS = ["Quick answers for everyday questions", "Slower, more thorough explanations"];
const TECHNICAL_NAMES = /qwen[-\d.]|gpt-oss|llama/i;

function noteId(kind: "csv" | "pptx" | "url"): string {
  const id = readRunState().notes[kind];
  expect(id, `the ${kind} note from notes.spec.ts`).toBeTruthy();
  return id!;
}

const assistantMessages = (page: Page) => page.getByTestId("chat-message-assistant");
const badgesIn = (message: Locator) => message.getByRole("link", { name: /^Source S\d+:/ });

/** Every citation link (inline badges and the sources row) of one answer, as hrefs + labels. */
async function citationsOf(message: Locator): Promise<{ href: string; label: string; target: string | null }[]> {
  return message.locator("a").evaluateAll((links) =>
    links.map((a) => ({
      href: a.getAttribute("href") ?? "",
      label: a.getAttribute("aria-label") ?? a.textContent ?? "",
      target: a.getAttribute("target"),
    })),
  );
}

/**
 * Opens /chat and waits until it is interactive. The page's own model fetch is the hydration signal:
 * before it lands React has not attached the input's handlers, so typing and Enter do nothing.
 */
async function openChat(page: Page, query = ""): Promise<void> {
  const models = page.waitForResponse((r) => r.url().includes("/api/chat/models"), { timeout: 120_000 });
  await page.goto(`/chat${query}`, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("textbox", { name: "Message" })).toBeEnabled({ timeout: 120_000 });
  await models;
  // The picker renders the fetched labels once hydrated.
  await expect(page.getByRole("button", { name: "Model", exact: true })).toHaveText(MODEL_LABELS[0], { timeout: 60_000 });
}

/** Sends one message and waits for the streamed reply to finish; returns the newest assistant message. */
async function ask(page: Page, text: string): Promise<Locator> {
  const wait = lastSend + SEND_SPACING_MS - Date.now();
  if (wait > 0) await page.waitForTimeout(wait);
  const before = await assistantMessages(page).count();
  const input = page.getByRole("textbox", { name: "Message" });
  await input.fill(text);
  await input.press("Enter");
  lastSend = Date.now();
  await expect(page.getByRole("button", { name: "Stop generating" })).toBeHidden({ timeout: REPLY_TIMEOUT });
  const log = page.getByRole("log", { name: "Conversation" });
  await expect(log.getByRole("alert"), "chat error banner").toHaveCount(0);
  await expect(assistantMessages(page)).toHaveCount(before + 1);
  await recordConversation(page);
  return assistantMessages(page).last();
}

/**
 * The conversation this chat is saved under. The page adopts its id mid-stream and puts it in `?c=`
 * via router.replace, which in dev waits on an RSC round-trip, so the URL can lag the reply; the
 * conversations API is the fallback.
 */
async function recordConversation(page: Page): Promise<string> {
  let id = new URL(page.url()).searchParams.get("c");
  if (!id) {
    id = await page
      .waitForFunction(() => new URL(location.href).searchParams.get("c"), null, { timeout: 30_000 })
      .then((handle) => handle.jsonValue() as Promise<string>)
      .catch(() => null);
  }
  if (!id) {
    const { body } = await apiFromPage(page, "GET", "/api/chat/conversations");
    id = (body as { conversations?: { _id: string }[] }).conversations?.[0]?._id ?? null;
  }
  expect(id, "the reply was not saved under any conversation").toBeTruthy();
  updateRunState((s) => void (s.conversations.includes(id!) || s.conversations.push(id!)));
  return id!;
}

async function selectScope(page: Page, title: string): Promise<void> {
  await page.getByRole("button", { name: /^Note scope:/ }).click();
  await page.getByRole("listbox", { name: "Notes to search" }).getByRole("option", { name: title }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Note scope: 1 note" })).toBeVisible();
}

test("model picker shows plain labels, a token meter, and no technical model names", async ({ page }) => {
  await openChat(page);
  const picker = page.getByRole("button", { name: "Model", exact: true });
  await expect(picker).toHaveText(MODEL_LABELS[0]);
  await picker.click();
  const options = page.getByRole("listbox", { name: "Models" }).getByRole("option");
  await expect(options).toHaveCount(2);
  for (let i = 0; i < 2; i++) {
    await expect(options.nth(i)).toContainText(MODEL_LABELS[i]);
  }
  await page.keyboard.press("Escape");

  // Token meter: "<label>: X of Y tokens used today \u00b7 resets at <time>".
  await expect(page.getByTestId("usage-meter-text")).toHaveText(
    /^Qwen \(fast responses\): [\d,]+ of [\d,]+ tokens used today \u00b7 resets at .+/,
  );

  for (const url of ["/chat", "/notes"]) {
    if (url !== "/chat") await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.waitForLoadState("networkidle").catch(() => {});
    const text = await page.locator("body").innerText();
    expect(text, `technical model names on ${url}`).not.toMatch(TECHNICAL_NAMES);
  }
});

test("a CSV question streams a grounded answer citing the CSV rows; a follow-up stays on topic", async ({ page }) => {
  const csvId = noteId("csv");
  await openChat(page);
  const answer = await ask(page, "Which element is used for glowing red advertising signs, and what is its atomic number?");
  await expect(answer).toContainText(/neon/i);
  await expect(badgesIn(answer).first()).toBeVisible();
  const cites = await citationsOf(answer);
  const csvCites = cites.filter((c) => c.href === `/notes?focus=${csvId}`);
  expect(csvCites.length, JSON.stringify(cites)).toBeGreaterThan(0);
  // The location label of a CSV citation names its rows.
  expect(csvCites.some((c) => /Row/.test(c.label) && c.label.includes(noteTitleOf(FIXTURE_FILES.csv))), JSON.stringify(csvCites)).toBe(
    true,
  );

  const followUp = await ask(page, "explain that simpler");
  await expect(followUp).toContainText(/neon/i);
  const followCites = await citationsOf(followUp);
  test.info().annotations.push({ type: "follow-up citations", description: String(followCites.length) });
  expect(followCites.length, "the follow-up answer has citations").toBeGreaterThan(0);

  // Clicking the CSV badge opens the note in Studyify, focused.
  await badgesIn(answer).filter({ hasText: /S\d+/ }).and(page.locator(`a[href="/notes?focus=${csvId}"]`)).first().click();
  await expect(page).toHaveURL(new RegExp(`/notes\\?focus=${csvId}`));
  await expect(noteRow(page, csvId)).toHaveAttribute("aria-current", "true");
});

test('"hi" gets a friendly reply, not a "couldn\'t find" answer', async ({ page }) => {
  await openChat(page);
  const reply = await ask(page, "hi");
  await expect(reply).not.toBeEmpty();
  await expect(reply).not.toContainText(/couldn.t find/i);
  expect(await badgesIn(reply).count()).toBe(0);
});

test("a question about the web page cites it with a link that opens the page in a new tab", async ({ page }) => {
  noteId("url");
  await openChat(page);
  const answer = await ask(page, "According to the web page about mitochondria, how long and how wide is a typical mitochondrion?");
  const external = answer.locator(`a[href="${WIKI_URL}"]`);
  await expect(external.first()).toBeVisible();
  for (const a of await external.all()) {
    await expect(a).toHaveAttribute("target", "_blank");
    await expect(a).toHaveAttribute("rel", /noopener/);
  }
});

test("scoping the chat to the CSV note cites only that note", async ({ page }) => {
  const csvId = noteId("csv");
  await openChat(page);
  await selectScope(page, noteTitleOf(FIXTURE_FILES.csv));
  const answer = await ask(page, "Which elements are gases at room temperature, and what is oxygen used for?");
  const cites = await citationsOf(answer);
  expect(cites.length, "scoped answer has citations").toBeGreaterThan(0);
  expect(cites.filter((c) => c.href !== `/notes?focus=${csvId}`), JSON.stringify(cites)).toEqual([]);
});

test("an Urdu message and its reply render with dir=auto", async ({ page }) => {
  await openChat(page);
  const urdu = "نیون گیس کس چیز میں استعمال ہوتی ہے؟"; // "What is neon gas used for?"
  const reply = await ask(page, urdu);
  const userBubble = page.getByTestId("chat-message-user").last().locator("div[dir]");
  await expect(userBubble).toHaveAttribute("dir", "auto");
  await expect(userBubble).toHaveText(urdu);
  await expect(reply.locator("div[dir]").first()).toHaveAttribute("dir", "auto");
  const replyText = await reply.innerText();
  test.info().annotations.push({ type: "urdu reply has Urdu script", description: String(/[؀-ۿ]/.test(replyText)) });
});

test("Stop mid-stream keeps the partial reply, also after a reload", async ({ page }) => {
  await openChat(page);
  const wait = lastSend + SEND_SPACING_MS - Date.now();
  if (wait > 0) await page.waitForTimeout(wait);
  const input = page.getByRole("textbox", { name: "Message" });
  await input.fill(
    "Using my notes, write a very long and detailed essay (at least 800 words) on the light-dependent reactions and the Calvin cycle, covering every step.",
  );
  await input.press("Enter");
  lastSend = Date.now();
  // Stop as soon as the first words are on screen.
  await page.waitForFunction(
    () => {
      const els = document.querySelectorAll('[data-testid="chat-message-assistant"]');
      const last = els[els.length - 1] as HTMLElement | undefined;
      return !!last && last.innerText.trim().length > 0;
    },
    null,
    { timeout: REPLY_TIMEOUT, polling: "raf" },
  );
  const stop = page.getByRole("button", { name: "Stop generating" });
  const stoppedInTime = await stop.isVisible();
  if (stoppedInTime) await stop.click();
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible({ timeout: 30_000 });
  const partial = (await assistantMessages(page).last().innerText()).trim();
  expect(partial.length).toBeGreaterThan(0);
  test.info().annotations.push({ type: "stop", description: `clicked mid-stream: ${stoppedInTime}; partial ${partial.length} chars` });
  expect(stoppedInTime, "the reply was still streaming when Stop was clicked").toBe(true);

  const conversation = await recordConversation(page);
  // The server persists the partial reply when the stream ends (onEnd); give it a moment.
  await page.waitForTimeout(3_000);
  await openChat(page, `?c=${conversation}`);
  const saved = assistantMessages(page).last();
  await expect(saved).toBeVisible();
  const head = partial.slice(0, 20);
  await expect(saved).toContainText(head);
  await expect(saved).toContainText("Reply stopped early.");
});

test("after the PPTX note is deleted, its question no longer cites it", async ({ page }) => {
  const pptxId = noteId("pptx");
  const question = "In the Calvin cycle, what does the enzyme RuBisCO do?";
  const pptxHref = `/notes?focus=${pptxId}`;

  await openChat(page);
  const before = await ask(page, question);
  const citesBefore = await citationsOf(before);
  expect(citesBefore.some((c) => c.href === pptxHref), JSON.stringify(citesBefore)).toBe(true);

  await page.goto("/notes", { waitUntil: "domcontentloaded" });
  const row = noteRow(page, pptxId);
  await row.getByRole("button", { name: "Delete" }).click();
  await row.getByRole("group", { name: /Confirm deleting/ }).getByRole("button", { name: "Delete" }).click();
  await expect(row).toHaveCount(0);
  updateRunState((s) => {
    delete s.notes.pptx;
    s.deletedNotes = [...(s.deletedNotes ?? []), pptxId];
  });

  await openChat(page);
  const after = await ask(page, question);
  const citesAfter = await citationsOf(after);
  expect(citesAfter.filter((c) => c.href === pptxHref)).toEqual([]);
});

test("screenshots of /notes and /chat: light, dark and 360 px", async ({ page }) => {
  fs.mkdirSync(SCREENS_DIR, { recursive: true });
  const conversation = readRunState().conversations[0];
  const shots: { name: string; theme: "light" | "dark"; width: number }[] = [
    { name: "light", theme: "light", width: 1280 },
    { name: "dark", theme: "dark", width: 1280 },
    { name: "360", theme: "dark", width: 360 },
  ];
  for (const shot of shots) {
    await page.setViewportSize({ width: shot.width, height: shot.width === 360 ? 780 : 900 });
    await page.addInitScript((theme) => localStorage.setItem("theme", theme), shot.theme);
    for (const [name, url] of [
      ["notes", "/notes"],
      ["chat", conversation ? `/chat?c=${conversation}` : "/chat"],
    ] as const) {
      await page.goto(url, { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("networkidle").catch(() => {});
      await expect(page.locator("html")).toHaveClass(new RegExp(`\\b${shot.theme}\\b`));
      await page.waitForTimeout(1_000);
      await page.screenshot({ path: path.join(SCREENS_DIR, `e2e-${name}-${shot.name}.png`) });
    }
  }
});

// Plain-language helper line under each model label (the picker's specified copy; it was once dropped
// by the chat page, which passed only id + label to the input).
test("model picker shows a helper line under each model", async ({ page }) => {
  await openChat(page);
  await page.getByRole("button", { name: "Model", exact: true }).click();
  const options = page.getByRole("listbox", { name: "Models" }).getByRole("option");
  await expect(options).toHaveCount(2);
  const texts = await options.allInnerTexts();
  for (let i = 0; i < 2; i++) {
    expect(texts[i], `helper line under ${MODEL_LABELS[i]}`).toContain(MODEL_HELPERS[i]);
  }
});
