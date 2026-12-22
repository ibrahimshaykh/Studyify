import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const uploadMock = vi.fn();
vi.mock("@vercel/blob/client", () => ({ upload: (...args: unknown[]) => uploadMock(...args) }));
vi.mock("@clerk/nextjs", () => ({ useAuth: () => ({ userId: "user_1" }) }));

import { NoteUpload } from "./note-upload";

type ProgressCb = (e: { loaded: number; total: number; percentage: number }) => void;

function reply(ok: boolean, body: unknown, status = ok ? 201 : 400) {
  return { ok, status, json: async () => body };
}

function pick(file: File) {
  fireEvent.change(screen.getByLabelText(/upload a note/i), { target: { files: [file] } });
}

function sized(name: string, type: string, size: number) {
  const f = new File(["x"], name, { type });
  Object.defineProperty(f, "size", { value: size });
  return f;
}

// fetchMock sees everything except the quota preflight, which quotaMock answers.
let fetchMock: ReturnType<typeof vi.fn>;
let quotaMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  uploadMock.mockReset();
  fetchMock = vi.fn();
  quotaMock = vi.fn(async () => reply(true, { remaining: 5, resetAt: null }, 200));
  type FetchFn = (url: string, init?: RequestInit) => Promise<unknown>;
  global.fetch = vi.fn((url: string, init?: RequestInit) =>
    url === "/api/notes/upload-quota" ? (quotaMock as unknown as FetchFn)(url, init) : (fetchMock as unknown as FetchFn)(url, init),
  ) as never;
});

