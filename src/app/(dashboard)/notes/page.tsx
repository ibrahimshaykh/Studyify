"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { NoteUpload } from "@/components/notes/note-upload";
import { NoteList, isNoteBusy, type NoteRow } from "@/components/notes/note-list";
import { SourceSwitch, type NoteSource } from "@/components/notes/source-switch";
import { UrlNoteForm } from "@/components/notes/url-note-form";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { readCache, writeCache } from "@/lib/client-cache";

// Quizzes and summaries read this key too: it always holds a plain NoteRow[].
const CACHE_KEY = "api:/api/notes";
const PAGE_SIZE = 20;
const POLL_MS = 2500;
const MAX_POLL_MS = 30_000;
/** When every busy note waits on the embedding limit: poll this long after the earliest resumeAt... */
const RESUME_SLACK_MS = 2_000;
/** ...but at least this often. */
const MAX_WAITING_POLL_MS = 60_000;
const FOCUS_MAX_PAGES = 10;

type ListPage = { notes: NoteRow[]; hasMore: boolean };

async function fetchPage(page: number): Promise<ListPage> {
  const res = await fetch(`/api/notes?page=${page}&limit=${PAGE_SIZE}`);
  if (!res.ok) throw new Error(`notes list failed (${res.status})`);
  const body = await res.json();
  return { notes: body.notes ?? [], hasMore: Boolean(body.hasMore) };
}

/**
 * Delay before the next poll. Notes only waiting on the embedding limit change at their resumeAt, so
 * then the poll is 2 s after the earliest one (at most 60 s away, never sooner than the active
 * cadence); otherwise the active cadence with back-off after failed polls.
 */
function nextPollDelay(rows: NoteRow[], failures: number, now: number): number {
  const busy = rows.filter(isNoteBusy);
  if (busy.length > 0 && busy.every((n) => n.stage === "waiting")) {
    const resumes = busy.map((n) => Date.parse(n.resumeAt ?? "")).filter(Number.isFinite);
    const untilResume = resumes.length ? Math.min(...resumes) + RESUME_SLACK_MS - now : MAX_WAITING_POLL_MS;
    return Math.min(Math.max(untilResume, POLL_MS), MAX_WAITING_POLL_MS);
  }
  return Math.min(POLL_MS * 2 ** failures, MAX_POLL_MS);
}

/** Drops repeats (rows shift between pages when notes are added or removed). */
function dedupe(rows: NoteRow[]): NoteRow[] {
  const seen = new Set<string>();
  return rows.filter((r) => !seen.has(r._id) && !!seen.add(r._id));
}

/** Pages 1..count, refreshed together so polling also updates notes loaded via "Load more". */
async function fetchPages(count: number): Promise<ListPage> {
  const pages = await Promise.all(Array.from({ length: count }, (_, i) => fetchPage(i + 1)));
  return { notes: dedupe(pages.flatMap((p) => p.notes)), hasMore: pages[pages.length - 1].hasMore };
}

