// The small cards under an answer: wear bars, verified / missing, and the choices a click sends.
import type { ReactElement } from "react";
import { Box, Button, Group, SimpleGrid, Stack, Text } from "@mantine/core";
import { Check } from "lucide-react";
import { useTranslation } from "react-i18next";
import { axisUnit, axisValue } from "@/features/service_tracking/intervalFigures";
import { nearestLimitIndex, wearBarFill } from "../answerCards";
import type { ChatCard, ChatWearItem } from "../chat.types";

const ACCENT = "var(--mantine-color-primary-6)";
const QUIET = "var(--color-text-dim)";
const GREY = "var(--color-muted)";
const CARD_STYLE = {
  borderRadius: 16,
  border: "1px solid var(--color-border-subtle)",
  backgroundColor: "var(--color-chat-surface)",
};

interface AnswerCardsProps {
  cards: ChatCard[];
  // Bike id → the composer's name for it, year added where two share a title.
  bikeNames: Map<number, string>;
  // Only the latest answer's choices, until the next question goes out; undefined hides them.
  onChoose?: (option: string) => void;
}

export function AnswerCards({ cards, bikeNames, onChoose }: AnswerCardsProps): ReactElement | null {
  const shown = cards.filter((card) => card.type !== "choices" || onChoose !== undefined);
  if (shown.length === 0) return null;

  return (
    <Stack gap={12} mt={12}>
      {shown.map((card, index) =>
        card.type === "wear" ? (
          <WearCard key={index} items={card.items} bikeNames={bikeNames} />
        ) : card.type === "checklist" ? (
          <ChecklistCard key={index} verified={card.verified} missing={card.missing} />
        ) : (
          <Group key={index} gap={8}>
            {card.options.map((option) => (
              <Button
                key={option}
                variant="outline"
                radius="xl"
                size="sm"
                fw={400}
                onClick={() => onChoose?.(option)}
              >
                {option}
              </Button>
            ))}
          </Group>
        ),
      )}
    </Stack>
  );
}

// ---------- One row per reading: name, bar, "560 / 800 km" ----------
// The accent marks the one nearest its limit; the rest stay grey.
function WearCard({ items, bikeNames }: { items: ChatWearItem[]; bikeNames: Map<number, string> }): ReactElement {
  const { t, i18n } = useTranslation();
  const nearest = nearestLimitIndex(items);

  return (
    <Box px={16} py={6} style={CARD_STYLE}>
      {items.map((item, index) => {
        const figure =
          item.axis === "health_index"
            ? t("tracking.percentage", { value: item.percentage })
            : `${axisValue(item.axis, item.current, i18n.language)} / ${axisValue(item.axis, item.interval, i18n.language)} ${axisUnit(item.axis)}`;
        // Part and job: one part owes several jobs, so neither alone tells two rows apart.
        const part = `${item.component_desc === "" ? item.component_type : item.component_desc} · ${item.action_name}`;

        return (
          <Box
            key={index}
            py={12}
            style={{
              display: "grid",
              gridTemplateColumns: "minmax(0, 160px) minmax(0, 1fr) auto",
              alignItems: "center",
              gap: 16,
              borderTop: index === 0 ? undefined : "1px solid var(--color-border-subtle)",
            }}
          >
            <Stack gap={0} style={{ minWidth: 0 }}>
              <Text fz={14} fw={500} c="text.6" truncate>
                {bikeNames.get(item.bike_id) ?? item.bike}
              </Text>
              <Text fz={12} c={QUIET} truncate>
                {part}
              </Text>
            </Stack>
            <Box h={6} style={{ borderRadius: 999, backgroundColor: "var(--color-surface-well)" }}>
              <Box
                h="100%"
                style={{
                  width: `${wearBarFill(item.percentage) * 100}%`,
                  borderRadius: 999,
                  backgroundColor: index === nearest ? ACCENT : GREY,
                }}
              />
            </Box>
            <Text className="tabular-nums" fz={13} c={QUIET} ta="right">
              {figure}
            </Text>
          </Box>
        );
      })}
    </Box>
  );
}

// ---------- "Ověřeno" ✓ and "Chybí" ◌ side by side; stacked on the phone ----------
function ChecklistCard({ verified, missing }: { verified: string[]; missing: string[] }): ReactElement {
  const { t } = useTranslation();
  const columns = [
    { label: t("chat.cards.verified"), items: verified, done: true },
    { label: t("chat.cards.missing"), items: missing, done: false },
  ].filter((column) => column.items.length > 0);

  return (
    <SimpleGrid
      cols={{ base: 1, sm: columns.length }}
      spacing={1}
      verticalSpacing={1}
      style={{ ...CARD_STYLE, overflow: "hidden", backgroundColor: "var(--color-border-subtle)" }}
    >
      {columns.map((column) => (
        <Stack key={column.label} gap={8} px={16} py={14} bg="var(--color-chat-surface)">
          <Text fz={11} tt="uppercase" c={QUIET} style={{ letterSpacing: "var(--tracking-label)" }}>
            {column.label}
          </Text>
          {column.items.map((item) => (
            <Group key={item} gap={8} wrap="nowrap" align="flex-start">
              {column.done ? (
                <Check size={16} color={ACCENT} strokeWidth={2.2} style={{ flexShrink: 0 }} aria-hidden />
              ) : (
                <svg width={16} height={16} viewBox="0 0 24 24" fill="none" aria-hidden style={{ flexShrink: 0 }}>
                  <circle cx="12" cy="12" r="8" stroke={GREY} strokeWidth="2" strokeDasharray="3 3" />
                </svg>
              )}
              <Text fz={13} c={column.done ? "text.6" : QUIET}>
                {item}
              </Text>
            </Group>
          ))}
        </Stack>
      ))}
    </SimpleGrid>
  );
}
