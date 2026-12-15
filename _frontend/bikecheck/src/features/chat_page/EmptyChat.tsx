// A new conversation: a greeting, the composer (desktop), four questions to send at once and the
// three latest conversations. The first question creates the conversation.
import type { ReactElement, ReactNode } from "react";
import { Box, Group, SimpleGrid, Stack, Text, Title, UnstyledButton } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { BarChart3, CircleDollarSign, SlidersHorizontal, Wrench, type LucideIcon } from "lucide-react";
import Bikecheck from "@/assets/icons/bikecheck/bikecheck.svg?react";
import { Eyebrow } from "@/components/Eyebrow";
import type { ChatConversation } from "@/features/chat/chat.types";
import { ConversationList } from "@/features/chat/ui/ConversationList";
import { useCurrentUser } from "@/features/users/users.queries";

const SUGGESTIONS: { key: string; icon: LucideIcon }[] = [
  { key: "chat.suggestionService", icon: Wrench },
  { key: "chat.suggestionChain", icon: BarChart3 },
  { key: "chat.suggestionSpend", icon: CircleDollarSign },
  { key: "chat.suggestionSuspension", icon: SlidersHorizontal },
];

const RECENT_COUNT = 3;
const MARK_SIZE = 44;
const ICON_BOX = 32;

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
  const recent = conversations.slice(0, RECENT_COUNT);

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
            style={{
              borderRadius: 14,
              border: "1px solid var(--color-border-subtle)",
              opacity: disabled ? 0.5 : 1,
            }}
          >
            <Group gap={12} wrap="nowrap">
              <Box
                w={ICON_BOX}
                h={ICON_BOX}
                bg="cards.6"
                c="primary.6"
                style={{ flexShrink: 0, borderRadius: 9, display: "flex", alignItems: "center", justifyContent: "center" }}
              >
                <Icon size={16} />
              </Box>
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
