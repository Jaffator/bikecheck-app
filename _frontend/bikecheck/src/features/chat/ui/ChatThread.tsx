// The thread itself: alternating turns, each answer led by its run timeline - live while the turn
// is worked out, saved once it is. Under an answer its cards, and the Shopper's listings.
import { Fragment, useMemo, type ReactElement, type ReactNode } from "react";
import { Box, Divider, Group, Stack, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import Bikecheck from "@/assets/icons/bikecheck/bikecheck.svg?react";
import type { Bike } from "@/features/bikes/bikes.types";
import { bikeTitle } from "@/features/bikes/bikeTitle";
import { latestChoicesId } from "../answerCards";
import { chatBikeNames } from "../bikeNames";
import type { ChatMessage, ShopperAnswer } from "../chat.types";
import { freshRun, type LiveRun, type PendingTurn } from "../useChatTurn";
import { AnswerCards } from "./AnswerCards";
import { ListingCards } from "./ListingCards";
import { RunTimeline, SavedRunTimeline } from "./RunTimeline";
import { ShopperPauseActions } from "./ShopperPauseActions";

const MARK_SIZE = 28;

interface ChatThreadProps {
  messages: ChatMessage[];
  // The garage, so the bike a turn was asked about can be read back as a name.
  bikes: Bike[];
  // The owner's question before the thread holds it, drawn after the saved ones.
  pending: PendingTurn | null;
  // The run being watched, drawn as the running answer's timeline.
  live: LiveRun | null;
  // The owner's answer to a paused run's "search bazaars?".
  onResume: (threadId: string, answer: ShopperAnswer) => void;
  // A run is being watched, so a pause cannot be answered yet.
  running: boolean;
  // A choice clicked under the latest answer, sent as the next question.
  onChoose: (option: string) => void;
}

export function ChatThread({
  messages,
  bikes,
  pending,
  live,
  onResume,
  running,
  onChoose,
}: ChatThreadProps): ReactElement {
  const { t } = useTranslation();
  const names = useMemo(() => chatBikeNames(bikes, bikeTitle), [bikes]);
  const last = messages.length === 0 ? null : messages[messages.length - 1];
  // What the thread was about when the last saved message was written, which is what the turn
  // on the wire is compared against.
  const subject = last === null ? null : last.bike_id;
  // Once the thread holds the run's running answer, the local question would be a second copy.
  const showPending = pending !== null && !(last?.role === "assistant" && last.status === "running");
  // Choices go as soon as any next question is out.
  const choicesId = latestChoicesId(messages, pending !== null || running);

  return (
    <Stack gap={20}>
      {messages.map((message, index) => {
        // The message before it is the one it changed the subject from.
        const changed = index > 0 && message.bike_id !== messages[index - 1].bike_id;

        return (
          <Fragment key={message.id}>
            {changed && <SubjectDivider label={bikeLabel(names, message.bike_id, t)} />}
            {message.role === "user" ? (
              <Question text={message.content} />
            ) : message.status === "running" ? (
              // A resumed answer already says something; it stays under the growing timeline.
              <Answer
                message={message}
                bikes={bikes}
                bikeNames={names}
                live={live ?? freshRun(Date.parse(message.created_at))}
              />
            ) : message.status === "failed" ? (
              <FailedAnswer />
            ) : (
              <Answer
                message={message}
                bikes={bikes}
                bikeNames={names}
                onResume={onResume}
                running={running}
                onChoose={message.id === choicesId ? onChoose : undefined}
              />
            )}
          </Fragment>
        );
      })}
      {showPending && (
        <>
          {messages.length > 0 && pending.bikeId !== subject && (
            <SubjectDivider label={bikeLabel(names, pending.bikeId, t)} />
          )}
          <Question text={pending.question} />
          {live !== null && (
            <AssistantTurn>
              <RunTimeline timeline={live.timeline} live={live} bikes={bikes} />
            </AssistantTurn>
          )}
        </>
      )}
    </Stack>
  );
}

// The bike a turn was asked about, by the name the bike menu gives it. An id no bike of the
// user's answers to - an archived one among them - reads as all bikes, as the menu does.
function bikeLabel(names: Map<number, string>, bikeId: number | null, t: TFunction): string {
  return (bikeId === null ? undefined : names.get(bikeId)) ?? t("service.allBikes");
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
    <Box className="self-end max-w-[85%] rounded-2xl rounded-br-sm bg-chat-bubble px-4 py-2">
      <Text size="sm" c="text.6" style={{ whiteSpace: "pre-wrap" }}>
        {text}
      </Text>
    </Box>
  );
}

interface AnswerProps {
  message: ChatMessage;
  bikes: Bike[];
  bikeNames: Map<number, string>;
  // Set on an answer still running (before the attach: counting from its start); no actions yet.
  live?: LiveRun;
  onResume?: (threadId: string, answer: ShopperAnswer) => void;
  running?: boolean;
  // Set only on the answer whose choices are still shown.
  onChoose?: (option: string) => void;
}

// The timeline, then bare text, so a long answer reads as one continuous sentence rather than a
// document; under it the cards, the listings and the pause's actions.
function Answer({ message, bikes, bikeNames, live, onResume, running = false, onChoose }: AnswerProps): ReactElement {
  return (
    <AssistantTurn>
      <Stack gap={12}>
        {live === undefined ? <SavedRunTimeline message={message} bikes={bikes} /> : <RunTimeline timeline={live.timeline} live={live} bikes={bikes} />}
        {message.content !== "" && (
          <Text fz={15} c="text.6" className="leading-relaxed" style={{ whiteSpace: "pre-wrap" }}>
            {message.content}
          </Text>
        )}
      </Stack>
      {message.cards !== undefined && <AnswerCards cards={message.cards} bikeNames={bikeNames} onChoose={onChoose} />}
      {message.listings !== undefined && <ListingCards listings={message.listings} />}
      {onResume !== undefined && message.pause !== undefined && (
        <ShopperPauseActions pause={message.pause} onResume={onResume} disabled={running} />
      )}
    </AssistantTurn>
  );
}

// The app's mark leads every turn of its own on the desktop; the phone gives the width to the text.
function AssistantTurn({ children }: { children: ReactNode }): ReactElement {
  return (
    <Group gap={12} wrap="nowrap" align="flex-start">
      {/* visibleFrom on a wrapper: an inline display on the mark itself would override it. */}
      <Box visibleFrom="md" style={{ flexShrink: 0 }}>
        <Box
          w={MARK_SIZE}
          h={MARK_SIZE}
          bg="primary.6"
          c="textDark.6"
          style={{ borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "center" }}
        >
          <Bikecheck width={18} height={11} />
        </Box>
      </Box>
      <Box pt={2} style={{ minWidth: 0, flexGrow: 1 }}>
        {children}
      </Box>
    </Group>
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
