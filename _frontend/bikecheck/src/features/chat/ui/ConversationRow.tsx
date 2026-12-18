// One conversation as a row with its ⋯ menu: rename in place, or delete for good. The sidebar's
// small rows under AI asistent and Historie's larger ones. Where there is a mouse the ⋯ shows on
// hover (and while its menu is open); on touch, with no hover, it is there all the time.
import { useState, type ReactElement } from "react";
import { Menu, Text, TextInput } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { Ellipsis, Pencil, Trash2 } from "lucide-react";
import { ConfirmModal } from "@/components/ConfirmModal";
import { useDeleteConversation, useRenameConversation } from "../chat.queries";
import type { ChatConversation } from "../chat.types";
import { useChatNavStore } from "../chatNav.store";

// The backend's longest title.
const TITLE_MAX_LENGTH = 80;

const SIZES = {
  // The sidebar: indented under AI asistent, quiet until hovered.
  nav: {
    height: 32,
    fontSize: 13,
    radius: 8,
    dots: 24,
    dotsRadius: 6,
    dotsIcon: 16,
  },
  // Historie: a finger's height.
  sheet: {
    height: 48,
    fontSize: 15,
    radius: 12,
    dots: 40,
    dotsRadius: 10,
    dotsIcon: 18,
  },
} as const;

interface ConversationRowProps {
  conversation: ChatConversation;
  variant: keyof typeof SIZES;
  // The one on screen, which carries the highlight.
  current: boolean;
  onOpen: (id: number) => void;
}

export function ConversationRow({ conversation, variant, current, onOpen }: ConversationRowProps): ReactElement {
  const { t } = useTranslation();
  const size = SIZES[variant];
  const [editing, setEditing] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const rename = useRenameConversation();
  const remove = useDeleteConversation();
  const runningId = useChatNavStore((state) => state.runningId);
  const setSelection = useChatNavStore((state) => state.setSelection);
  const title = conversation.title ?? t("chat.conversation.new");
  const nav = variant === "nav";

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
            height: size.height,
            minHeight: size.height,
            borderRadius: size.radius,
            backgroundColor: "var(--mantine-color-cards-7)",
            border: "1px solid var(--mantine-color-inputs-5)",
            color: "var(--mantine-color-text-6)",
            fontSize: size.fontSize,
          },
        }}
      />
    );
  }

  const tone = current
    ? "bg-cards-500 text-text-600"
    : nav
      ? "text-text-800 hover:bg-white/[0.04] hover:text-text-600"
      : "text-text-600 hover:bg-white/[0.04]";

  return (
    <>
      <div
        className={`group flex items-center gap-1.5 transition-colors duration-150 ${tone}`}
        style={{
          height: size.height,
          borderRadius: size.radius,
          paddingLeft: nav ? 10 : 12,
          paddingRight: 4,
        }}
      >
        <button
          type="button"
          onClick={() => onOpen(conversation.id)}
          aria-current={current ? "page" : undefined}
          className="flex h-full min-w-0 flex-1 cursor-pointer items-center text-left text-inherit"
        >
          <Text fz={size.fontSize} inherit truncate="end">
            {title}
          </Text>
        </button>
        <Menu position="bottom-start" radius="md" withinPortal>
          <Menu.Target>
            {/* Native, so the classes are not beaten by Mantine's unlayered button styles. */}
            <button
              type="button"
              aria-label={t("chat.conversation.options")}
              className={`flex shrink-0 cursor-pointer items-center justify-center [@media(hover:hover)]:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 data-[expanded]:opacity-100 ${nav ? "bg-white/[0.08] text-text-600" : "text-text-800"}`}
              style={{
                width: size.dots,
                height: size.dots,
                borderRadius: size.dotsRadius,
              }}
            >
              <Ellipsis size={size.dotsIcon} />
            </button>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item
              color="text"
              fz={13}
              leftSection={<Pencil size={15} />}
              onClick={() => setEditing(conversation.title ?? "")}
            >
              {t("chat.conversation.rename")}
            </Menu.Item>
            <Menu.Item
              color="red.5"
              fz={13}
              leftSection={<Trash2 size={15} />}
              // The server refuses to delete under a live run.
              disabled={runningId === conversation.id}
              onClick={() => setConfirming(true)}
            >
              {t("chat.conversation.delete")}
            </Menu.Item>
          </Menu.Dropdown>
        </Menu>
      </div>

      <ConfirmModal
        opened={confirming}
        onCancel={() => setConfirming(false)}
        onConfirm={() => {
          remove.mutate(conversation.id, {
            onSuccess: () => {
              setConfirming(false);
              // The one on screen is gone, so the page falls back to a new conversation.
              if (current) setSelection("new");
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
