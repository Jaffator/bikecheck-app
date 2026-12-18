// The run timeline above an answer: which agent took the question and what each did. Expanded and
// growing while the run is live, collapsed to one line once saved. Admins get the detail view.
import { Fragment, useEffect, useState, type ReactElement, type ReactNode } from "react";
import { Box, Group, Loader, SegmentedControl, Stack, Text, UnstyledButton } from "@mantine/core";
import { useLocalStorage } from "@mantine/hooks";
import dayjs from "dayjs";
import { Check, ChevronRight, Pause, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type { Bike } from "@/features/bikes/bikes.types";
import { bikeTitle } from "@/features/bikes/bikeTitle";
import { useCurrentUser } from "@/features/users/users.queries";
import { formatNumber } from "@/utils/number";
import { useAnswerTrace } from "../chat.queries";
import type { ChatListing, ChatMessage } from "../chat.types";
import {
  timelineChildren,
  timelineDurationMs,
  timelineFromTrace,
  timelineRoots,
  type Timeline,
  type TimelineAgent,
  type TimelineTool,
} from "../runTimeline";
import type { LiveRun } from "../useChatTurn";

const DIM = "var(--color-muted)";
const SOFT = "var(--color-text-dim)";
const ACCENT = "var(--mantine-color-primary-6)";

// Every tool with its own sentences and name; any other reads as generic work, never a raw name.
const KNOWN_TOOLS = new Set([
  "get_garage",
  "list_parts",
  "list_services",
  "get_setup",
  "list_reports",
  "list_tracked_actions",
  "web_search",
  "search_manuals",
  "search",
  "extract",
]);

// What a tool's row count counts, for the admin's result.
const RESULT_KIND: Record<string, string> = {
  get_garage: "bikes",
  web_search: "results",
  search_manuals: "results",
  search: "results",
  extract: "pages",
};

// Date arguments in pairs: one range per pair, "mounted"/"removed" say which.
const DATE_PAIRS: [string, string, string | null][] = [
  ["from", "to", null],
  ["mounted_from", "mounted_to", "mounted"],
  ["removed_from", "removed_to", "removed"],
];

const VIEW_KEY = "bikecheck.chat.timelineView";
type TimelineView = "detail" | "user";

interface RunTimelineProps {
  timeline: Timeline;
  // Set while the run is live: the clock and the reconnecting state.
  live: Pick<LiveRun, "startedAt" | "reconnecting"> | null;
  // The garage, so `bike_id` reads as the bike's name.
  bikes: Bike[];
  // The answer's listings, counted per Search Worker source.
  listings?: ChatListing[];
}

export function RunTimeline({ timeline, live, bikes, listings }: RunTimelineProps): ReactElement {
  const { t, i18n } = useTranslation();
  const [opened, setOpened] = useState(live !== null);
  const { data: user } = useCurrentUser();
  // One switch for the whole chat, kept across visits.
  const [view, setView] = useLocalStorage<TimelineView>({ key: VIEW_KEY, defaultValue: "detail" });
  const detail = user?.is_admin === true && view === "detail";
  const seconds = useTicker(live?.startedAt ?? null);

  const roots = timelineRoots(timeline);
  // The router's run: its model and time are the admin's detail on the first row.
  const router = timeline.agents.find((agent) => agent.agent === "orchestrator");
  const lang = i18n.language;
  const shownAgents = timeline.agents.filter((agent) => agent.agent !== "orchestrator");
  const steps = shownAgents.reduce((sum, agent) => sum + agent.tools.length, 0);
  const totalSeconds = Math.round(timelineDurationMs(timeline) / 1000);

  // ---------- The one-line heading ----------
  let heading: string;
  if (live?.reconnecting === true) {
    heading = t("chat.reconnecting");
  } else if (live !== null) {
    heading = `${t("chat.timeline.working")} · ${t("chat.timeline.seconds", { value: seconds })}`;
  } else {
    const names = roots.filter((agent) => agent.agent !== "search_worker").map((agent) => `${t("chat.timeline.agentWord")} ${agentLabel(agent.agent, t)}`);
    const parts = [names.length === 0 ? t("chat.timeline.working") : names.join(", ")];
    if (detail) parts.push(t("chat.timeline.steps", { count: steps }));
    parts.push(t("chat.timeline.seconds", { value: totalSeconds }));
    if (roots.some((agent) => agent.status === "stopped")) parts.push(t("chat.timeline.stopped"));
    if (timeline.pause !== null && timeline.pause.answer === null && timeline.pause.kind === "search_bazaars") {
      parts.push(t("chat.timeline.waiting"));
    }
    heading = parts.join(" · ");
  }

  // ---------- "Píšu odpověď…": an answering agent with no tool running ----------
  const running = shownAgents.filter((agent) => agent.status === "running");
  const writing =
    live !== null &&
    live.reconnecting === false &&
    running.length > 0 &&
    !running.some((agent) => agent.agent === "search_worker") &&
    !running.some((agent) => agent.tools.some((tool) => tool.status === "running"));

  // The pause sits before the Shopper it gates, or last while it waits.
  const shopperAt = roots.findIndex((agent) => agent.agent === "shopper");
  const pauseAt = shopperAt === -1 ? roots.length : shopperAt;
  const pause = timeline.pause === null ? null : <PauseRow key="pause" pause={timeline.pause} />;

  return (
    <Stack gap={0}>
      <Group gap={12} justify="space-between" wrap="wrap">
        <UnstyledButton onClick={() => setOpened((now) => !now)} aria-expanded={opened}>
          <Group gap={6} wrap="nowrap">
            {live !== null && <Loader size={12} color={ACCENT} />}
            <Text className="tabular-nums" fz={13} lh="20px" c={SOFT}>
              {heading}
            </Text>
            <ChevronRight
              size={14}
              color={SOFT}
              style={{ transform: opened ? "rotate(90deg)" : undefined, transition: "transform 150ms" }}
            />
          </Group>
        </UnstyledButton>
        {opened && user?.is_admin === true && (
          <SegmentedControl
            size="xs"
            aria-label={t("chat.timeline.viewLabel")}
            value={view}
            onChange={(next) => setView(next === "user" ? "user" : "detail")}
            data={[
              { value: "detail", label: t("chat.timeline.viewDetail") },
              { value: "user", label: t("chat.timeline.viewUser") },
            ]}
            classNames={{ label: "data-[active]:!text-[var(--mantine-color-text-6)]" }}
          />
        )}
      </Group>

      {opened && (
        <Stack gap={10} mt={10}>
          {(timeline.intent !== null || (detail && router !== undefined)) && (
            <Row
              icon={<Check size={14} color={DIM} strokeWidth={2.4} />}
              main={
                <Text span fz={13} c={SOFT}>
                  {timeline.intent === null
                    ? `${t("chat.timeline.agentWord")} ${agentLabel("orchestrator", t)}`
                    : t("chat.timeline.understood", { text: timeline.intent })}
                </Text>
              }
              meta={
                detail && router !== undefined
                  ? [
                      `orchestrator → ${roots[0]?.agent ?? "?"}`,
                      router.model,
                      router.durationMs === null ? undefined : t("chat.timeline.seconds", { value: decimalSeconds(router.durationMs, lang) }),
                    ]
                  : undefined
              }
            />
          )}
          {roots.map((agent, index) => (
            <Fragment key={agent.id}>
              {index === pauseAt && pause}
              <AgentBlock agent={agent} timeline={timeline} detail={detail} bikes={bikes} listings={listings} />
            </Fragment>
          ))}
          {pauseAt === roots.length && pause}
          {writing && (
            <Row icon={<Loader size={12} color={ACCENT} />} main={<Text span fz={13} c={ACCENT}>{t("chat.timeline.writing")}</Text>} />
          )}
          {detail && timeline.total !== null && (
            <Text
              className="tabular-nums"
              fz={12}
              c={DIM}
              pt={6}
              style={{ borderTop: "1px solid var(--color-border-subtle)" }}
            >
              {t("chat.timeline.total", {
                tokens: formatNumber(timeline.total.input_tokens + timeline.total.output_tokens, lang),
                czk:
                  timeline.total.cost_czk === null
                    ? "?"
                    : formatNumber(timeline.total.cost_czk, lang, { maximumFractionDigits: 2 }),
              })}
            </Text>
          )}
        </Stack>
      )}
    </Stack>
  );
}

// ---------- A saved answer's timeline, read from the trace ----------
// Nothing at all for an answer from before agents were traced.
export function SavedRunTimeline({ message, bikes }: { message: ChatMessage; bikes: Bike[] }): ReactElement | null {
  const trace = useAnswerTrace(message.id, message.status);
  if (trace.data === undefined) return null;

  return <RunTimeline timeline={timelineFromTrace(trace.data)} live={null} bikes={bikes} listings={message.listings} />;
}

// ---------- An agent heading, its tool calls and the agents it ran ----------
interface AgentBlockProps {
  agent: TimelineAgent;
  timeline: Timeline;
  detail: boolean;
  bikes: Bike[];
  listings?: ChatListing[];
}

function AgentBlock({ agent, timeline, detail, bikes, listings }: AgentBlockProps): ReactElement {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  // The regular user sees only that the agent runs: no tool calls, no Search Workers under the Shopper.
  const children = detail ? timelineChildren(timeline, agent) : [];
  const worker = agent.agent === "search_worker";
  const tools = detail ? agent.tools : [];
  const seconds = agent.durationMs === null ? null : t("chat.timeline.seconds", { value: decimalSeconds(agent.durationMs, lang) });

  // The right-hand result: a source's listings or its failure, else the agent's time.
  const side: string[] = [];
  if (worker && agent.status === "failed") side.push(t("chat.timeline.sourceFailed"));
  else if (worker && agent.status === "completed" && listings !== undefined) {
    side.push(t("chat.timeline.listings", { count: listings.filter((listing) => listing.source === agent.source).length }));
  }
  if (detail && agent.tools.length > 0) side.push(t("chat.timeline.steps", { count: agent.tools.length }));
  if ((!worker || detail) && seconds !== null && agent.status !== "running") side.push(seconds);

  return (
    <Stack gap={0}>
      <Row
        icon={statusIcon(agent.status)}
        main={
          <Text span fz={13}>
            <Text span inherit c={DIM}>
              {t("chat.timeline.agentWord")}
            </Text>{" "}
            <Text span inherit fw={600} c={agent.status === "running" ? ACCENT : "text.6"}>
              {agentLabel(agent.agent, t)}
            </Text>
            {agent.source !== null && (
              <Text span inherit c={DIM}>
                {` · ${agent.source}`}
              </Text>
            )}
          </Text>
        }
        side={side.length === 0 ? undefined : side.join(" · ")}
        note={agent.status === "stopped" ? t("chat.timeline.stoppedNote") : undefined}
        meta={detail ? [agent.agent, agent.model, agent.reason ?? undefined] : undefined}
      />
      {(tools.length > 0 || children.length > 0) && (
        <Stack gap={8} mt={8} ml={6} pl={15} style={{ borderLeft: "1px solid var(--color-border-subtle)" }}>
          {tools.map((tool) => (
            <ToolRow key={tool.id} tool={tool} detail={detail} bikes={bikes} />
          ))}
          {children.map((child) => (
            <AgentBlock key={child.id} agent={child} timeline={timeline} detail={detail} bikes={bikes} listings={listings} />
          ))}
        </Stack>
      )}
    </Stack>
  );
}

// ---------- One tool call ----------
// User: one sentence that changes tense. Admin: name, result, plain detail, raw call and ms.
function ToolRow({ tool, detail, bikes }: { tool: TimelineTool; detail: boolean; bikes: Bike[] }): ReactElement {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const key = KNOWN_TOOLS.has(tool.tool) ? tool.tool : "unknown";
  const sentence = t(`chat.timeline.tool.${key}.${tool.status}`);

  if (!detail) {
    return (
      <Row
        icon={statusIcon(tool.status)}
        main={<Text span fz={13} c={tool.status === "running" ? ACCENT : SOFT}>{sentence}</Text>}
      />
    );
  }

  const result =
    tool.status === "completed"
      ? `${t(`chat.timeline.result.${RESULT_KIND[tool.tool] ?? "items"}`, { count: tool.rowCount })}${tool.truncated ? "+" : ""}`
      : tool.status === "failed"
        ? t("chat.timeline.failed")
        : undefined;
  const raw = `${tool.tool} ${JSON.stringify(tool.rawArgs ?? tool.args)}`;

  return (
    <Row
      icon={statusIcon(tool.status)}
      main={
        <Text span fz={13} fw={500} c={tool.status === "running" ? ACCENT : "text.6"}>
          {t(`chat.timeline.tool.${key}.name`)}
        </Text>
      }
      side={result}
      note={plainArgs(tool.args, bikes, t) ?? sentence}
      meta={[
        raw,
        tool.durationMs === null ? undefined : `${formatNumber(tool.durationMs, lang)} ms`,
        tool.error ?? undefined,
      ]}
    />
  );
}

// ---------- The "search bazaars?" pause and the owner's answer ----------
function PauseRow({ pause }: { pause: NonNullable<Timeline["pause"]> }): ReactElement {
  const { t } = useTranslation();
  const waiting = pause.answer === null && pause.kind === "search_bazaars";
  const text =
    pause.kind === "pro_offer"
      ? t("chat.timeline.pauseProOffer")
      : waiting
        ? t("chat.timeline.pauseAsking")
        : t("chat.timeline.pauseAsked");
  const side =
    pause.answer === null
      ? waiting
        ? t("chat.timeline.waiting")
        : undefined
      : pause.answer === "search"
        ? t("chat.timeline.pauseYes")
        : t("chat.timeline.pauseNo");

  return (
    <Row
      icon={waiting ? <Pause size={14} color={ACCENT} strokeWidth={2.4} /> : <Check size={14} color={DIM} strokeWidth={2.4} />}
      main={<Text span fz={13} c={waiting ? ACCENT : SOFT}>{text}</Text>}
      side={side}
    />
  );
}

// ---------- One row: status icon, text, result on the right, then the smaller lines ----------
interface RowProps {
  icon: ReactNode;
  main: ReactNode;
  side?: string;
  // A second line: the stop note, or the admin's plain detail.
  note?: string;
  // Admin's raw line; empty parts drop out.
  meta?: (string | undefined)[];
}

function Row({ icon, main, side, note, meta }: RowProps): ReactElement {
  const metaLine = meta?.filter((part) => part !== undefined && part !== "").join(" · ");

  return (
    <Group gap={8} wrap="nowrap" align="flex-start">
      <Box w={14} h={18} style={{ flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
        {icon}
      </Box>
      <Stack gap={1} style={{ flexGrow: 1, minWidth: 0 }}>
        <Group gap={10} justify="space-between" wrap="nowrap" lh="18px">
          <Box style={{ minWidth: 0 }}>{main}</Box>
          {side !== undefined && (
            <Text className="tabular-nums" fz={13} c={DIM} style={{ whiteSpace: "nowrap", flexShrink: 0 }}>
              {side}
            </Text>
          )}
        </Group>
        {note !== undefined && (
          <Text className="tabular-nums" fz={12} lh="17px" c={DIM} style={{ overflowWrap: "anywhere" }}>
            {note}
          </Text>
        )}
        {metaLine !== undefined && metaLine !== "" && (
          <Text className="tabular-nums" fz={11} lh="16px" c={DIM} style={{ overflowWrap: "anywhere" }}>
            {metaLine}
          </Text>
        )}
      </Stack>
    </Group>
  );
}

// ---------- ⟳ running in the accent, ✓ done, ✗ failed or stopped: grey, never red ----------
function statusIcon(status: TimelineAgent["status"]): ReactElement {
  if (status === "running") return <Loader size={12} color={ACCENT} />;
  if (status === "completed") return <Check size={14} color={DIM} strokeWidth={2.4} />;

  return <X size={14} color={DIM} strokeWidth={2.4} />;
}

// ---------- An agent's name; one this build does not know is a generic helper ----------
function agentLabel(agent: string, t: TFunction): string {
  return t(`chat.timeline.agent.${agent}`, { defaultValue: t("chat.timeline.agent.unknown") });
}

// ---------- "11,6 s" under a minute, whole seconds above ----------
function decimalSeconds(ms: number, lang: string): string {
  return formatNumber(ms / 1000, lang, { maximumFractionDigits: ms < 60_000 ? 1 : 0 });
}

// ---------- The arguments in plain language: bike name, dates, the quoted query ----------
function plainArgs(args: TimelineTool["args"], bikes: Bike[], t: TFunction): string | null {
  const parts: string[] = [];
  const date = (value: string | number | boolean | undefined): string | null =>
    typeof value === "string" ? dayjs(value).format(t("chat.timeline.dateFormat")) : null;

  if (typeof args.bike_id === "number") {
    const bike = bikes.find((candidate) => candidate.id === args.bike_id);
    parts.push(bike === undefined ? t("chat.timeline.unknownBike") : bikeTitle(bike));
  }
  for (const [fromKey, toKey, label] of DATE_PAIRS) {
    const from = date(args[fromKey]);
    const to = date(args[toKey]);
    if (from === null && to === null) continue;
    const range =
      from !== null && to !== null
        ? `${from} – ${to}`
        : from !== null
          ? t("chat.timeline.since", { date: from })
          : t("chat.timeline.until", { date: to });
    parts.push(label === null ? range : `${t(`chat.timeline.${label}`)} ${range}`);
  }
  if (typeof args.query === "string") parts.push(t("chat.timeline.quoted", { text: args.query }));
  if (typeof args.brand === "string") parts.push(args.brand);
  if (typeof args.year === "number" || typeof args.year === "string") parts.push(String(args.year));

  return parts.length === 0 ? null : parts.join(", ");
}

// ---------- Whole seconds since a start, ticking once a second; null stops it ----------
function useTicker(startedAt: number | null): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (startedAt === null) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [startedAt]);

  return startedAt === null ? 0 : Math.max(0, Math.floor((now - startedAt) / 1000));
}
