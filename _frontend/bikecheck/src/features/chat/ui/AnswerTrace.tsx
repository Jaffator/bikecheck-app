// Under an answer: "How I got there", expanded on demand, and for admins what the answer cost.
import { useState, type ReactElement } from "react";
import { Box, Group, Loader, Stack, Text, UnstyledButton } from "@mantine/core";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useCurrentUser } from "@/features/users/users.queries";
import { formatNumber } from "@/utils/number";
import { useAnswerCost, useAnswerTrace } from "../chat.queries";
import type { AgentCost, AgentTrace, ChatMessage } from "../chat.types";

const DIM = "var(--color-text-dim)";

export function AnswerTrace({ message }: { message: ChatMessage }): ReactElement {
  const { t, i18n } = useTranslation();
  const [opened, setOpened] = useState(false);
  const { data: user } = useCurrentUser();
  const isAdmin = user?.is_admin === true;
  const trace = useAnswerTrace(message.id, message.status, opened);
  const cost = useAnswerCost(message.id, message.status, isAdmin);

  // Tokens with two decimals of CZK: one answer costs well under a crown.
  const czk = (amount: number | null): string =>
    amount === null ? "?" : formatNumber(amount, i18n.language, { maximumFractionDigits: 2 });
  const tokens = (row: Pick<AgentCost, "input_tokens" | "output_tokens">): string =>
    formatNumber(row.input_tokens + row.output_tokens, i18n.language);

  return (
    <Stack gap={6} mt={10}>
      <Group gap={12}>
        <UnstyledButton onClick={() => setOpened((now) => !now)} aria-expanded={opened}>
          <Group gap={4} wrap="nowrap">
            <Text fz={12} c={DIM}>
              {t("chat.trace.toggle")}
            </Text>
            <ChevronDown
              size={14}
              color={DIM}
              style={{
                transform: opened ? "rotate(180deg)" : undefined,
                transition: "transform 150ms",
              }}
            />
          </Group>
        </UnstyledButton>
        {cost.data !== undefined && (
          <Text className="tabular-nums" fz={12} c={DIM}>
            {t("chat.trace.cost", {
              tokens: tokens(cost.data),
              czk: czk(cost.data.cost_czk),
            })}
          </Text>
        )}
      </Group>

      {opened && (
        <Box pl={10} style={{ borderLeft: "1px solid var(--color-border-subtle)" }}>
          {trace.isLoading && <Loader size={12} color={DIM} />}
          {trace.isError && (
            <Text fz={12} c={DIM}>
              {t("chat.trace.unavailable")}
            </Text>
          )}
          {trace.data !== undefined && (
            <Stack gap={4}>
              {trace.data.agents.map((agent, index) => (
                <TraceRow key={`${String(index)}-${agent.agent}-${agent.source ?? ""}`} agent={agent} listingsFound={listingsFrom(message, agent.source)} />
              ))}
            </Stack>
          )}
          {cost.data !== undefined && (
            <Stack gap={2} mt={8}>
              {cost.data.agents.map((row) => (
                <Text key={`${row.agent}|${row.model}`} className="tabular-nums" fz={11} c={DIM}>
                  {`${t(`chat.agent.${row.agent}`, { defaultValue: row.agent })} · ${row.model} · `}
                  {t("chat.trace.cost", {
                    tokens: tokens(row),
                    czk: czk(row.cost_czk),
                  })}
                </Text>
              ))}
            </Stack>
          )}
        </Box>
      )}
    </Stack>
  );
}

// One agent and what it found; a Search Worker is its source, indented under the Shopper.
function TraceRow({ agent, listingsFound }: { agent: AgentTrace; listingsFound: number }): ReactElement {
  const { t } = useTranslation();

  if (agent.agent === "search_worker") {
    return (
      <Text className="tabular-nums" fz={12} c={DIM} pl={12}>
        {`${agent.source ?? "?"}: `}
        {agent.status === "failed"
          ? t("chat.trace.sourceFailed")
          : t("chat.trace.sourceFound", { count: listingsFound })}
        {agent.status === "stopped" ? ` (${t("chat.trace.stopped")})` : ""}
      </Text>
    );
  }

  return (
    <Text fz={12} c={DIM}>
      <Text span fz={12} fw={600} c="text.6">
        {t(`chat.agent.${agent.agent}`, { defaultValue: agent.agent })}
      </Text>
      {agent.summary === null || agent.summary === "" ? "" : ` · ${agent.summary}`}
      {agent.status === "stopped" ? ` (${t("chat.trace.stopped")})` : ""}
    </Text>
  );
}

// How many of the answer's listings came from one source.
function listingsFrom(message: ChatMessage, source: string | null): number {
  return message.listings?.filter((listing) => listing.source === source).length ?? 0;
}
