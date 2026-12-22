import fs from "node:fs";
import { clerk } from "@clerk/testing/playwright";
import { expect, test } from "./helpers";
import { AUTH_DIR, STORAGE_STATE } from "./paths";

/**
 * Password sign-in through Clerk's browser API. Not `clerk.signIn({ strategy: "password" })`: that helper ignores
 * the sign-in status, so a new-device check (Clerk "client trust" / second factor) silently leaves the browser
 * signed out. The e2e user's `+clerk_test` email accepts Clerk's fixed test code for that step.
 * Returns only status words, never credentials.
 */
async function passwordSignIn(page: import("@playwright/test").Page, identifier: string, password: string) {
  return page.evaluate(
    async ({ identifier, password }) => {
      type Factor = { strategy: string; emailAddressId?: string };
      type SignInLike = {
        status: string | null;
        createdSessionId: string | null;
        supportedSecondFactors?: Factor[] | null;
        prepareSecondFactor: (p: { strategy: "email_code"; emailAddressId?: string }) => Promise<SignInLike>;
        attemptSecondFactor: (p: { strategy: "email_code"; code: string }) => Promise<SignInLike>;
      };
      const w = window as unknown as {
        Clerk: {
          client?: { signIn: { create: (p: object) => Promise<SignInLike> } };
          setActive: (p: { session: string | null }) => Promise<void>;
          user?: unknown;
        };
      };
      if (!w.Clerk.client) return { ok: false, steps: ["no Clerk client"] };
      const steps: string[] = [];
      try {
        let attempt = await w.Clerk.client.signIn.create({ strategy: "password", identifier, password });
        steps.push(String(attempt.status));
        if (attempt.status !== "complete") {
          const factor = attempt.supportedSecondFactors?.find((f) => f.strategy === "email_code");
          if (!factor) return { ok: false, steps };
          await attempt.prepareSecondFactor({ strategy: "email_code", emailAddressId: factor.emailAddressId });
          attempt = await attempt.attemptSecondFactor({ strategy: "email_code", code: "424242" });
          steps.push(`second factor: ${attempt.status}`);
        }
        if (attempt.status !== "complete" || !attempt.createdSessionId) return { ok: false, steps };
        await w.Clerk.setActive({ session: attempt.createdSessionId });
        return { ok: !!w.Clerk.user, steps };
      } catch (err) {
        const code = (err as { errors?: { code?: string }[] }).errors?.[0]?.code ?? "error";
        steps.push(`failed: ${code}`);
        return { ok: false, steps };
      }
    },
    { identifier, password },
  );
}

test("sign in as the e2e user", async ({ page }) => {
  fs.mkdirSync(AUTH_DIR, { recursive: true });
  // The sign-in page loads Clerk quickly (the 3D landing page at / is slow to finish loading in dev).
  await page.goto("/sign-in", { waitUntil: "domcontentloaded" });
  await clerk.loaded({ page });
  const password = process.env.E2E_CLERK_USER_PASSWORD!;
  // The dev instance may only accept the username as identifier: try the email first, then the username.
  const attempts: string[] = [];
  let signedIn = false;
  for (const identifier of [process.env.E2E_CLERK_USER_USERNAME!, "e2e_tester"]) {
    const result = await passwordSignIn(page, identifier, password);
    attempts.push(result.steps.join(" > "));
    if (result.ok) {
      signedIn = true;
      break;
    }
  }
  expect(signedIn, `Clerk password sign-in failed: ${attempts.join(" | ")}`).toBe(true);

  // The first /notes visit after `npm run dev` starts compiles it from cold (3+ min seen on this machine).
  await page.goto("/notes", { waitUntil: "domcontentloaded", timeout: 480_000 });
  await expect(page.getByRole("heading", { name: "Notes", exact: true })).toBeVisible({ timeout: 120_000 });
  await page.context().storageState({ path: STORAGE_STATE });
});
