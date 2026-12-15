import { describe, it, expect, vi, afterEach } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
import { __setModelFactoryForTests } from "@/lib/ai/models";
import { routeQuery, classifyWithModel, ROUTER_MAX_OUTPUT_TOKENS } from "./router";

/** A TokenMeter whose reservations are recorded; `room` false refuses them. */
function testMeter(room = true) {
  const lease = { reserved: 0, commit: vi.fn(async () => null), release: vi.fn(async () => {}) };
  const usage = { modelId: "qwen-3.8-27b" as const, label: "Qwen (fast responses)", used: 50_000, allowance: 50_000, resetAt: "2099-01-01T00:00:00.000Z" };
  const reserve = vi.fn(async (estimate: number) =>
    room ? { ok: true as const, lease: { ...lease, reserved: estimate }, usage } : { ok: false as const, usage },
  );
  return { meter: { reserve }, reserve, lease };
}

const history = [
  { role: "user" as const, text: "What is mitosis?" },
  { role: "assistant" as const, text: "Mitosis is cell division." },
];

function mk(result: { intent: string; standaloneQuery: string } | Error) {
  return vi.fn(async () => {
    if (result instanceof Error) throw result;
    return result as never;
  });
}

describe("routeQuery heuristics", () => {
  it.each(["hi", "hello!", "thanks", "ok cool", "good morning", "Thank you!!", "hey \u{1F44B}"])(
    "%s is chitchat without classify",
    async (message) => {
      const classify = mk({ intent: "search", standaloneQuery: "x" });
      const r = await routeQuery({ message, history }, { classify });
      expect(r).toEqual({ intent: "chitchat", query: message });
      expect(classify).not.toHaveBeenCalled();
    },
  );

  it.each(["salam", "assalam o alaikum", "shukriya", "السلام علیکم", "شکریہ", "theek hai"])(
    "urdu greeting %s is chitchat",
    async (message) => {
      const classify = mk({ intent: "search", standaloneQuery: "x" });
      expect((await routeQuery({ message, history: [] }, { classify })).intent).toBe("chitchat");
      expect(classify).not.toHaveBeenCalled();
    },
  );

  it("content words make it search", async () => {
    const classify = mk({ intent: "search", standaloneQuery: "x" });
    const r = await routeQuery({ message: "hi, what is osmosis?", history: [] }, { classify });
    expect(r).toEqual({ intent: "search", query: "hi, what is osmosis?" });
    expect(classify).not.toHaveBeenCalled();
  });

  it("no history: search with raw query, no classify", async () => {
    const classify = mk({ intent: "followup", standaloneQuery: "x" });
    const r = await routeQuery({ message: "what is mitosis", history: [] }, { classify });
    expect(r).toEqual({ intent: "search", query: "what is mitosis" });
    expect(classify).not.toHaveBeenCalled();
  });

  it("long self-contained message with history skips classify", async () => {
    const classify = mk({ intent: "followup", standaloneQuery: "x" });
    const message = "Describe the stages of photosynthesis in chloroplasts of plant leaves please";
    const r = await routeQuery({ message, history }, { classify });
    expect(r).toEqual({ intent: "search", query: message });
    expect(classify).not.toHaveBeenCalled();
  });
});

describe("routeQuery classifier", () => {
  it("followup uses the rewritten query", async () => {
    const classify = mk({ intent: "followup", standaloneQuery: "mitosis explained simply" });
    const r = await routeQuery({ message: "explain that simpler", history }, { classify });
    expect(classify).toHaveBeenCalledTimes(1);
    expect(r).toEqual({ intent: "followup", query: "mitosis explained simply" });
  });

  it("empty rewrite falls back to raw message", async () => {
    const classify = mk({ intent: "followup", standaloneQuery: "  " });
    const r = await routeQuery({ message: "explain that simpler", history }, { classify });
    expect(r).toEqual({ intent: "followup", query: "explain that simpler" });
  });

  it("classifier chitchat -> chitchat with raw message", async () => {
    const classify = mk({ intent: "chitchat", standaloneQuery: "" });
    const r = await routeQuery({ message: "who are you", history }, { classify });
    expect(r).toEqual({ intent: "chitchat", query: "who are you" });
  });

  it.each(["thanks, now explain mitosis", "how are you able to divide cells"])(
    "a classifier chitchat verdict for the longer message %j is treated as search",
    async (message) => {
      const classify = mk({ intent: "chitchat", standaloneQuery: "" });
      const r = await routeQuery({ message, history }, { classify });
      expect(r).toEqual({ intent: "search", query: message });
    },
  );

  it("classifier search uses its standalone query", async () => {
    const classify = mk({ intent: "search", standaloneQuery: "meiosis stages" });
    const r = await routeQuery({ message: "what about meiosis", history }, { classify });
    expect(r).toEqual({ intent: "search", query: "meiosis stages" });
  });

  it("error -> search with raw message", async () => {
    const r = await routeQuery({ message: "explain that", history }, { classify: mk(new Error("boom")) });
    expect(r).toEqual({ intent: "search", query: "explain that" });
  });

  it("timeout -> search with raw message", async () => {
    const classify = vi.fn(
      (_i: unknown, signal?: AbortSignal) =>
        new Promise<never>((_res, rej) => signal?.addEventListener("abort", () => rej(new Error("aborted")))),
    );
    const r = await routeQuery({ message: "explain that", history }, { classify: classify as never, timeoutMs: 20 });
    expect(r).toEqual({ intent: "search", query: "explain that" });
  });

  it("passes the token meter through to the classifier", async () => {
    const classify = mk({ intent: "search", standaloneQuery: "meiosis stages" });
    const { meter } = testMeter();
    await routeQuery({ message: "what about meiosis", history }, { classify, meter });
    expect(classify).toHaveBeenCalledWith(expect.anything(), expect.any(AbortSignal), meter);
  });

  it("invalid output -> search with raw message", async () => {
    const classify = vi.fn(async () => ({ intent: "weird" }) as never);
    const r = await routeQuery({ message: "explain that", history }, { classify });
    expect(r).toEqual({ intent: "search", query: "explain that" });
  });
});

