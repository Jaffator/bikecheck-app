// A run on the wire. It lives on the server (#424), so a page that loses the line - or is opened
// mid-run - reattaches to it instead of waiting blind.
import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError, NetworkError } from "@/api/client";
import { BILLING_ME_QUERY_KEY } from "@/features/billing/billing.queries";
import { useNetworkStatus } from "@/hooks/useNetworkStatus";
import { isAiLimitError } from "./aiLimit";
import { askChat, attachChatRun, resumeChat } from "./chat.api";
import { answerTraceQuery, CHAT_CONVERSATIONS_KEY, CHAT_MESSAGES_KEY, conversationMessagesKey } from "./chat.queries";
import type {
  ChatConversation,
  ChatErrorReason,
  ChatMessage,
  ChatMessageStatus,
  ChatStreamEvent,
  RunConversation,
  ShopperAnswer,
} from "./chat.types";
import { upsertConversation } from "./conversations";
import { applyTimelineEvent, EMPTY_TIMELINE, timelineDurationMs, timelineFromTrace, type Timeline } from "./runTimeline";

// How long the line may say nothing at all before it is taken for dead. The server sends a
// keepalive every ten seconds, so this is two of them missed.
const SILENCE_LIMIT_MS = 25_000;

// How long a dropped line is reattached for, and how often. The run goes on on the server either
// way; past the window the thread is simply read again.
const RECOVERY_WINDOW_MS = 75_000;
const RECOVERY_INTERVAL_MS = 3_000;

// The owner's own question before the thread holds it.
export interface PendingTurn {
  question: string;
  // The bike the picker had bound when the question went out; null is all bikes.
  bikeId: number | null;
  // The conversation it was asked in; null started a new one.
  conversationId: number | null;
}

// The run being watched: its timeline so far, from the events on the line.
export interface LiveRun {
  timeline: Timeline;
  // Where the heading's clock counts from; a resumed run counts on from its runs before the pause.
  startedAt: number;
  // The line dropped and the run is being reattached to.
  reconnecting: boolean;
}

// ---------- A run with nothing on its timeline yet ----------
export function freshRun(startedAt: number): LiveRun {
  return { timeline: EMPTY_TIMELINE, startedAt, reconnecting: false };
}

// Why a question produced nothing at all, so the page can say so beside the send button. Only a
// refusal saves nothing; a run that failed is in the thread as a failed answer.
export interface ChatFailure {
  reason: ChatErrorReason;
  retryAt: string | null;
}

export interface ChatTurn {
  pending: PendingTurn | null;
  live: LiveRun | null;
  failed: ChatFailure | null;
  // Where the owner's run is - watched here, or named by a 409. One run per owner, so every other
  // conversation's composer is locked while it is set.
  runConversation: RunConversation | null;
  ask: (turn: PendingTurn) => void;
  // The owner's answer to the "search bazaars?" pause.
  resume: (threadId: string, answer: ShopperAnswer) => void;
}

type OpenStream = (onEvent: (event: ChatStreamEvent) => void, signal: AbortSignal) => Promise<void>;

// How one stream ended.
interface StreamEnd {
  last: ChatStreamEvent | null;
  heard: boolean;
  error: unknown;
}

// ---------- The conversation a 409 RUN_IN_PROGRESS names; null for any other error ----------
function runInProgress(error: unknown): RunConversation | null {
  if (!(error instanceof ApiError) || error.status !== 409 || typeof error.body !== "object" || error.body === null) {
    return null;
  }
  const body = error.body as { conversation_id?: unknown; title?: unknown };
  return {
    id: typeof body.conversation_id === "number" ? body.conversation_id : null,
    title: typeof body.title === "string" ? body.title : null,
  };
}

