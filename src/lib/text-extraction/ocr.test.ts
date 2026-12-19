import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const createWorkerMock = vi.fn();
vi.mock("tesseract.js", () => ({ createWorker: (...args: unknown[]) => createWorkerMock(...args) }));

import { __resetOcrWorkerForTests, ocrImageBuffer, WORKER_START_TIMEOUT_MS } from "./ocr";

const worker = (text: string) => ({
  recognize: vi.fn().mockResolvedValue({ data: { text } }),
  terminate: vi.fn().mockResolvedValue(undefined),
});

describe("OCR worker start-up", () => {
  beforeEach(() => {
    createWorkerMock.mockReset();
    __resetOcrWorkerForTests();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("caches its tesseract data in the OS temp dir, not the read-only cwd", async () => {
    createWorkerMock.mockResolvedValue(worker(" hello "));
    expect(await ocrImageBuffer(Buffer.from("img"))).toBe("hello");
    const [langs, , options] = createWorkerMock.mock.calls[0];
    expect(langs).toBe("eng");
    expect((options as { cachePath: string }).cachePath).toBe((await import("node:os")).tmpdir());
  });

  // Production, 2026-12-20: a failed load job was rethrown inside tesseract's message listener
  // ("Uncaught Exception") and the function process exited.
  it("passes an errorHandler so a failed job is never rethrown as an uncaught exception", async () => {
    createWorkerMock.mockResolvedValue(worker("x"));
    await ocrImageBuffer(Buffer.from("img"));
    const options = createWorkerMock.mock.calls[0][2] as { errorHandler?: (e: unknown) => void };
    expect(typeof options.errorHandler).toBe("function");
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => options.errorHandler!("Cannot find module")).not.toThrow();
    spy.mockRestore();
  });

  it("reuses one worker across calls", async () => {
    createWorkerMock.mockResolvedValue(worker("x"));
    await ocrImageBuffer(Buffer.from("a"));
    await ocrImageBuffer(Buffer.from("b"));
    expect(createWorkerMock).toHaveBeenCalledTimes(1);
  });

  it("does not cache a failed start: the next call starts a new worker", async () => {
    createWorkerMock.mockRejectedValueOnce(new Error("Cannot find module '..'")).mockResolvedValueOnce(worker("ok"));
    await expect(ocrImageBuffer(Buffer.from("a"))).rejects.toThrow("Cannot find module");
    expect(await ocrImageBuffer(Buffer.from("a"))).toBe("ok");
    expect(createWorkerMock).toHaveBeenCalledTimes(2);
  });

  // Production, 2026-12-20: the worker thread crashed while loading, createWorker never settled, and
  // every image note hung on "Reading…" until the 300 s function timeout.
  it("fails a start that never settles instead of hanging, and a later call retries", async () => {
    vi.useFakeTimers();
    createWorkerMock.mockReturnValueOnce(new Promise(() => {})).mockResolvedValueOnce(worker("later"));
    const hung = ocrImageBuffer(Buffer.from("a"));
    const settled = expect(hung).rejects.toThrow(/failed to start/);
    await vi.advanceTimersByTimeAsync(WORKER_START_TIMEOUT_MS + 1);
    await settled;
    vi.useRealTimers();
    expect(await ocrImageBuffer(Buffer.from("a"))).toBe("later");
  });

  it("shuts down a worker that finishes starting after the timeout", async () => {
    vi.useFakeTimers();
    const late = worker("late");
    let finish!: (w: typeof late) => void;
    createWorkerMock.mockReturnValueOnce(new Promise((r) => (finish = r)));
    const hung = ocrImageBuffer(Buffer.from("a"));
    const settled = expect(hung).rejects.toThrow(/failed to start/);
    await vi.advanceTimersByTimeAsync(WORKER_START_TIMEOUT_MS + 1);
    await settled;
    finish(late);
    await vi.advanceTimersByTimeAsync(0);
    expect(late.terminate).toHaveBeenCalled();
  });
});
