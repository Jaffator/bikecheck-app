// Where the question is typed. Pinned to the bottom edge (docs/ui/pinned-action-bar.md); chat
// is a sub-page, so no tab bar stands under it.
import type { CSSProperties, ReactElement, ReactNode } from "react";
import { ActionIcon, Anchor, Box, Group, Stack, Text, Textarea, type BoxProps } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { ArrowUp } from "lucide-react";
import { useKeyboardOffset } from "@/hooks/useKeyboardOffset";
import { PINNED_BAR_LEFT, PINNED_BAR_WIDTH } from "@/layout/contentWidth";
import { QUESTION_MAX_LENGTH } from "../chat.api";
import type { ChatFailure } from "../useChatTurn";

// Clears the safe area alone, the gap the pinned action bar keeps.
const BOTTOM_CLEARANCE = "calc(0.75rem + var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 10px)))";

const SEND_BUTTON_SIZE = 36;
const SEND_BUTTON_SIZE_PHONE = 40;

// From this share of Free's questions used, the counter takes the accent (90 of 100).
const QUOTA_WARN_SHARE = 0.9;

// The field draws on the card rather than on a box of its own.
const FIELD_STYLES = {
  input: {
    color: "var(--mantine-color-text-6)",
    "--input-placeholder-color": "var(--mantine-color-text-9)",
    minHeight: 0,
    // A locked field stays on the card rather than taking Mantine's light disabled fill.
    backgroundColor: "transparent",
  } as CSSProperties,
};

interface ChatComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  // A turn is already on the wire; a second one is not started while it is.
  running: boolean;
  failed: ChatFailure | null;
  // What the page hangs at the left of the bar - the plus and its menu.
  actions: ReactNode;
  // The bike menu at the bottom-left, so the subject is read where the question is typed.
  bike?: ReactNode;
  // Free's questions this month; null for Pro, which has no limit.
  quota: { used: number; limit: number } | null;
  // The owner's run is in another conversation: the field is locked and links to it.
  // Title null until the router names it.
  locked?: { title: string | null; onOpen: () => void };
}

export function ChatComposer(props: ChatComposerProps): ReactElement {
  const keyboardOffset = useKeyboardOffset();

  return (
    <Box
      left={PINNED_BAR_LEFT}
      style={{
        position: "fixed",
        right: 0,
        bottom: 0,
        // Rides above the software keyboard, which the webview does not resize for.
        transform: `translateY(-${keyboardOffset}px)`,
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        paddingBottom: BOTTOM_CLEARANCE,
        zIndex: 100,
        // Only the bar itself takes taps; the rest of this strip is thread underneath.
        pointerEvents: "none",
      }}
    >
      {/* Fades the thread out under the bar instead of cutting it off. */}
      <Box
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 0,
          height: "12rem",
          background: "linear-gradient(to top, rgba(0, 0, 0, 0.90), transparent)",
          pointerEvents: "none",
          zIndex: -1,
        }}
      />
      <ComposerBar {...props} width={PINNED_BAR_WIDTH} desktop={false} />
    </Box>
  );
}

// Desktop: the bar stands at the foot of the chat column, which scrolls the thread above it.
export function ChatComposerInline(props: ChatComposerProps): ReactElement {
  return <ComposerBar {...props} width="100%" desktop />;
}

function ComposerBar({
  value,
  onChange,
  onSend,
  running,
  failed,
  actions,
  bike,
  quota,
  locked,
  width,
  desktop,
}: ChatComposerProps & { width: BoxProps["w"]; desktop: boolean }): ReactElement {
  const { t, i18n } = useTranslation();
  const empty = value.trim().length === 0;
  const disabled = empty || running || locked !== undefined;

  return (
    <Stack
      gap={4}
      w={width}
      pl={desktop ? 14 : 12}
      pr={desktop ? 10 : 8}
      py={desktop ? 10 : 8}
      // A turn on the wire lights the card - the glow orbits it, see global.css.
      className={`rounded-2xl border border-border-strong bg-chat-surface chat-composer-pill ${running ? "chat-composer-waiting" : ""}`}
      style={{ pointerEvents: "auto", boxShadow: "var(--elev-panel)" }}
    >
      {/* The waiting glow, drawn on the card's outline - see global.css. Two nodes: the arc is
          masked, so the glow it casts has to be filtered a level above it. */}
      <Box className="chat-composer-glow" aria-hidden>
        <Box className="chat-composer-orbit" />
      </Box>
      {/* The failure belongs beside the button that failed, not in thread the bar covers. */}
      {failed !== null && (
        <Text fz={13} c="red.5">
          {failed.reason === "budget"
            ? t("chat.budget", { time: retryTime(failed.retryAt, i18n.language) })
            : t(failed.reason === "timeout" ? "chat.timeout" : "chat.failed")}
        </Text>
      )}
      {locked !== undefined && (
        <Text fz={13} c="var(--color-text-dim)">
          {t("chat.conversation.lockedPrefix")}
          <Anchor component="button" type="button" fz={13} c="primary.6" onClick={locked.onOpen}>
            {t("chat.conversation.lockedTitle", { title: locked.title ?? t("chat.conversation.new") })}
          </Anchor>
        </Text>
      )}
      <Textarea
        variant="unstyled"
        aria-label={t("chat.question")}
        placeholder={t("chat.placeholder")}
        value={value}
        autosize
        minRows={1}
        maxRows={4}
        maxLength={QUESTION_MAX_LENGTH}
        disabled={locked !== undefined}
        // 16 px on the phone: anything smaller makes the webview zoom in on focus.
        styles={{ input: { ...FIELD_STYLES.input, fontSize: desktop ? 15 : 16, paddingTop: 6, paddingBottom: 6 } }}
        onChange={(event) => onChange(event.currentTarget.value)}
        // Desktop: Enter sends, Shift+Enter breaks the line; IME composition keeps its Enter.
        onKeyDown={(event) => {
          if (!desktop || event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          if (!disabled) onSend();
        }}
      />
      <Group gap={8} wrap="nowrap" align="center">
        {actions}
        {bike}
        <Box style={{ flex: 1 }} />
        {quota !== null && (
          <Text
            fz={12}
            c={quota.used >= quota.limit * QUOTA_WARN_SHARE ? "primary.6" : "text.8"}
            className="tabular-nums"
            style={{ flexShrink: 0 }}
          >
            {t(desktop ? "chat.quota" : "chat.quotaShort", { used: quota.used, limit: quota.limit })}
          </Text>
        )}
        {/* A yellow square with an arrow up, as the redesign draws it; empty, it rests in the
            card's own grey (the theme's disabled colours) rather than fading out. */}
        <ActionIcon
          size={desktop ? SEND_BUTTON_SIZE : SEND_BUTTON_SIZE_PHONE}
          radius={desktop ? 10 : 12}
          color={disabled ? "cards.5" : "primary.6"}
          c={disabled ? "text.8" : "textDark.6"}
          aria-label={t("chat.send")}
          disabled={disabled}
          onClick={onSend}
          style={{
            flexShrink: 0,
            transition: "background-color 120ms ease, color 120ms ease",
          }}
        >
          <ArrowUp size={desktop ? 16 : 18} strokeWidth={2.2} />
        </ActionIcon>
      </Group>
    </Stack>
  );
}

// When the budget window frees up. Only the clock time: the window is a rolling day, so the
// moment is never more than a day away and the date would say nothing.
function retryTime(iso: string | null, language: string): string {
  if (iso === null) return "";

  return new Intl.DateTimeFormat(language, { hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}
