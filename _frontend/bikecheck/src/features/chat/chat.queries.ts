// Chat query hooks. The conversations are cached here - the answer arrives on a stream, which
// react-query has nothing to say about.
import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from "@tanstack/react-query";
import {
  deleteAllConversations,
  deleteConversation,
  getAnswerTrace,
  getChatConversations,
  getConversationMessages,
  renameConversation,
} from "./chat.api";
import type { AnswerTrace, ChatConversation, ChatDeleted, ChatMessage, ChatMessageStatus } from "./chat.types";

export const CHAT_CONVERSATIONS_KEY = ["ai-chat", "conversations"];
// Every conversation's messages sit under this prefix, so a finished run invalidates them in one go.
export const CHAT_MESSAGES_KEY = ["ai-chat", "messages"];

export function conversationMessagesKey(conversationId: number): (string | number)[] {
  return [...CHAT_MESSAGES_KEY, conversationId];
}

// The owner's conversations, newest question first.
export function useChatConversations(): UseQueryResult<ChatConversation[]> {
  return useQuery({ queryKey: CHAT_CONVERSATIONS_KEY, queryFn: getChatConversations });
}

// One conversation's messages; nothing is read for the empty state.
export function useConversationMessages(conversationId: number | null): UseQueryResult<ChatMessage[]> {
  return useQuery({
    queryKey: conversationMessagesKey(conversationId ?? 0),
    queryFn: () => getConversationMessages(conversationId ?? 0),
    enabled: conversationId !== null,
  });
}

// The owner's own title, written into the list at once.
export function useRenameConversation(): UseMutationResult<ChatConversation, Error, { id: number; title: string }> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, title }) => renameConversation(id, title),
    onSuccess: (renamed) => {
      queryClient.setQueryData<ChatConversation[]>(CHAT_CONVERSATIONS_KEY, (list) =>
        list?.map((row) => (row.id === renamed.id ? { ...row, title: renamed.title } : row)),
      );
    },
  });
}

// One conversation gone; the list drops it without waiting for a round trip.
export function useDeleteConversation(): UseMutationResult<ChatDeleted, Error, number> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: deleteConversation,
    onSuccess: (_deleted, id) => {
      queryClient.setQueryData<ChatConversation[]>(CHAT_CONVERSATIONS_KEY, (list) =>
        list?.filter((row) => row.id !== id),
      );
      queryClient.removeQueries({ queryKey: conversationMessagesKey(id) });
    },
  });
}

// "Delete my chat": every conversation, emptied outright rather than refetched.
export function useDeleteAllConversations(): UseMutationResult<ChatDeleted, Error, void> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: deleteAllConversations,
    onSuccess: () => {
      queryClient.setQueryData<ChatConversation[]>(CHAT_CONVERSATIONS_KEY, []);
      queryClient.removeQueries({ queryKey: CHAT_MESSAGES_KEY });
    },
  });
}

// ---------- The saved run timeline of an answer ----------
// Keyed by status: a resumed answer gains agents. Read once; an untraced answer is not asked again.
export function answerTraceQuery(messageId: number, status: ChatMessageStatus): {
  queryKey: (string | number)[];
  queryFn: () => Promise<AnswerTrace>;
  staleTime: number;
  retry: false;
} {
  return {
    queryKey: ["ai-chat", "trace", messageId, status],
    queryFn: () => getAnswerTrace(messageId),
    staleTime: Infinity,
    retry: false,
  };
}

export function useAnswerTrace(messageId: number, status: ChatMessageStatus): UseQueryResult<AnswerTrace> {
  return useQuery(answerTraceQuery(messageId, status));
}
