// Conversations as rows: title and "dnes / včera / 3. 12.". Historie lists them all, the empty
// state the three latest.
import type { ReactElement } from "react";
import { Group, Text, UnstyledButton } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { PANEL_HAIRLINE } from "@/components/panelRows";
import type { ChatConversation } from "../chat.types";
import { conversationDay } from "../conversations";

const ROW_HEIGHT = 44;

interface ConversationListProps {
  conversations: ChatConversation[];
  // The one on screen, marked so Historie says where the owner is.
  currentId: number | null;
  onOpen: (id: number) => void;
}

export function ConversationList({ conversations, currentId, onOpen }: ConversationListProps): ReactElement {
  const { t, i18n } = useTranslation();
  const now = new Date();
  const dateFormat = new Intl.DateTimeFormat(i18n.language, { day: "numeric", month: "numeric" });

  function dayLabel(iso: string): string {
    const day = conversationDay(iso, now);
    if (day === "today") return t("chat.conversation.today");
    if (day === "yesterday") return t("chat.conversation.yesterday");
    return dateFormat.format(new Date(iso));
  }

  return (
    <>
      {conversations.map((conversation, index) => (
        <UnstyledButton
          key={conversation.id}
          w="100%"
          mih={ROW_HEIGHT}
          px={4}
          onClick={() => onOpen(conversation.id)}
          aria-current={conversation.id === currentId ? "true" : undefined}
          style={index === 0 ? undefined : { borderTop: PANEL_HAIRLINE }}
        >
          <Group justify="space-between" wrap="nowrap" gap="sm">
            <Text fz={14} c="text.6" fw={conversation.id === currentId ? 600 : 400} truncate="end">
              {conversation.title ?? t("chat.conversation.new")}
            </Text>
            <Text fz={12} c="var(--color-text-dim)" className="tabular-nums" style={{ flexShrink: 0 }}>
              {dayLabel(conversation.updated_at)}
            </Text>
          </Group>
        </UnstyledButton>
      ))}
    </>
  );
}
