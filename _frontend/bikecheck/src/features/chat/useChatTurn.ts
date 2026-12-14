// A run on the wire. It lives on the server (#424), so a page that loses the line - or is opened
// mid-run - reattaches to it instead of waiting blind.
import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ApiError, NetworkError } from "@/api/client";
import { BILLING_ME_QUERY_KEY } from "@/features/billing/billing.queries";
import { useNetworkStatus } from "@/hooks/useNetworkStatus";
import { isAiLimitError } from "./aiLimit";
import { askChat, attachChatRun, resumeChat } from "./chat.api";
import { CHAT_THREAD_KEY } from "./chat.queries";
import type { ChatErrorReason, ChatMessage, ChatStreamEvent, ShopperAnswer } from "./chat.types";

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
}

// What the run being watched is doing.
export interface RunProgress {
  // The agent working now; null until the first step arrives.
  agent: string | null;
  // The tool the current round started with; null until the first step arrives.
  tool: string | null;
  // During the Shopper: each source a Search Worker is on, with its latest tool.
  sources: Record<string, string>;
  // During the Shopper: the bike or part being searched for.
  part: string | null;
  // The line dropped and the run is being reattached to.
  reconnecting: boolean;
}

// Why a question produced nothing at all, so the page can say so beside the send button. Only a
// refusal saves nothing; a run that failed is in the thread as a failed answer.
export interface ChatFailure {
  reason: ChatErrorReason;
  retryAt: string | null;
}

export interface ChatTurn {
  pending: PendingTurn | null;
  progress: RunProgress | null;
  failed: ChatFailure | null;
  ask: (question: string, bikeId: number | null) => void;
  // The owner's answer to the "search bazaars?" pause.
  resume: (threadId: string, answer: ShopperAnswer) => void;
}

const NO_PROGRESS: RunProgress = { agent: null, tool: null, sources: {}, part: null, reconnecting: false };

type OpenStream = (onEvent: (event: ChatStreamEvent) => void, signal: AbortSignal) => Promise<void>;

// How one stream ended.
interface StreamEnd {
  last: ChatStreamEvent | null;
  heard: boolean;
  error: unknown;
}

