// The five latest conversations under the sidebar's AI asistent row, on the chat page only, and
// "Všechny konverzace ›" opening Historie. Indented and tied to the row by a thin line; with no
// conversations there is nothing to show.
import type { ReactElement } from "react";
import { Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { ChevronRight } from "lucide-react";
import { useChatConversations } from "../chat.queries";
import { useChatNavStore } from "../chatNav.store";
import { ConversationRow } from "./ConversationRow";

const SHOWN = 5;

// The guide line stands under the row icon's centre: the row's 12px padding plus half its 20px icon.
const GUIDE_LEFT = 21;

export function SidebarConversations(): ReactElement | null {
  const { t } = useTranslation();
  const { data: conversations } = useChatConversations();
  const currentId = useChatNavStore((state) => state.openId);
  const setSelection = useChatNavStore((state) => state.setSelection);
  const setHistoryOpened = useChatNavStore((state) => state.setHistoryOpened);
  if (conversations === undefined || conversations.length === 0) return null;

  return (
    <nav
      aria-label={t("chat.conversation.recentNav")}
      className="mt-0.5 flex flex-col gap-px border-l border-white/10 pl-2"
      style={{ marginLeft: GUIDE_LEFT }}
    >
      {conversations.slice(0, SHOWN).map((conversation) => (
        <ConversationRow
          key={conversation.id}
          conversation={conversation}
          variant="nav"
          current={conversation.id === currentId}
          onOpen={setSelection}
        />
      ))}
      {/* A native button: Mantine's unlayered button styles would beat the hover classes. */}
      <button
        type="button"
        onClick={() => setHistoryOpened(true)}
        className="flex h-8 cursor-pointer items-center gap-1.5 rounded-lg pl-2.5 pr-2 text-left text-text-800 transition-colors duration-150 hover:bg-white/[0.04] hover:text-text-600"
      >
        <Text fz={13} inherit style={{ flex: 1 }}>
          {t("chat.conversation.all")}
        </Text>
        <ChevronRight size={14} strokeWidth={2} />
      </button>
    </nav>
  );
}
