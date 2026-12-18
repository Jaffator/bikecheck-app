// The conversation's title in the header, with its ▾ menu: rename in place, or delete for good.
import { useState, type ReactElement } from "react";
import { Group, Menu, Text, TextInput, UnstyledButton } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { ChevronDown, Pencil, Trash2 } from "lucide-react";
import { ConfirmModal } from "@/components/ConfirmModal";
import { useDeleteConversation, useRenameConversation } from "../chat.queries";
import type { ChatConversation } from "../chat.types";

// The backend's longest title.
const TITLE_MAX_LENGTH = 80;

interface ConversationTitleMenuProps {
  conversation: ChatConversation;
  // The phone's header line is small and dim; the desktop's sits after "AI asistent /".
  size: "sm" | "md";
  // Its answer is being worked out; the server refuses to delete under a live run.
  running: boolean;
  // Back to the empty state once it is gone.
  onDeleted: () => void;
}

export function ConversationTitleMenu({ conversation, size, running, onDeleted }: ConversationTitleMenuProps): ReactElement {
  const { t } = useTranslation();
  const [editing, setEditing] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const rename = useRenameConversation();
  const remove = useDeleteConversation();
  const title = conversation.title ?? t("chat.conversation.new");
  const fontSize = size === "sm" ? 12 : 14;

  // Enter or leaving the field saves; a blank or unchanged title saves nothing.
  function save(): void {
    const next = editing?.trim() ?? "";
    setEditing(null);
    if (next.length === 0 || next === conversation.title) return;
    rename.mutate({ id: conversation.id, title: next });
  }

  if (editing !== null) {
    return (
      <TextInput
        size="xs"
        autoFocus
        aria-label={t("chat.conversation.rename")}
        value={editing}
        maxLength={TITLE_MAX_LENGTH}
        onChange={(event) => setEditing(event.currentTarget.value)}
        onBlur={save}
        onKeyDown={(event) => {
          if (event.key === "Enter") save();
          if (event.key === "Escape") setEditing(null);
        }}
        styles={{
          input: {
            backgroundColor: "var(--mantine-color-cards-7)",
            border: "1px solid var(--mantine-color-inputs-5)",
            color: "var(--mantine-color-text-6)",
            fontSize,
          },
        }}
        style={{ minWidth: 0, maxWidth: 320 }}
      />
    );
  }

  return (
    <>
      <Menu position="bottom-start" radius="md" withinPortal>
        <Menu.Target>
          <UnstyledButton
            aria-label={t("chat.conversation.menu")}
            className={size === "md" ? "hover:bg-white/5" : undefined}
            style={
              size === "md"
                ? {
                    minWidth: 0,
                    height: 32,
                    padding: "0 10px",
                    borderRadius: 8,
                    transition: "background-color 150ms",
                  }
                : { minWidth: 0 }
            }
          >
            <Group gap={6} wrap="nowrap" c="var(--color-text-dim)" h="100%">
              <Text fz={fontSize} inherit truncate="end">
                {title}
              </Text>
              <ChevronDown size={14} strokeWidth={2} style={{ flexShrink: 0 }} />
            </Group>
          </UnstyledButton>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Item
            color="text"
            py={12}
            fw={600}
            leftSection={<Pencil size={18} />}
            onClick={() => setEditing(conversation.title ?? "")}
          >
            {t("chat.conversation.rename")}
          </Menu.Item>
          <Menu.Item
            color="red.5"
            py={12}
            fw={600}
            leftSection={<Trash2 size={18} />}
            disabled={running}
            onClick={() => setConfirming(true)}
          >
            {t("chat.conversation.delete")}
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>

      <ConfirmModal
        opened={confirming}
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          remove.mutate(conversation.id, {
            onSuccess: () => {
              setConfirming(false);
              onDeleted();
            },
          });
        }}
        title={t("chat.conversation.deleteTitle")}
        body={t("chat.conversation.deleteBody", { title })}
        cancelLabel={t("chat.clearConfirmCancel")}
        confirmLabel={t("chat.clearConfirmAction")}
        pending={remove.isPending}
      >
        {remove.isError && (
          <Text fz={13} c="red.5">
            {t("chat.conversation.deleteFailed")}
          </Text>
        )}
      </ConfirmModal>
    </>
  );
}