function NotesView() {
  // Set by chat citation links (/notes?focus=<noteId>).
  const focusId = useSearchParams().get("focus");
  // Seed from the session cache so revisiting this page paints the
  // last-known list instantly, then refresh in the background.
  const [notes, setNotesState] = useState<NoteRow[]>(() => readCache<NoteRow[]>(CACHE_KEY) ?? []);
  // Skeletons show only on the true first visit (nothing cached, fetch still in flight).
  const [loaded, setLoaded] = useState(() => readCache<NoteRow[]>(CACHE_KEY) !== undefined);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [source, setSource] = useState<NoteSource>("file");
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // True once page 1 has come back from the server on this visit (not just the cache).
  const [fetched, setFetched] = useState(false);
  // How many pages are on screen (state for rendering, ref for async readers).
  const [pages, setPages] = useState(1);
  const pagesRef = useRef(1);
  // A next-page request is in flight (Load more or the ?focus search).
  const pagingRef = useRef(false);
  // Bumped by every local change (add, delete, retry). A poll that started
  // before a bump carries stale rows and is discarded.
  const mutationsRef = useRef(0);
  const [focusSeekFailed, setFocusSeekFailed] = useState<string | null>(null);

  const setNotes = useCallback((next: NoteRow[] | ((prev: NoteRow[]) => NoteRow[])) => {
    setNotesState((prev) => writeCache(CACHE_KEY, typeof next === "function" ? next(prev) : next));
  }, []);

  const mutate = useCallback(
    (next: (prev: NoteRow[]) => NoteRow[]) => {
      mutationsRef.current += 1;
      setNotes(next);
    },
    [setNotes],
  );

  useEffect(() => {
    const started = mutationsRef.current;
    fetchPage(1)
      .then((page) => {
        pagesRef.current = 1;
        setPages(1);
        // Keep anything changed locally while this was loading.
        setNotes(started === mutationsRef.current ? page.notes : (prev) => dedupe([...prev, ...page.notes]));
        setHasMore(page.hasMore);
        setFetched(true);
      })
      .catch(() => setError("Couldn't load your notes. Please refresh the page."))
      .finally(() => setLoaded(true));
  }, [setNotes]);

  // While anything is ingesting, poll so stages and statuses update live. One
  // request at a time (the next is scheduled only after the last settles), with
  // exponential back-off while the list endpoint is failing, a slower cadence
  // while every busy note only waits on the embedding limit, and no polling
  // while the tab is hidden. Keyed on `busy` and `onlyWaiting`, so a local
  // change that makes something busy or active (upload, retry) restarts it.
  const busyNotes = notes.filter(isNoteBusy);
  const busy = busyNotes.length > 0;
  const onlyWaiting = busy && busyNotes.every((n) => n.stage === "waiting");
  const notesRef = useRef(notes);
  useEffect(() => {
    notesRef.current = notes;
  }, [notes]);
  useEffect(() => {
    if (!busy) return;
    let cancelled = false;
    let polling = false;
    let failures = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = (rows: NoteRow[]) => {
      timer = undefined;
      if (cancelled || document.visibilityState === "hidden") return;
      timer = setTimeout(async () => {
        timer = undefined;
        polling = true;
        const pagesAtStart = pagesRef.current;
        const mutationsAtStart = mutationsRef.current;
        let rowsNow = notesRef.current;
        try {
          const next = await fetchPages(pagesAtStart);
          failures = 0;
          // Discard a result made stale by Load more or a local change meanwhile;
          // the next tick fetches fresh rows.
          if (!cancelled && pagesAtStart === pagesRef.current && mutationsAtStart === mutationsRef.current) {
            setNotes(next.notes);
            setHasMore(next.hasMore);
            rowsNow = next.notes;
          }
        } catch {
          failures += 1;
        }
        polling = false;
        schedule(rowsNow);
      }, nextPollDelay(rows, failures, Date.now()));
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        clearTimeout(timer);
        timer = undefined;
      } else if (timer === undefined && !polling) {
        schedule(notesRef.current);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    schedule(notesRef.current);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [busy, onlyWaiting, setNotes]);

  /** Appends the next page. Resolves false if it failed; a no-op while another is loading. */
  const loadNextPage = useCallback(async (): Promise<boolean> => {
    if (pagingRef.current) return true;
    pagingRef.current = true;
    try {
      const page = pagesRef.current + 1;
      const next = await fetchPage(page);
      pagesRef.current = page;
      setPages(page);
      setNotes((prev) => dedupe([...prev, ...next.notes]));
      setHasMore(next.hasMore);
      return true;
    } catch {
      return false;
    } finally {
      pagingRef.current = false;
    }
  }, [setNotes]);

  // ?focus=<id> from a chat citation: keep loading pages until the note shows
  // up, the list ends, a page fails, or FOCUS_MAX_PAGES are on screen.
  const focusFound = !!focusId && notes.some((n) => n._id === focusId);
  const seekingFocus =
    !!focusId && fetched && !focusFound && hasMore && pages < FOCUS_MAX_PAGES && focusSeekFailed !== focusId;
  const focusMissing = !!focusId && fetched && !focusFound && !seekingFocus;
  useEffect(() => {
    if (!seekingFocus || !focusId) return;
    loadNextPage().then((ok) => {
      if (!ok) setFocusSeekFailed(focusId);
    });
  }, [seekingFocus, pages, focusId, loadNextPage]);

  const addNote = useCallback((note: NoteRow) => mutate((prev) => dedupe([note, ...prev])), [mutate]);

  async function loadMore() {
    setLoadingMore(true);
    setError(null);
    const ok = await loadNextPage();
    if (!ok) setError("Couldn't load more notes. Please try again.");
    setLoadingMore(false);
  }

  async function handleDelete(id: string) {
    setError(null);
    try {
      const res = await fetch(`/api/notes/${id}`, { method: "DELETE" });
      // 404: already gone (deleted elsewhere), which is what the user wanted.
      if (!res.ok && res.status !== 404) throw new Error(`delete failed (${res.status})`);
      mutate((prev) => prev.filter((n) => n._id !== id));
    } catch {
      setError("Couldn't delete that note. Please try again.");
    }
  }

  async function handleRetry(id: string) {
    setRetryingId(id);
    setError(null);
    try {
      const res = await fetch(`/api/notes/${id}/retry`, { method: "POST" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.note) {
        setError(body.error?.message ?? "Couldn't retry that note. Please try again.");
        return;
      }
      const { status, stage, errorMessage, errorCode, resumeAt } = body.note as NoteRow;
      mutate((prev) => prev.map((n) => (n._id === id ? { ...n, status, stage, errorMessage, errorCode, resumeAt } : n)));
    } catch {
      setError("Couldn't retry that note. Please try again.");
    } finally {
      setRetryingId(null);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Notes</h1>
        <SourceSwitch value={source} onChange={setSource} />
      </div>
      {source === "file" ? <NoteUpload onUploaded={addNote} /> : <UrlNoteForm onAdded={addNote} />}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {focusMissing && (
        <p role="status" className="text-sm text-muted-foreground">
          That note couldn&apos;t be found.
        </p>
      )}
      {!loaded && notes.length === 0 ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-[74px] w-full" />
          <Skeleton className="h-[74px] w-full" />
          <Skeleton className="h-[74px] w-full" />
        </div>
      ) : (
        <NoteList
          notes={notes}
          onDelete={handleDelete}
          onRetry={handleRetry}
          retryingId={retryingId}
          focusId={focusId}
        />
      )}
      {hasMore && (
        <Button variant="outline" className="self-center" disabled={loadingMore} onClick={loadMore}>
          {loadingMore ? "Loading\u2026" : "Load more"}
        </Button>
      )}
    </div>
  );
}

export default function NotesPage() {
  // useSearchParams (the `?focus=` note) needs a Suspense boundary.
  return (
    <Suspense fallback={null}>
      <NotesView />
    </Suspense>
  );
}
