// The thread itself: alternating turns, and one muted line while a turn is still being worked
// out. An answer is prose; only the Shopper's listings are cards.
import { Fragment, type ReactElement, type ReactNode } from "react";
import { Box, Divider, Group, Loader, Stack, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import Bikecheck from "@/assets/icons/bikecheck/bikecheck.svg?react";
import type { Bike } from "@/features/bikes/bikes.types";
import { bikeTitle } from "@/features/bikes/bikeTitle";
import { sourceStepKey, stepKey } from "../toolStepLabels";
import type { ChatMessage, ShopperAnswer } from "../chat.types";
import type { PendingTurn, RunProgress } from "../useChatTurn";
import { AnswerTrace } from "./AnswerTrace";
import { ListingCards } from "./ListingCards";
import { ShopperPauseActions } from "./ShopperPauseActions";

const MARK_SIZE = 24;

interface ChatThreadProps {
  messages: ChatMessage[];
  // The garage, so the bike a turn was asked about can be read back as a name.
  bikes: Bike[];
  // The owner's question before the thread holds it, drawn after the saved ones.
  pending: PendingTurn | null;
  // What the run being watched is doing, drawn on its running answer.
  progress: RunProgress | null;
  // The owner's answer to a paused run's "search bazaars?".
  onResume: (threadId: string, answer: ShopperAnswer) => void;
  // A run is being watched, so a pause cannot be answered yet.
  running: boolean;
}

export function ChatThread({ messages, bikes, pending, progress, onResume, running }: ChatThreadProps): ReactElement {
  const { t } = useTranslation();
  const last = messages.length === 0 ? null : messages[messages.length - 1];
  // What the thread was about when the last saved message was written, which is what the turn
  // on the wire is compared against.
  const subject = last === null ? null : last.bike_id;
  // Once the thread holds the run's running answer, the local question would be a second copy.
  const showPending = pending !== null && !(last?.role === "assistant" && last.status === "running");

  return (
    <Stack gap={20}>
      {messages.map((message, index) => {
        // The message before it is the one it changed the subject from.
        const changed = index > 0 && message.bike_id !== messages[index - 1].bike_id;

        return (
          <Fragment key={message.id}>
            {changed && <SubjectDivider label={bikeLabel(bikes, message.bike_id, t)} />}
            {message.role === "user" ? (
              <Question text={message.content} />
            ) : message.status === "running" ? (
              // A resumed answer already says something; the progress goes under it.
              <>
                {message.content !== "" && <Answer message={message} />}
                <ProgressLine progress={progress} />
              </>
            ) : message.status === "failed" ? (
              <FailedAnswer />
            ) : (
              <Answer message={message} onResume={onResume} running={running} />
            )}
          </Fragment>
        );
      })}
      {showPending && (
        <>
          {messages.length > 0 && pending.bikeId !== subject && (
            <SubjectDivider label={bikeLabel(bikes, pending.bikeId, t)} />
          )}
          <Question text={pending.question} />
          <ProgressLine progress={progress} />
        </>
      )}
    </Stack>
  );
}

// The bike a turn was asked about, by the name the garage gives it. An id no bike of the
// user's answers to - an archived one among them - reads as all bikes, as the picker does.
function bikeLabel(bikes: Bike[], bikeId: number | null, t: TFunction): string {
  const bike = bikeId === null ? undefined : bikes.find((candidate) => candidate.id === bikeId);

  return bike === undefined ? t("service.allBikes") : bikeTitle(bike);
}

// Where the thread changed subject. It names what follows it, never what came before: the
// turns under it are the ones asked about this bike.
function SubjectDivider({ label }: { label: string }): ReactElement {
  return (
    <Divider
      color="var(--mantine-color-inputs-5)"
      labelPosition="center"
      label={
        <Text fz={12} c="var(--color-text-dim)">
          {label}
        </Text>
      }
    />
  );
}

// The user's turn sits right on a raised grey; the app's mark tells the other speaker apart.
function Question({ text }: { text: string }): ReactElement {
  return (
    <Box className="self-end max-w-[85%] rounded-2xl rounded-br-sm bg-surface-raised px-4 py-2">
      <Text size="sm" c="text.6" style={{ whiteSpace: "pre-wrap" }}>
        {text}
      </Text>
    </Box>
  );
}

interface AnswerProps {
  message: ChatMessage;
  // Left out on an answer still running: it has no actions and no trace yet.
  onResume?: (threadId: string, answer: ShopperAnswer) => void;
  running?: boolean;
}

// Bare text, so a long answer reads as one continuous sentence rather than a document; under it
// the listings, the pause's actions and "How I got there".
function Answer({ message, onResume, running = false }: AnswerProps): ReactElement {
  return (
    <AssistantTurn>
      <Text size="sm" c="text.6" className="leading-relaxed" style={{ whiteSpace: "pre-wrap" }}>
        {message.content}
      </Text>
      {message.listings !== undefined && <ListingCards listings={message.listings} />}
      {onResume !== undefined && message.pause !== undefined && (
        <ShopperPauseActions pause={message.pause} onResume={onResume} disabled={running} />
      )}
      {onResume !== undefined && <AnswerTrace message={message} />}
    </AssistantTurn>
  );
}

// The app's mark leads every turn of its own, the progress line included.
function AssistantTurn({ children }: { children: ReactNode }): ReactElement {
  return (
    <Group gap={12} wrap="nowrap" align="flex-start">
      <Box
        w={MARK_SIZE}
        h={MARK_SIZE}
        bg="primary.6"
        c="textDark.6"
        style={{ flexShrink: 0, borderRadius: 6, display: "flex", alignItems: "center", justifyContent: "center" }}
      >
        <Bikecheck width={16} height={10} />
      </Box>
      <Box pt={2} style={{ minWidth: 0 }}>
        {children}
      </Box>
    </Group>
  );
}

// One line: which agent is working, or that the run is being reattached to. During the Shopper,
// one more line per source it is searching.
function ProgressLine({ progress }: { progress: RunProgress | null }): ReactElement {
  const { t } = useTranslation();
  const sources = Object.entries(progress?.sources ?? {});

  return (
    <AssistantTurn>
      <Group gap={8} wrap="nowrap">
        <Loader size={12} color="var(--color-text-dim)" />
        <Text size="xs" c="var(--color-text-dim)" className="tabular-nums">
          {progress?.reconnecting === true
            ? t("chat.reconnecting")
            : t(stepKey(progress?.agent ?? null, progress?.tool ?? null, progress?.part ?? null), {
                part: progress?.part,
              })}
        </Text>
      </Group>
      {sources.length > 0 && (
        <Stack gap={2} mt={6} pl={20}>
          {sources.map(([source, tool]) => (
            <Text key={source} size="xs" c="var(--color-text-dim)">
              {`${source}: ${t(sourceStepKey(tool))}`}
            </Text>
          ))}
        </Stack>
      )}
    </AssistantTurn>
  );
}

// A run that failed - or died with the server - while the question stayed in the thread.
function FailedAnswer(): ReactElement {
  const { t } = useTranslation();

  return (
    <AssistantTurn>
      <Text size="xs" c="var(--color-text-dim)">
        {t("chat.answerFailed")}
      </Text>
    </AssistantTurn>
  );
}
