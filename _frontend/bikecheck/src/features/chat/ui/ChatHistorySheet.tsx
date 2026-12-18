// Historie: every conversation, newest first, under Dnes / Včera / Tento týden / Starší, with a
// search over the titles. A panel from the right on desktop (the sidebar's "Všechny konverzace"),
// a bottom sheet on the phone (the header's clock); picking one opens it and closes the sheet.
// Each row's ⋯ renames or deletes it.
import { useState, type ReactElement } from "react";
import { Box, Stack, Text, TextInput } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { Search } from "lucide-react";
import { ResponsiveSheet } from "@/components/ResponsiveSheet";
import type { ChatConversation } from "../chat.types";
import { groupConversations, matchesSearch, type ConversationGroup } from "../conversations";
import { ConversationRow } from "./ConversationRow";

// The app's sheet layer, above the floating composer and the header.
const SHEET_Z_INDEX = 320;

const GROUP_KEYS: Record<ConversationGroup, string> = {
  today: "chat.conversation.groupToday",
  yesterday: "chat.conversation.groupYesterday",
  week: "chat.conversation.groupWeek",
  older: "chat.conversation.groupOlder",
};

interface ChatHistorySheetProps {
  opened: boolean;
  onClose: () => void;
  conversations: ChatConversation[];
  currentId: number | null;
  onOpen: (id: number) => void;
}

export function ChatHistorySheet({
  opened,
  onClose,
  conversations,
  currentId,
  onOpen,
}: ChatHistorySheetProps): ReactElement {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const untitled = t("chat.conversation.new");
  const found = conversations.filter((conversation) => matchesSearch(conversation.title ?? untitled, query));
  const groups = groupConversations(found, new Date());

  function close(): void {
    onClose();
    setQuery("");
  }

  return (
    <ResponsiveSheet
      opened={opened}
      onClose={close}
      desktop="panel"
      title={
        <Text fw={700} fz={18} c="text.6">
          {t("chat.conversation.history")}
        </Text>
      }
      zIndex={SHEET_Z_INDEX}
      styles={{ content: { height: "auto", maxHeight: "88dvh" } }}
    >
      {conversations.length === 0 ? (
        <Text fz={14} c="var(--color-text-dim)">
          {t("chat.conversation.historyEmpty")}
        </Text>
      ) : (
        <Stack gap={0}>
          <TextInput
            type="search"
            aria-label={t("chat.conversation.searchLabel")}
            placeholder={t("chat.conversation.search")}
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            leftSection={<Search size={16} color="var(--color-text-dim)" />}
            styles={{
              input: {
                height: 44,
                borderRadius: 12,
                border: 0,
                backgroundColor: "rgba(255, 255, 255, 0.05)",
                color: "var(--mantine-color-text-6)",
                // 16 px on the phone: anything smaller makes the webview zoom in on focus.
                fontSize: 16,
              },
            }}
          />
          {groups.length === 0 && (
            <Text fz={14} c="var(--color-text-dim)" px={12} pt="md">
              {t("chat.conversation.searchEmpty")}
            </Text>
          )}
          {groups.map(({ group, conversations: rows }) => (
            <Box key={group}>
              <Text fz={11} tt="uppercase" lts="var(--tracking-label)" c="var(--color-text-dim)" px={12} pt={14} pb={4}>
                {t(GROUP_KEYS[group])}
              </Text>
              <Stack gap={1}>
                {rows.map((conversation) => (
                  <ConversationRow
                    key={conversation.id}
                    conversation={conversation}
                    variant="sheet"
                    current={conversation.id === currentId}
                    onOpen={(id) => {
                      onOpen(id);
                      close();
                    }}
                  />
                ))}
              </Stack>
            </Box>
          ))}
        </Stack>
      )}
    </ResponsiveSheet>
  );
}
