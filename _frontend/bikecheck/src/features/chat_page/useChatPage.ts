// What the phone and the desktop chat share: the conversation on screen, the draft and the bike it is about.
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useBillingMe } from "@/features/billing/billing.queries";
import type { BillingMe } from "@/features/billing/billing.types";
import { useCountedBikes } from "@/features/billing/useLockedBikes";
import { hasPro } from "@/features/billing/bikeLimit";
import { isAtAiLimit } from "@/features/chat/aiLimit";
import type { Bike } from "@/features/bikes/bikes.types";
import { useChatConversations, useConversationMessages } from "@/features/chat/chat.queries";
import type { ChatConversation, ChatMessage, RunConversation, ShopperAnswer } from "@/features/chat/chat.types";
import {
  currentConversationId,
  lastQuestionBike,
  lockingRun,
  type ConversationSelection,
} from "@/features/chat/conversations";
import { useChatTurn, type ChatFailure, type LiveRun, type PendingTurn } from "@/features/chat/useChatTurn";
import { useChatNavStore } from "@/features/chat/chatNav.store";

export interface ChatPage {
  garage: Bike[];
  conversations: ChatConversation[] | undefined;
  // The conversation on screen; null is the empty state.
  conversation: ChatConversation | null;
  openConversation: (id: number) => void;
  // The empty state; the first question there creates the conversation.
  newConversation: () => void;
  // The run in another conversation that locks the composer here, with the way to it.
  lockedBy: RunConversation | null;
  locked: { title: string | null; onOpen: () => void } | undefined;
  messages: ChatMessage[] | undefined;
  isLoading: boolean;
  isError: boolean;
  draft: string;
  setDraft: (draft: string) => void;
  pending: PendingTurn | null;
  live: LiveRun | null;
  // A run is being watched - asked here or reattached to - so nothing else may be sent.
  running: boolean;
  failed: ChatFailure | null;
  selectedBikeId: number | null;
  selectBike: (next: number | null) => void;
  send: () => void;
  // A suggestion: sent at once rather than put in the field.
  sendQuestion: (question: string) => void;
  // The owner's answer to a paused run's "search bazaars?".
  resume: (threadId: string, answer: ShopperAnswer) => void;
  turnCount: number;
  // The plan once the month's Free questions are used up: the limit card replaces the composer.
  atLimit: BillingMe | null;
  // Free's questions this month, shown at the composer; null for Pro and while billing loads.
  quota: { used: number; limit: number } | null;
}

