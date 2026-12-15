// The pieces of the chat page the phone and the desktop draw alike.
import type { ReactElement, ReactNode } from "react";
import { Skeleton, Stack, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { BikeFilterChips } from "@/features/service/ui/BikeFilterChips";
import { ChatThread } from "@/features/chat/ui/ChatThread";
import { EmptyChat } from "./EmptyChat";
import type { ChatPage } from "./useChatPage";

// The thread, or what stands in for it while it loads, fails or is still empty. `composer` is
// desktop's large one, which the empty state carries under its greeting.
export function ChatBody({ page, composer }: { page: ChatPage; composer?: ReactNode }): ReactElement {
  const { t } = useTranslation();
  const { isLoading, isError, turnCount } = page;

  return (
    <>
      {isLoading && (
        <Stack gap="md">
          {[0, 1].map((row) => (
            <Skeleton key={row} h={72} radius="md" />
          ))}
        </Stack>
      )}
      {isError && <Text c="red">{t("chat.loadFailed")}</Text>}
      {!isLoading && !isError && turnCount === 0 && (
        <EmptyChat
          conversations={page.conversations ?? []}
          onOpen={page.openConversation}
          onAsk={page.sendQuestion}
          disabled={page.running}
          composer={composer}
        />
      )}
      {!isLoading && !isError && turnCount > 0 && (
        <ChatThread
          messages={page.messages ?? []}
          bikes={page.garage}
          pending={page.pending}
          live={page.live}
          onResume={page.resume}
          running={page.running}
        />
      )}
    </>
  );
}

// A garage of one has no all-bikes chip: there is nothing else to ask about.
export function ChatBikeChips({ page }: { page: ChatPage }): ReactElement {
  return (
    <BikeFilterChips
      bikes={page.garage}
      selected={page.selectedBikeId}
      onSelect={page.selectBike}
      withAllBikes={page.garage.length > 1}
      opaque
    />
  );
}
