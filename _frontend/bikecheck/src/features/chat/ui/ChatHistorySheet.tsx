// Historie: every conversation, newest first. A panel from the right on desktop, a bottom sheet
// on the phone; picking one opens it and closes the sheet.
import type { ReactElement } from "react";
import { Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { ResponsiveSheet } from "@/components/ResponsiveSheet";
import type { ChatConversation } from "../chat.types";
import { ConversationList } from "./ConversationList";

// The app's sheet layer, above the floating composer and the header.
const SHEET_Z_INDEX = 320;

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

  return (
    <ResponsiveSheet
      opened={opened}
      onClose={onClose}
      desktop="panel"
      title={
        <Text fw={600} fz={18} c="text.6">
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
        <ConversationList
          conversations={conversations}
          currentId={currentId}
          onOpen={(id) => {
            onOpen(id);
            onClose();
          }}
        />
      )}
    </ResponsiveSheet>
  );
}
