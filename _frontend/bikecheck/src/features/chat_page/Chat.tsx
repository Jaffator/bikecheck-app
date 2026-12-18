// Chat page. Conversations per user, a question typed at the bottom, and the run timeline while
// the answer is worked out. The bike menu sits in the composer and says what a question is about
// before it is sent.
import { useCallback, useEffect, type ReactElement } from "react";
import { Box } from "@mantine/core";
import { ChatComposer } from "@/features/chat/ui/ChatComposer";
import { ChatActionsMenu } from "@/features/chat/ui/ChatActionsMenu";
import { AiLimitCardPinned } from "@/features/chat/ui/AiLimitCard";
import { ChatHistorySheet } from "@/features/chat/ui/ChatHistorySheet";
import { useChatNavStore } from "@/features/chat/chatNav.store";
import { useIsDesktop } from "@/layout/breakpoints";
import { ChatBody, ComposerBike } from "./ChatBody";
import { ChatDesktop } from "./ChatDesktop";
import { useChatHeader } from "./useChatHeader";
import { useChatPage } from "./useChatPage";

// Room for the composer, which floats and so keeps nothing clear of itself. The bike menu
// rides on it, so its row is part of the gap.
const COMPOSER_ROOM = "calc(9rem + var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 10px)))";

// The limit card stands taller than the composer it replaces.
const LIMIT_CARD_ROOM = "calc(14rem + var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 10px)))";

export function Chat(): ReactElement {
  const isDesktop = useIsDesktop();
  return isDesktop ? <ChatDesktop /> : <ChatPhone />;
}

function ChatPhone(): ReactElement {
  const page = useChatPage();
  const { turnCount, running, live } = page;
  const historyOpened = useChatNavStore((state) => state.historyOpened);
  const setHistoryOpened = useChatNavStore((state) => state.setHistoryOpened);
  const openHistory = useCallback((): void => setHistoryOpened(true), [setHistoryOpened]);
  useChatHeader(page, openHistory);

  // The newest turn is the one being read, so the thread stays at its foot.
  useEffect(() => {
    if (turnCount === 0) return;
    window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" });
  }, [turnCount, live?.timeline, page.conversation?.id]);

  return (
    <Box>
      <Box px="var(--page-inset)" pt="md" pb={page.atLimit !== null ? LIMIT_CARD_ROOM : COMPOSER_ROOM}>
        <ChatBody page={page} />
      </Box>
      {page.atLimit !== null ? (
        <AiLimitCardPinned limit={page.atLimit.ai_questions_limit} canRedeemKey={page.atLimit.can_redeem_key} />
      ) : (
        <ChatComposer
          value={page.draft}
          onChange={page.setDraft}
          onSend={page.send}
          running={running}
          failed={page.failed}
          locked={page.locked}
          actions={
            <ChatActionsMenu
              canClear={(page.conversations?.length ?? 0) > 0}
              disabled={running}
              onCleared={page.newConversation}
            />
          }
          bike={<ComposerBike page={page} />}
          quota={page.quota}
        />
      )}
      <ChatHistorySheet
        opened={historyOpened}
        onClose={() => setHistoryOpened(false)}
        conversations={page.conversations ?? []}
        currentId={page.conversation?.id ?? null}
        onOpen={page.openConversation}
      />
    </Box>
  );
}
