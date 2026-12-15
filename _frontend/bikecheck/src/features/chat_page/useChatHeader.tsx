// The chat's header: "AI asistent / <conversation> ▾", Historie and Nová konverzace. Hung into the
// app header through its slots - desktop after the page title, the phone as a two-line title.
import { useEffect, type ReactElement } from "react";
import { ActionIcon, Button, Group, Stack, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { History, Plus, SquarePen } from "lucide-react";
import { ConversationTitleMenu } from "@/features/chat/ui/ConversationTitleMenu";
import { useIsDesktop } from "@/layout/breakpoints";
import { useHeaderStore } from "@/store/store";
import type { ChatPage } from "./useChatPage";

// ---------- Hangs the chat's controls into the app header while the page is mounted ----------
export function useChatHeader(page: ChatPage, openHistory: () => void): void {
  const { t } = useTranslation();
  const isDesktop = useIsDesktop();
  const setActionSlot = useHeaderStore((state) => state.setActionSlot);
  const setTitleSlot = useHeaderStore((state) => state.setTitleSlot);
  const { newConversation } = page;
  const id = page.conversation?.id ?? null;
  const title = page.conversation?.title ?? null;
  // Deleting under a live run is refused by the server, so the menu does not offer it.
  const runningHere = page.running && page.lockedBy === null;

  useEffect(() => {
    // Only primitives and stable callbacks above, so this does not run on every render.
    const conversation = id === null ? null : { id, title, updated_at: "" };
    const menu = (size: "sm" | "md"): ReactElement | null =>
      conversation === null ? null : (
        <ConversationTitleMenu
          conversation={conversation}
          size={size}
          running={runningHere}
          onDeleted={newConversation}
        />
      );

    if (isDesktop) {
      setActionSlot(
        <Group justify="space-between" wrap="nowrap" gap="md" style={{ flex: 1, minWidth: 0 }}>
          <Group gap={8} wrap="nowrap" style={{ minWidth: 0 }}>
            {conversation !== null && (
              <Text fz={20} c="text.8" aria-hidden>
                /
              </Text>
            )}
            {menu("md")}
          </Group>
          <Group gap="sm" wrap="nowrap">
            <Button
              variant="outline"
              radius="md"
              leftSection={<History size={16} color="var(--mantine-color-primary-5)" />}
              onClick={openHistory}
            >
              {t("chat.conversation.history")}
            </Button>
            {conversation !== null && (
              <Button
                variant="outline"
                radius="md"
                leftSection={<Plus size={16} color="var(--mantine-color-primary-5)" />}
                onClick={newConversation}
              >
                {t("chat.conversation.new")}
              </Button>
            )}
          </Group>
        </Group>,
      );
    } else {
      setTitleSlot(
        <Stack gap={0} style={{ minWidth: 0 }}>
          <Text fw={600} fz={16} c="text.6" lh={1.25}>
            {t("page.chat")}
          </Text>
          {menu("sm")}
        </Stack>,
      );
      setActionSlot(
        <Group gap={0} wrap="nowrap">
          <ActionIcon variant="transparent" size="lg" aria-label={t("chat.conversation.history")} onClick={openHistory}>
            <History size={20} color="var(--mantine-color-text-6)" />
          </ActionIcon>
          {conversation !== null && (
            <ActionIcon variant="transparent" size="lg" aria-label={t("chat.conversation.new")} onClick={newConversation}>
              <SquarePen size={20} color="var(--mantine-color-text-6)" />
            </ActionIcon>
          )}
        </Group>,
      );
    }

    return () => {
      setActionSlot(null);
      setTitleSlot(null);
    };
  }, [id, title, runningHere, isDesktop, newConversation, openHistory, setActionSlot, setTitleSlot, t]);
}
