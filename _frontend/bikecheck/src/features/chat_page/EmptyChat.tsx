// A new conversation: a greeting, the composer (desktop), four questions to send at once and, on
// the phone, the three latest conversations. The first question creates the conversation. Each question wears one
// bare line icon in the dim text colour - no tinted tile, the words carry it.
import type { ReactElement, ReactNode } from "react";
import { Box, Group, SimpleGrid, Stack, Text, Title, UnstyledButton } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { Link, Receipt, SlidersHorizontal, Wrench, type LucideIcon } from "lucide-react";
import Bikecheck from "@/assets/icons/bikecheck/bikecheck.svg?react";
import { Eyebrow } from "@/components/Eyebrow";
import type { ChatConversation } from "@/features/chat/chat.types";
import { ConversationList } from "@/features/chat/ui/ConversationList";
import { useCurrentUser } from "@/features/users/users.queries";

const SUGGESTIONS: { key: string; icon: LucideIcon }[] = [
  { key: "chat.suggestionService", icon: Wrench },
  { key: "chat.suggestionChain", icon: Link },
  { key: "chat.suggestionSpend", icon: Receipt },
  { key: "chat.suggestionSuspension", icon: SlidersHorizontal },
];

const RECENT_COUNT = 3;
const MARK_SIZE = 44;

interface EmptyChatProps {
  conversations: ChatConversation[];
  onOpen: (id: number) => void;
  onAsk: (question: string) => void;
  // A run is going, so a suggestion would only be refused.
  disabled: boolean;
  // Desktop's large composer stands under the greeting; the phone keeps its pinned one.
  composer?: ReactNode;
}

export function EmptyChat({ conversations, onOpen, onAsk, disabled, composer }: EmptyChatProps): ReactElement {
  const { t } = useTranslation();
  const { data: user } = useCurrentUser();
  const firstName = user?.name.split(" ")[0] ?? "";
  // Desktop (the one that brings its composer) lists the latest conversations in the sidebar,
  // so only the phone repeats them here.
  const recent = composer === undefined ? conversations.slice(0, RECENT_COUNT) : [];

  return (
    <Stack gap={28} w="100%" maw={720} mx="auto" py="lg">
      <Stack gap={14} align="center" ta="center">
        <Box
          w={MARK_SIZE}
          h={MARK_SIZE}
          bg="primary.6"
          c="textDark.6"
          style={{ borderRadius: 12, display: "flex", alignItems: "center", justifyContent: "center" }}
        >
          <Bikecheck width={26} height={16} />
        </Box>
        <Title order={2} fz={26} fw={600} c="text.6" lts="var(--tracking-display)">
          {firstName === "" ? t("chat.welcomeAnonymous") : t("chat.welcome", { name: firstName })}
        </Title>
        <Text fz={15} c="var(--color-text-dim)" maw={480}>
          {t("chat.welcomeBody")}
        </Text>
      </Stack>

      {composer}

      <SimpleGrid cols={{ base: 1, xs: 2 }} spacing={10}>
        {SUGGESTIONS.map(({ key, icon: Icon }) => (
          <UnstyledButton
            key={key}
            disabled={disabled}
            onClick={() => onAsk(t(key))}
            mih={60}
            px={14}
            py={12}
            className="hover:bg-white/[0.03]"
            style={{
              borderRadius: 12,
              border: "1px solid var(--color-border-subtle)",
              opacity: disabled ? 0.5 : 1,
              transition: "background-color 150ms",
            }}
          >
            <Group gap={12} wrap="nowrap">
              <Icon size={16} strokeWidth={1.5} color="var(--color-text-dim)" aria-hidden style={{ flexShrink: 0 }} />
              <Text fz={14} c="text.6">
                {t(key)}
              </Text>
            </Group>
          </UnstyledButton>
        ))}
      </SimpleGrid>

      {recent.length > 0 && (
        <Stack gap={4}>
          <Box px={4} pb={6}>
            <Eyebrow>{t("chat.conversation.recent")}</Eyebrow>
          </Box>
          <ConversationList conversations={recent} currentId={null} onOpen={onOpen} />
        </Stack>
      )}
    </Stack>
  );
}