// A bike id the user cannot have typed by hand reads as no selection, the same as in the
// service history, so junk in the URL never reaches the API as a bike.
function parseBikeId(raw: string | null): number | null {
  if (raw === null) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export function useChatPage(): ChatPage {
  const [searchParams, setSearchParams] = useSearchParams();
  const { data: bikes } = useCountedBikes();
  const conversationsQuery = useChatConversations();
  const conversations = conversationsQuery.data;
  // Shared with the sidebar and the More sheet, which open conversations too.
  const selection: ConversationSelection = useChatNavStore((state) => state.selection);
  const setSelection = useChatNavStore((state) => state.setSelection);
  const setRunningId = useChatNavStore((state) => state.setRunningId);
  const setOpenId = useChatNavStore((state) => state.setOpenId);
  const currentId = currentConversationId(selection, conversations);
  const messagesQuery = useConversationMessages(currentId);
  const messages = currentId === null ? [] : messagesQuery.data;
  const isLoading = conversationsQuery.isLoading || (currentId !== null && messagesQuery.isLoading);
  const isError = conversationsQuery.isError || (currentId !== null && messagesQuery.isError);
  const { data: billing } = useBillingMe();
  const [draft, setDraft] = useState("");
  // A turn that produced nothing puts its question back where it was typed.
  const restoreQuestion = useCallback((question: string): void => setDraft(question), []);
  const { pending, live, failed, runConversation, ask, resume } = useChatTurn(restoreQuestion, currentId, messages);

  // Opening shows the last conversation, pinned so a run moving another one up does not swap it.
  const newest = conversations?.[0]?.id ?? null;
  useEffect(() => {
    if (selection === null && newest !== null) setSelection(newest);
  }, [selection, newest, setSelection]);

  // A question from the empty state follows its new conversation once the server names it -
  // once, so "Nová konverzace" during that run is not pulled back.
  const createdId = pending?.conversationId === null ? (runConversation?.id ?? null) : null;
  useEffect(() => {
    if (createdId === null) return;
    const current = useChatNavStore.getState().selection;
    if (current === "new" || current === null) setSelection(createdId);
  }, [createdId, setSelection]);

  // The sidebar highlights the conversation on screen.
  useEffect(() => {
    setOpenId(currentId);
  }, [currentId, setOpenId]);

  // The sidebar's rows do not offer to delete the conversation a run is answering in.
  const runningId = pending !== null || live !== null ? (runConversation?.id ?? null) : null;
  useEffect(() => {
    setRunningId(runningId);
  }, [runningId, setRunningId]);

  // Stable, so the header hung from an effect is not rebuilt on every render.
  const openConversation = useCallback((id: number): void => setSelection(id), [setSelection]);
  const newConversation = useCallback((): void => setSelection("new"), [setSelection]);

  const lockedBy = lockingRun(runConversation, currentId);
  // The run's question and timeline belong to its own conversation only.
  const here = lockedBy === null;

  const garage = bikes ?? [];
  // The selection lives in the URL alone, as it does in the history: /chat?bike=12 is the way
  // in from a bike, and the More sheet opens the bare path, which drops it.
  const fromUrl = parseBikeId(searchParams.get("bike"));
  // An id no bike of theirs answers to reads as all bikes. A garage of one has nothing to
  // widen to, so its single bike is the selection whether the URL says so or not.
  const selectedBikeId = garage.some((bike) => bike.id === fromUrl)
    ? fromUrl
    : garage.length === 1
      ? garage[0].id
      : null;

  // Opening a conversation picks the bike of its last question; a new one keeps the bike in use.
  // The first one opened keeps a bike the URL came with (/chat?bike=12 from a bike).
  const loadedMessages = currentId === null ? undefined : messagesQuery.data;
  const bikeFor = useRef<number | null>(null);
  const landed = useRef(false);
  useEffect(() => {
    if (currentId === null) bikeFor.current = null;
    if (currentId === null || currentId === bikeFor.current || loadedMessages === undefined) return;
    const first = !landed.current;
    landed.current = true;
    bikeFor.current = currentId;
    const last = lastQuestionBike(loadedMessages);
    if (last === undefined || (first && fromUrl !== null)) return;
    setSearchParams(
      (params) => {
        const next = new URLSearchParams(params);
        if (last === null) next.delete("bike");
        else next.set("bike", String(last));
        return next;
      },
      { replace: true },
    );
  }, [currentId, loadedMessages, fromUrl, setSearchParams]);

  const turnCount = (messages?.length ?? 0) + (pending === null || !here ? 0 : 1);

  // The bike menu changes what the next question is about and nothing else: nothing is written until
  // the question is sent.
  function selectBike(next: number | null): void {
    const params = new URLSearchParams(searchParams);
    if (next === null) {
      params.delete("bike");
    } else {
      params.set("bike", String(next));
    }
    setSearchParams(params, { replace: true });
  }

  function sendQuestion(question: string): void {
    if (question.length === 0 || lockedBy !== null) return;
    ask({ question, bikeId: selectedBikeId, conversationId: currentId });
  }

  function send(): void {
    const question = draft.trim();
    if (question.length === 0 || lockedBy !== null) return;
    setDraft("");
    sendQuestion(question);
  }

  return {
    garage,
    conversations,
    conversation:
      currentId === null
        ? null
        : (conversations?.find((row) => row.id === currentId) ?? { id: currentId, title: null, updated_at: "" }),
    openConversation,
    newConversation,
    lockedBy,
    locked:
      lockedBy === null
        ? undefined
        : {
            title: conversations?.find((row) => row.id === lockedBy.id)?.title ?? lockedBy.title,
            onOpen: () => {
              if (lockedBy.id !== null) setSelection(lockedBy.id);
            },
          },
    messages,
    isLoading,
    isError,
    draft,
    setDraft,
    pending: here ? pending : null,
    live: here ? live : null,
    running: pending !== null || live !== null,
    failed,
    selectedBikeId,
    selectBike,
    send,
    sendQuestion,
    resume,
    turnCount,
    atLimit: billing !== undefined && isAtAiLimit(billing) ? billing : null,
    quota:
      billing === undefined || hasPro(billing)
        ? null
        : { used: billing.ai_questions_used, limit: billing.ai_questions_limit },
  };
}