// `onFailed` hands a refused question back to the input: nothing of it was saved. `messages` is
// the open conversation, read for an answer still running - which is what a page opened mid-run
// reattaches to.
export function useChatTurn(
  onFailed: (question: string) => void,
  conversationId: number | null,
  messages: ChatMessage[] | undefined,
): ChatTurn {
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<PendingTurn | null>(null);
  const [live, setLive] = useState<LiveRun | null>(null);
  const [failed, setFailed] = useState<ChatFailure | null>(null);
  const [runConversation, setRunConversation] = useState<RunConversation | null>(null);
  // Read synchronously, so mashing send cannot put a second question on the wire.
  const running = useRef(false);
  const connection = useRef<AbortController | null>(null);
  // The question watched starts a new conversation, whose messages are seeded empty once it exists.
  const creating = useRef(false);
  // The run watched is a resume: its failure leaves no failed answer, so it is said beside the composer.
  const resuming = useRef(false);
  // Whether there is still a page to tell anything to.
  const alive = useRef(true);
  const { isOnline } = useNetworkStatus();

  // Leaving the page drops the line; the run goes on and is reattached to on return.
  useEffect(() => {
    alive.current = true;

    return () => {
      alive.current = false;
      connection.current?.abort();
    };
  }, []);

  // Losing the network does not fail the read, it hangs it - measured on the device, see #76.
  useEffect(() => {
    if (!isOnline) connection.current?.abort();
  }, [isOnline]);

  // ---------- One stream, until its last event or its line goes ----------
  const stream = useCallback(async (open: OpenStream): Promise<StreamEnd> => {
    const controller = new AbortController();
    connection.current = controller;
    const end: StreamEnd = { last: null, heard: false, error: null };
    let silence: ReturnType<typeof setTimeout> | undefined;

    // Anything at all on the line - a step, a keepalive - is proof it is still there.
    function heard(): void {
      clearTimeout(silence);
      silence = setTimeout(() => controller.abort(), SILENCE_LIMIT_MS);
    }

    heard();
    try {
      await open((event) => {
        heard();
        end.heard = true;
        if (event.type === "ping") return;
        if (event.type === "conversation") {
          // The header and Historie show a new conversation, and its title, as soon as they exist.
          setRunConversation({ id: event.conversation_id, title: event.title });
          queryClient.setQueryData<ChatConversation[]>(CHAT_CONVERSATIONS_KEY, (list) =>
            upsertConversation(list, event, new Date().toISOString()),
          );
          // So the page that follows it there draws the question on the wire, not a skeleton.
          if (creating.current) {
            queryClient.setQueryData<ChatMessage[]>(conversationMessagesKey(event.conversation_id), (now) => now ?? []);
          }
          return;
        }
        if (event.type !== "done" && event.type !== "interrupt" && event.type !== "error") {
          setLive((now) =>
            now === null ? now : { ...now, timeline: applyTimelineEvent(now.timeline, event), reconnecting: false },
          );
          return;
        }
        end.last = event;
      }, controller.signal);
    } catch (error: unknown) {
      end.error = error;
    }
    clearTimeout(silence);
    return end;
  }, [queryClient]);

  // ---------- A run watched to its end: asked here, or reattached to ----------
  const watch = useCallback(
    async (first: OpenStream, question: string | null, seed: () => Promise<LiveRun>): Promise<void> => {
      running.current = true;
      // The question still to be handed back on a refusal; none once a 409 hands it back.
      let asked = question;
      const seeded = await seed();
      if (!alive.current) {
        running.current = false;
        return;
      }
      setLive(seeded);

      let open = first;
      let until = Date.now() + RECOVERY_WINDOW_MS;
      let end: StreamEnd;
      for (;;) {
        end = await stream(open);
        if (!alive.current) {
          running.current = false;
          return;
        }

        const reattaching = open === attachChatRun;
        // An attach that ends without a word: the run finished meanwhile, its answer is in the thread.
        const nothingRunning = reattaching && !end.heard && end.error === null;
        // A question whose request never left: nothing reached the server.
        const neverSent = !reattaching && end.error instanceof NetworkError;
        const refused = end.error instanceof ApiError;
        // A run already going elsewhere: the question goes back and that run is watched instead,
        // so the lock on this composer lifts when it ends.
        const elsewhere = runInProgress(end.error);
        if (asked !== null && elsewhere !== null) {
          onFailed(asked);
          asked = null;
          creating.current = false;
          setPending(null);
          setRunConversation(elsewhere);
          setLive(freshRun(Date.now()));
          open = attachChatRun;
          until = Date.now() + RECOVERY_WINDOW_MS;
          continue;
        }
        if (end.last !== null || refused || nothingRunning || neverSent || Date.now() >= until) break;

        // The line went, not the run: reattach to it.
        if (end.heard) until = Date.now() + RECOVERY_WINDOW_MS;
        setLive((now) => (now === null ? now : { ...now, reconnecting: true }));
        await wait(RECOVERY_INTERVAL_MS);
        if (!alive.current) {
          running.current = false;
          return;
        }
        open = attachChatRun;
      }

      const { last, error } = end;
      if (asked !== null && isAiLimitError(error)) {
        // Refused before anything ran; the limit card takes the composer's place.
        await queryClient.invalidateQueries({ queryKey: BILLING_ME_QUERY_KEY });
        onFailed(asked);
      } else if (asked !== null && last?.type === "error" && last.reason === "budget") {
        setFailed({ reason: last.reason, retryAt: last.retry_at ?? null });
        onFailed(asked);
      } else if (asked !== null && (error instanceof NetworkError || error instanceof ApiError)) {
        // Never reached the run (offline, or one already running): the question goes back.
        if (error instanceof NetworkError) setFailed({ reason: "failed", retryAt: null });
        onFailed(asked);
        await queryClient.invalidateQueries({ queryKey: CHAT_CONVERSATIONS_KEY });
      } else {
        // A resume that failed leaves the answer paused, so the owner can answer again.
        if (resuming.current && last?.type === "error") setFailed({ reason: last.reason, retryAt: last.retry_at ?? null });
        // The run's answer - done, paused or failed - is in the thread, and its timeline saved; read
        // both before the live one goes, so nothing blinks out between the two.
        const answer = last?.type === "done" ? last.message : last?.type === "interrupt" ? last.value.message : null;
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: CHAT_CONVERSATIONS_KEY }),
          queryClient.invalidateQueries({ queryKey: CHAT_MESSAGES_KEY }),
          answer === null ? undefined : queryClient.prefetchQuery(answerTraceQuery(answer.id, answer.status)),
        ]);
        void queryClient.invalidateQueries({ queryKey: BILLING_ME_QUERY_KEY });
      }

      if (alive.current) {
        setPending(null);
        setLive(null);
        setRunConversation(null);
      }
      running.current = false;
      resuming.current = false;
      creating.current = false;
    },
    [queryClient, onFailed, stream],
  );

  // ---------- The timeline an answer already has: its runs before a pause ----------
  // None saved (404) is a run never paused, which counts from `startedAt`.
  const savedRun = useCallback(
    async (messageId: number, status: ChatMessageStatus, startedAt: number): Promise<LiveRun> => {
      try {
        const timeline = timelineFromTrace(await queryClient.fetchQuery(answerTraceQuery(messageId, status)));
        return { timeline, startedAt: Date.now() - timelineDurationMs(timeline), reconnecting: false };
      } catch {
        return freshRun(startedAt);
      }
    },
    [queryClient],
  );

  const ask = useCallback(
    (turn: PendingTurn): void => {
      if (running.current) return;
      setFailed(null);
      setPending(turn);
      creating.current = turn.conversationId === null;
      setRunConversation({ id: turn.conversationId, title: null });
      const fresh = freshRun(Date.now());
      // Drawn with the question, not a tick later.
      setLive(fresh);
      void watch((onEvent, signal) => askChat(turn, onEvent, signal), turn.question, () => Promise.resolve(fresh));
    },
    [watch],
  );

  const resume = useCallback(
    (threadId: string, answer: ShopperAnswer): void => {
      if (running.current || conversationId === null) return;
      setFailed(null);
      resuming.current = true;
      setRunConversation({ id: conversationId, title: null });
      const key = conversationMessagesKey(conversationId);
      const paused = queryClient
        .getQueryData<ChatMessage[]>(key)
        ?.find((message) => message.pause?.thread_id === threadId);
      void watch(
        (onEvent, signal) => resumeChat(threadId, answer, onEvent, signal),
        null,
        async () => (paused === undefined ? freshRun(Date.now()) : await savedRun(paused.id, "paused", Date.now())),
      );
      // The server marks the answer running; the thread says so at once, so the actions go.
      queryClient.setQueryData<ChatMessage[]>(key, (thread) =>
        thread?.map((message) =>
          message.pause?.thread_id === threadId ? { ...message, status: "running", pause: undefined } : message,
        ),
      );
    },
    [watch, queryClient, savedRun, conversationId],
  );

  // A page opened mid-run - or back from the background - finds a running answer and reattaches.
  const last = messages?.[messages.length - 1];
  const runningAnswer = last?.role === "assistant" && last.status === "running";
  const lastId = last?.id;
  const createdAt = last?.created_at;
  useEffect(() => {
    if (!runningAnswer || running.current || lastId === undefined) return;
    setRunConversation({ id: conversationId, title: null });
    // A resumed answer has its runs before the pause saved; a fresh one counts from its start.
    const startedAt = Date.parse(createdAt ?? "") || Date.now();
    void watch(attachChatRun, null, async () => await savedRun(lastId, "running", startedAt));
  }, [runningAnswer, lastId, createdAt, watch, savedRun, conversationId]);

  return { pending, live, failed, runConversation, ask, resume };
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