// `onFailed` hands a refused question back to the input: nothing of it was saved. `messages` is
// the thread, read for an answer still running - which is what a page opened mid-run reattaches to.
export function useChatTurn(onFailed: (question: string) => void, messages: ChatMessage[] | undefined): ChatTurn {
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<PendingTurn | null>(null);
  const [progress, setProgress] = useState<RunProgress | null>(null);
  const [failed, setFailed] = useState<ChatFailure | null>(null);
  // Read synchronously, so mashing send cannot put a second question on the wire.
  const running = useRef(false);
  const connection = useRef<AbortController | null>(null);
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

    // Which agent (and Search Worker source) each run on the timeline is, for its tool calls.
    const runs = new Map<string, { agent: string; source?: string }>();

    heard();
    try {
      await open((event) => {
        heard();
        end.heard = true;
        if (event.type === "ping") return;
        if (event.type !== "done" && event.type !== "interrupt" && event.type !== "error") {
          // Until the run timeline (#443): the timeline folded into the one progress line.
          if (event.type === "agent_start") runs.set(event.run_id, { agent: event.agent, source: event.source });
          const run =
            event.type === "agent_start" || event.type === "tool_start" || event.type === "agent_end"
              ? runs.get(event.run_id)
              : undefined;
          // The router only routes; its run is not progress.
          if (run === undefined && event.type !== "pause") return;
          if (run?.agent === "orchestrator") return;
          if (event.type === "agent_end" && run?.source === undefined) return;

          setProgress((now) => {
            const was = now ?? NO_PROGRESS;
            if (event.type === "pause") return { ...was, part: event.part, reconnecting: false };
            const tool = event.type === "tool_start" ? event.tool : event.type === "agent_end" ? "search_worker_result" : null;
            if (run?.source !== undefined) {
              const sources = tool === null ? was.sources : { ...was.sources, [run.source]: tool };
              return { ...was, agent: run.agent, sources, reconnecting: false };
            }
            return { ...was, agent: run?.agent ?? was.agent, tool, reconnecting: false };
          });
          return;
        }
        end.last = event;
      }, controller.signal);
    } catch (error: unknown) {
      end.error = error;
    }
    clearTimeout(silence);
    return end;
  }, []);

  // ---------- A run watched to its end: asked here, or reattached to ----------
  const watch = useCallback(
    async (first: OpenStream, question: string | null): Promise<void> => {
      running.current = true;
      setProgress(NO_PROGRESS);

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
        if (end.last !== null || refused || nothingRunning || neverSent || Date.now() >= until) break;

        // The line went, not the run: reattach to it.
        if (end.heard) until = Date.now() + RECOVERY_WINDOW_MS;
        setProgress((now) => ({ ...(now ?? NO_PROGRESS), reconnecting: true }));
        await wait(RECOVERY_INTERVAL_MS);
        if (!alive.current) {
          running.current = false;
          return;
        }
        open = attachChatRun;
      }

      const { last, error } = end;
      if (question !== null && isAiLimitError(error)) {
        // Refused before anything ran; the limit card takes the composer's place.
        await queryClient.invalidateQueries({ queryKey: BILLING_ME_QUERY_KEY });
        onFailed(question);
      } else if (question !== null && last?.type === "error" && last.reason === "budget") {
        setFailed({ reason: last.reason, retryAt: last.retry_at ?? null });
        onFailed(question);
      } else if (question !== null && (error instanceof NetworkError || error instanceof ApiError)) {
        // Never reached the run (offline, or one already running): the question goes back.
        if (error instanceof NetworkError) setFailed({ reason: "failed", retryAt: null });
        onFailed(question);
        await queryClient.invalidateQueries({ queryKey: CHAT_THREAD_KEY });
      } else {
        // A resume that failed leaves the answer paused, so the owner can answer again.
        if (resuming.current && last?.type === "error") setFailed({ reason: last.reason, retryAt: last.retry_at ?? null });
        // The run's answer - done, paused or failed - is in the thread; read it before the local
        // question goes, so nothing blinks out between the two.
        await queryClient.invalidateQueries({ queryKey: CHAT_THREAD_KEY });
        void queryClient.invalidateQueries({ queryKey: BILLING_ME_QUERY_KEY });
      }

      if (alive.current) {
        setPending(null);
        setProgress(null);
      }
      running.current = false;
      resuming.current = false;
    },
    [queryClient, onFailed, stream],
  );

  const ask = useCallback(
    (question: string, bikeId: number | null): void => {
      if (running.current) return;
      setFailed(null);
      setPending({ question, bikeId });
      void watch((onEvent, signal) => askChat(question, bikeId, onEvent, signal), question);
    },
    [watch],
  );

  const resume = useCallback(
    (threadId: string, answer: ShopperAnswer): void => {
      if (running.current) return;
      setFailed(null);
      resuming.current = true;
      void watch((onEvent, signal) => resumeChat(threadId, answer, onEvent, signal), null);
      // The server marks the answer running; the thread says so at once, so the actions go.
      queryClient.setQueryData<ChatMessage[]>(CHAT_THREAD_KEY, (thread) =>
        thread?.map((message) =>
          message.pause?.thread_id === threadId ? { ...message, status: "running", pause: undefined } : message,
        ),
      );
    },
    [watch, queryClient],
  );

  // A page opened mid-run - or back from the background - finds a running answer and reattaches.
  const last = messages?.[messages.length - 1];
  const runningAnswer = last?.role === "assistant" && last.status === "running";
  useEffect(() => {
    if (runningAnswer && !running.current) void watch(attachChatRun, null);
  }, [runningAnswer, last?.id, watch]);

  return { pending, progress, failed, ask, resume };
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
