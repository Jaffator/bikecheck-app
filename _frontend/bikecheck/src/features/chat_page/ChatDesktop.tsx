// Desktop chat: a column the window's height, the thread scrolling inside it over the composer.
// A new conversation carries the composer under its greeting instead; Historie opens as a panel.
import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { Box, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { ChatActionsMenu } from "@/features/chat/ui/ChatActionsMenu";
import { AiLimitCard } from "@/features/chat/ui/AiLimitCard";
import { ChatComposerInline } from "@/features/chat/ui/ChatComposer";
import { ChatHistorySheet } from "@/features/chat/ui/ChatHistorySheet";
import { ChatBikeChips, ChatBody } from "./ChatBody";
import { useChatHeader } from "./useChatHeader";
import { useChatPage } from "./useChatPage";

// The desktop header (24 + 40 + 4, see AppLayout) and the page's own 12 above and 32 below the
// column, so it ends at the window's foot and the page itself never scrolls.
const CARD_HEIGHT = "calc(100dvh - 112px - var(--safe-area-inset-top, env(safe-area-inset-top, 0px)))";

// The thread's reading width, as the redesign sets it.
const COLUMN_WIDTH = 760;

export function ChatDesktop(): ReactElement {
  const { t } = useTranslation();
  const page = useChatPage();
  const { turnCount, running, live } = page;
  const threadRef = useRef<HTMLDivElement>(null);
  const [historyOpened, setHistoryOpened] = useState(false);
  const openHistory = useCallback((): void => setHistoryOpened(true), []);
  useChatHeader(page, openHistory);
  // A new conversation centres its greeting and composer rather than pinning the composer below.
  const empty = !page.isLoading && !page.isError && turnCount === 0;

  // The newest turn is the one being read, so the thread stays at its foot.
  useEffect(() => {
    const thread = threadRef.current;
    if (turnCount === 0 || thread === null) return;
    thread.scrollTo({ top: thread.scrollHeight, behavior: "smooth" });
  }, [turnCount, live?.timeline, page.conversation?.id]);

  const composer =
    page.atLimit !== null ? (
      <AiLimitCard limit={page.atLimit.ai_questions_limit} canRedeemKey={page.atLimit.can_redeem_key} />
    ) : (
      <ChatComposerInline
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
        chips={page.garage.length === 0 ? undefined : <ChatBikeChips page={page} />}
      />
    );

  return (
    // The header leaves 4px under its row; 12 more makes the page's 16px gap.
    <Box p="xl" pt={12}>
      <Box
        h={CARD_HEIGHT}
        maw={COLUMN_WIDTH}
        mx="auto"
        style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}
      >
        <Box
          ref={threadRef}
          style={{ flex: 1, minHeight: 0, overflowY: "auto", display: "flex", flexDirection: "column" }}
        >
          {/* Pushed to the foot, so a short thread sits over the composer as a long one does; the
              empty state is centred instead. */}
          <Box pt="lg" pb="xs" my={empty ? "auto" : undefined} mt={empty ? undefined : "auto"}>
            <ChatBody page={page} composer={composer} />
          </Box>
        </Box>
        {!empty && (
          <Box pt="sm" pb="md">
            {composer}
            <Text fz={11} c="text.8" px="sm" pt={8}>
              {t("chat.disclaimer")}
            </Text>
          </Box>
        )}
      </Box>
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