describe("NoteUpload", () => {
  it("accepts CSV alongside the other note types", () => {
    render(<NoteUpload onUploaded={vi.fn()} />);
    const accept = screen.getByLabelText(/upload a note/i).getAttribute("accept") ?? "";
    expect(accept.split(",")).toEqual(expect.arrayContaining([".csv", ".pdf", ".pptx", ".docx", ".txt", ".png"]));
  });

  it("uploads straight to Blob with progress, then registers the note", async () => {
    let finish!: () => void;
    uploadMock.mockImplementation(async (_path: string, _body: File, opts: { onUploadProgress: ProgressCb }) => {
      opts.onUploadProgress({ loaded: 42, total: 100, percentage: 42 });
      await new Promise<void>((r) => (finish = r));
      return {
        url: "https://abc.public.blob.vercel-storage.com/notes/user_1/My-Lecture-1-xyz.pdf",
        pathname: "notes/user_1/My-Lecture-1-xyz.pdf",
        contentType: "application/pdf",
      };
    });
    const note = { _id: "1", title: "My Lecture (1)", status: "processing" };
    fetchMock.mockResolvedValue(reply(true, { note }));
    const onUploaded = vi.fn();
    render(<NoteUpload onUploaded={onUploaded} />);

    pick(new File(["pdf bytes"], "My Lecture (1).PDF", { type: "application/pdf" }));

    const bar = await screen.findByRole("progressbar");
    expect(bar).toHaveAttribute("aria-valuenow", "42");
    expect(screen.getByText("42%")).toBeInTheDocument();

    const [pathname, body, opts] = uploadMock.mock.calls[0];
    expect(pathname).toBe("notes/user_1/My-Lecture-1.pdf");
    expect(body).toBeInstanceOf(File);
    expect(opts).toMatchObject({ access: "public", handleUploadUrl: "/api/notes/upload" });

    finish();
    await waitFor(() => expect(onUploaded).toHaveBeenCalledWith(note));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/notes");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toMatchObject({
      blobUrl: "https://abc.public.blob.vercel-storage.com/notes/user_1/My-Lecture-1-xyz.pdf",
      pathname: "notes/user_1/My-Lecture-1-xyz.pdf",
      name: "My Lecture (1).PDF",
    });
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });

  it("falls back to a safe pathname for names with no usable characters", async () => {
    uploadMock.mockResolvedValue({ url: "https://x.public.blob.vercel-storage.com/a", pathname: "notes/user_1/a" });
    fetchMock.mockResolvedValue(reply(true, { note: { _id: "1" } }));
    render(<NoteUpload onUploaded={vi.fn()} />);
    pick(new File(["a,b"], "\u0645\u062d\u0627\u0636\u0631\u0629.csv", { type: "text/csv" }));
    await waitFor(() => expect(uploadMock).toHaveBeenCalled());
    expect(uploadMock.mock.calls[0][0]).toBe("notes/user_1/note.csv");
  });

  it("rejects files over 50 MB before uploading", async () => {
    render(<NoteUpload onUploaded={vi.fn()} />);
    pick(sized("huge.pdf", "application/pdf", 51 * 1024 * 1024));
    expect(await screen.findByRole("alert")).toHaveTextContent("Files must be 50MB or smaller.");
    expect(uploadMock).not.toHaveBeenCalled();
  });

  it("rejects unsupported types before uploading", async () => {
    render(<NoteUpload onUploaded={vi.fn()} />);
    pick(new File(["MZ"], "setup.exe", { type: "application/x-msdownload" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/only pdf, powerpoint, word, image, text, and csv/i);
    expect(uploadMock).not.toHaveBeenCalled();
  });

  it("shows a generic refusal when the upload token is denied", async () => {
    uploadMock.mockRejectedValue(
      Object.assign(new Error("Vercel Blob: Failed to  retrieve the client token"), { name: "BlobError" }),
    );
    render(<NoteUpload onUploaded={vi.fn()} />);
    pick(new File(["x"], "notes.txt", { type: "text/plain" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Upload was refused (limit reached or file not allowed).",
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("accepts several files at once", () => {
    render(<NoteUpload onUploaded={vi.fn()} />);
    expect(screen.getByLabelText(/upload a note/i)).toHaveAttribute("multiple");
  });

  it("uploads picked files one after another; one failure doesn't stop the rest", async () => {
    const order: string[] = [];
    uploadMock.mockImplementation(async (path: string) => {
      order.push(path);
      if (path.endsWith("bad.pdf")) throw new Error("network down");
      return { url: `https://x.public.blob.vercel-storage.com/${path}`, pathname: path };
    });
    fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
      const { name } = JSON.parse(String(init.body));
      return reply(true, { note: { _id: name, title: name } });
    });
    const onUploaded = vi.fn();
    render(<NoteUpload onUploaded={onUploaded} />);

    fireEvent.change(screen.getByLabelText(/upload a note/i), {
      target: {
        files: [
          new File(["a"], "bad.pdf", { type: "application/pdf" }),
          new File(["b"], "setup.exe", { type: "application/x-msdownload" }),
          new File(["c"], "good.txt", { type: "text/plain" }),
        ],
      },
    });

    await waitFor(() => expect(onUploaded).toHaveBeenCalledTimes(1));
    expect(onUploaded).toHaveBeenCalledWith({ _id: "good.txt", title: "good.txt" });
    expect(order).toEqual(["notes/user_1/bad.pdf", "notes/user_1/good.txt"]);

    const alerts = await screen.findAllByRole("alert");
    expect(alerts).toHaveLength(2);
    expect(alerts[0]).toHaveTextContent("bad.pdf");
    expect(alerts[0]).toHaveTextContent(/check your connection/i);
    expect(alerts[1]).toHaveTextContent("setup.exe");
    expect(alerts[1]).toHaveTextContent(/only pdf/i);
  });

  it("gives each queued file its own progress", async () => {
    const finishers: (() => void)[] = [];
    uploadMock.mockImplementation(
      async (path: string, _b: File, opts: { onUploadProgress: ProgressCb }) => {
        opts.onUploadProgress({ loaded: 10, total: 100, percentage: 10 });
        await new Promise<void>((r) => finishers.push(r));
        return { url: `https://x.public.blob.vercel-storage.com/${path}`, pathname: path };
      },
    );
    fetchMock.mockResolvedValue(reply(true, { note: { _id: "n" } }));
    render(<NoteUpload onUploaded={vi.fn()} />);
    fireEvent.drop(screen.getByLabelText(/upload a note/i).closest("label")!, {
      dataTransfer: {
        files: [new File(["a"], "one.pdf", { type: "application/pdf" }), new File(["b"], "two.pdf", { type: "application/pdf" })],
      },
    });

    expect(await screen.findByRole("progressbar", { name: /one\.pdf/ })).toHaveAttribute("aria-valuenow", "10");
    expect(screen.getByText("two.pdf")).toBeInTheDocument();
    expect(screen.queryByRole("progressbar", { name: /two\.pdf/ })).not.toBeInTheDocument();

    finishers[0]();
    expect(await screen.findByRole("progressbar", { name: /two\.pdf/ })).toHaveAttribute("aria-valuenow", "10");
    await waitFor(() => expect(screen.queryByRole("progressbar", { name: /one\.pdf/ })).not.toBeInTheDocument());
    finishers[1]();
    await waitFor(() => expect(screen.queryByRole("progressbar")).not.toBeInTheDocument());
  });

  it("a 429 when registering the note shows the limit notice with the reset time", async () => {
    uploadMock.mockResolvedValue({ url: "https://x.public.blob.vercel-storage.com/a", pathname: "notes/user_1/a.pdf" });
    const resetAt = new Date(Date.now() + 5 * 60_000).toISOString();
    fetchMock.mockResolvedValue(
      reply(false, { error: { code: "RATE_LIMITED", message: "You've uploaded a lot of files.", retryAfterSeconds: 300, resetAt } }, 429),
    );
    render(<NoteUpload onUploaded={vi.fn()} />);
    pick(new File(["x"], "a.pdf", { type: "application/pdf" }));
    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent(/You've uploaded a lot of files\. Try again after .+ \(in 5 minutes\)\./);
    expect(screen.getByText("a.pdf")).toBeInTheDocument();
  });

  it("checks the upload quota (without consuming it) before each file", async () => {
    uploadMock.mockImplementation(async (path: string) => ({ url: `https://x.public.blob.vercel-storage.com/${path}`, pathname: path }));
    fetchMock.mockResolvedValue(reply(true, { note: { _id: "n" } }));
    const onUploaded = vi.fn();
    render(<NoteUpload onUploaded={onUploaded} />);
    fireEvent.change(screen.getByLabelText(/upload a note/i), {
      target: { files: [new File(["a"], "a.txt", { type: "text/plain" }), new File(["b"], "b.txt", { type: "text/plain" })] },
    });
    await waitFor(() => expect(onUploaded).toHaveBeenCalledTimes(2));
    expect(quotaMock).toHaveBeenCalledTimes(2);
    expect(quotaMock.mock.calls[0][1]?.method ?? "GET").toBe("GET");
  });

  it("no uploads left: shows the limit notice with the reset time, uploads nothing", async () => {
    const resetAt = new Date(Date.now() + 5 * 60_000).toISOString();
    quotaMock.mockResolvedValue(reply(true, { remaining: 0, resetAt }, 200));
    render(<NoteUpload onUploaded={vi.fn()} />);
    pick(new File(["x"], "a.pdf", { type: "application/pdf" }));
    const status = await screen.findByRole("status");
    expect(status).toHaveTextContent(/You've uploaded a lot of files\. Try again after .+ \(in 5 minutes\)\./);
    expect(uploadMock).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a failed quota check does not block the upload (the server still enforces the limit)", async () => {
    quotaMock.mockRejectedValue(new TypeError("Failed to fetch"));
    uploadMock.mockResolvedValue({ url: "https://x.public.blob.vercel-storage.com/a", pathname: "notes/user_1/a.pdf" });
    fetchMock.mockResolvedValue(reply(true, { note: { _id: "1" } }));
    const onUploaded = vi.fn();
    render(<NoteUpload onUploaded={onUploaded} />);
    pick(new File(["x"], "a.pdf", { type: "application/pdf" }));
    await waitFor(() => expect(onUploaded).toHaveBeenCalled());
  });

  it("the quota route's own outage shows an honest message, not 'limit reached'", async () => {
    quotaMock.mockResolvedValue(
      reply(false, { error: { code: "SERVICE_UNAVAILABLE", message: "Can't check your upload limit right now." } }, 503),
    );
    render(<NoteUpload onUploaded={vi.fn()} />);
    pick(new File(["x"], "a.pdf", { type: "application/pdf" }));
    expect(await screen.findByText(/temporarily unavailable/i)).toBeInTheDocument();
    expect(screen.queryByText(/limit reached or file not allowed/i)).not.toBeInTheDocument();
    expect(uploadMock).not.toHaveBeenCalled();
  });

  it("an unexpected quota-route failure still lets the upload go ahead", async () => {
    quotaMock.mockResolvedValue(reply(false, { error: { code: "UNAUTHORIZED", message: "Unauthorized" } }, 401));
    uploadMock.mockResolvedValue({ url: "https://x.public.blob.vercel-storage.com/a", pathname: "notes/user_1/a.pdf" });
    fetchMock.mockResolvedValue(reply(true, { note: { _id: "1" } }));
    const onUploaded = vi.fn();
    render(<NoteUpload onUploaded={onUploaded} />);
    pick(new File(["x"], "a.pdf", { type: "application/pdf" }));
    await waitFor(() => expect(onUploaded).toHaveBeenCalled());
  });

  it("shows the server's message when registering the note fails", async () => {
    uploadMock.mockResolvedValue({ url: "https://x.public.blob.vercel-storage.com/a", pathname: "notes/user_1/a.pdf" });
    fetchMock.mockResolvedValue(
      reply(false, { error: { code: "STORAGE_LIMIT", message: "You've reached your 400MB storage limit." } }, 413),
    );
    const onUploaded = vi.fn();
    render(<NoteUpload onUploaded={onUploaded} />);
    pick(new File(["x"], "a.pdf", { type: "application/pdf" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("You've reached your 400MB storage limit.");
    expect(onUploaded).not.toHaveBeenCalled();
  });
});
