// Desktop chat: the pane the window's height under the header, the thread scrolling across its
// whole width (so the scrollbar sits at the window's right edge) with the reading column centred
// in it, the composer pinned below. A new conversation carries the composer under its greeting
// instead; Historie opens as a panel from the sidebar.
import { useCallback, useEffect, useRef, type ReactElement } from "react";
import { Box, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { ChatActionsMenu } from "@/features/chat/ui/ChatActionsMenu";
import { AiLimitCard } from "@/features/chat/ui/AiLimitCard";
import { ChatComposerInline } from "@/features/chat/ui/ChatComposer";
import { ChatHistorySheet } from "@/features/chat/ui/ChatHistorySheet";
import { useChatNavStore } from "@/features/chat/chatNav.store";
import { ChatBody, ComposerBike } from "./ChatBody";
import { useChatHeader } from "./useChatHeader";
import { useChatPage } from "./useChatPage";

// The chat's bar header (16 + 40 + 16, see AppLayout), so the pane ends at the window's foot and
// the page itself never scrolls.
const PANE_HEIGHT = "calc(100dvh - 72px - var(--safe-area-inset-top, env(safe-area-inset-top, 0px)))";

// The thread's reading width, as the redesign sets it.
const COLUMN_WIDTH = 760;
// Air either side of the column when the window is narrow.
const GUTTER = 32;

export function ChatDesktop(): ReactElement {
  const { t } = useTranslation();
  const page = useChatPage();
  const { turnCount, running, live } = page;
  const threadRef = useRef<HTMLDivElement>(null);
  // Opened from the sidebar's "Všechny konverzace".
  const historyOpened = useChatNavStore((state) => state.historyOpened);
  const setHistoryOpened = useChatNavStore((state) => state.setHistoryOpened);
  const openHistory = useCallback((): void => setHistoryOpened(true), [setHistoryOpened]);
  useChatHeader(page, openHistory);
  // A new conversation centres its greeting and composer rather than pinning the composer below.
  const empty = !page.isLoading && !page.isError && turnCount === 0;

  // The thread scrolls, not the window, so the window drops its reserved scrollbar gutter.
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-own-scroll", "");
    return () => root.removeAttribute("data-own-scroll");
  }, []);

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
        bike={<ComposerBike page={page} />}
        quota={page.quota}
      />
    );

  return (
    <Box>
      <Box h={PANE_HEIGHT} style={{ display: "flex", flexDirection: "column", overflow: "hidden" }}>
        <Box
          ref={threadRef}
          style={{ flex: 1, minHeight: 0, overflowY: "auto", display: "flex", flexDirection: "column" }}
        >
          {/* A thread reads from the top down, as a document does; the empty state is centred. */}
          <Box
            w="100%"
            maw={COLUMN_WIDTH + 2 * GUTTER}
            mx="auto"
            px={GUTTER}
            pt="xl"
            pb="xs"
            my={empty ? "auto" : undefined}
          >
            <ChatBody page={page} composer={composer} />
          </Box>
        </Box>
        {!empty && (
          <Box w="100%" maw={COLUMN_WIDTH + 2 * GUTTER} mx="auto" px={GUTTER} pt="sm" pb="md">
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