describe("classifyWithModel", () => {
  afterEach(() => {
    __setModelFactoryForTests(null);
    vi.unstubAllEnvs();
  });

  it("parses structured output from the model and sends truncated history", async () => {
    vi.stubEnv("GROQ_API_KEY", "k");
    const model = new MockLanguageModelV4({
      doGenerate: async () => ({
        content: [{ type: "text", text: JSON.stringify({ intent: "followup", standaloneQuery: "mitosis simply" }) }],
        finishReason: { unified: "stop", raw: "stop" },
        usage: {
          inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 1, text: 1, reasoning: 0 },
        },
        warnings: [],
      }),
    });
    __setModelFactoryForTests(() => model);
    const long = "x".repeat(2000);
    const out = await classifyWithModel({
      message: "explain that simpler",
      history: Array.from({ length: 9 }, (_, i) => ({ role: "user" as const, text: i === 8 ? long : `t${i}` })),
    });
    expect(out).toEqual({ intent: "followup", standaloneQuery: "mitosis simply" });
    const prompt = JSON.stringify(model.doGenerateCalls[0].prompt);
    expect(prompt).not.toContain("t2");
    expect(prompt).toContain("t3");
    expect(prompt).not.toContain("x".repeat(600));
  });

  function routerModel(doGenerate: MockLanguageModelV4["doGenerate"]) {
    vi.stubEnv("GROQ_API_KEY", "k");
    const model = new MockLanguageModelV4({ doGenerate });
    __setModelFactoryForTests(() => model);
    return model;
  }
  const answer = (text: string) => async () => ({
    content: [{ type: "text" as const, text }],
    finishReason: { unified: "stop" as const, raw: "stop" },
    usage: {
      inputTokens: { total: 210, noCache: 210, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 40, text: 10, reasoning: 30 },
    },
    warnings: [],
  });

  it("reserves prompt chars / 4 + its max output before the call, caps the output, and commits the reported tokens", async () => {
    const model = routerModel(answer(JSON.stringify({ intent: "search", standaloneQuery: "q" })));
    const { meter, reserve, lease } = testMeter();
    await classifyWithModel({ message: "what about it", history: [] }, undefined, meter);
    const [estimate] = reserve.mock.calls[0];
    expect(estimate).toBeGreaterThan(ROUTER_MAX_OUTPUT_TOKENS);
    expect(model.doGenerateCalls[0].maxOutputTokens).toBe(ROUTER_MAX_OUTPUT_TOKENS);
    expect(lease.commit).toHaveBeenCalledWith(250);
  });

  it("a refused reservation: no model call, and routeQuery falls back to search", async () => {
    const model = routerModel(answer("{}"));
    const { meter } = testMeter(false);
    await expect(classifyWithModel({ message: "x", history: [] }, undefined, meter)).rejects.toThrow(/allowance/);
    expect(model.doGenerateCalls).toHaveLength(0);
    const r = await routeQuery({ message: "explain that", history }, { meter });
    expect(r).toEqual({ intent: "search", query: "explain that" });
  });

  it("a failure after the request was sent (unusable output) still charges the estimate", async () => {
    routerModel(answer("not json at all"));
    const { meter, reserve, lease } = testMeter();
    await expect(classifyWithModel({ message: "x", history: [] }, undefined, meter)).rejects.toThrow();
    expect(lease.commit).toHaveBeenCalledWith(reserve.mock.calls[0][0]);
    expect(lease.release).not.toHaveBeenCalled();
  });

  it("no provider answered (chain error): the reservation is released", async () => {
    routerModel(async () => {
      throw Object.assign(new Error("rate limited"), { statusCode: 429 });
    });
    const { meter, lease } = testMeter();
    await expect(classifyWithModel({ message: "x", history: [] }, undefined, meter)).rejects.toThrow();
    expect(lease.release).toHaveBeenCalled();
    expect(lease.commit).not.toHaveBeenCalled();
  });
});
