// Chat query hooks. Only the thread is cached here - the answer arrives on a stream, which
// react-query has nothing to say about.
import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from "@tanstack/react-query";
import { deleteChatThread, getAnswerTrace, getChatThread } from "./chat.api";
import type { AnswerTrace, ChatMessage, ChatMessageStatus, ChatThreadDeleted } from "./chat.types";

export const CHAT_THREAD_KEY = ["ai-chat", "thread"];

// The one thread of the logged-in user, so a return to the page lands where they left it.
export function useChatThread(): UseQueryResult<ChatMessage[]> {
  return useQuery({
    queryKey: CHAT_THREAD_KEY,
    queryFn: getChatThread,
  });
}

// The whole thread thrown away. The cache is emptied outright rather than refetched: there is
// nothing left to read, and the empty state must not wait for a round trip to say so.
export function useDeleteChatThread(): UseMutationResult<ChatThreadDeleted, Error, void> {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: deleteChatThread,
    onSuccess: () => {
      queryClient.setQueryData<ChatMessage[]>(CHAT_THREAD_KEY, []);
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
