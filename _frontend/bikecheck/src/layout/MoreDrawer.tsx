// The sheet the More tab opens: the two places that have no tab of their own - the riders
// the user is tied to, and the chat. Cards, not a menu, so each says what is waiting inside.
import type { CSSProperties, ReactElement, ReactNode } from "react";
import { Box, Drawer, Group, Stack, Text, UnstyledButton } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { ChevronRight, MessageCircleMore, Users } from "lucide-react";
import { SHEET_PAD_BOTTOM } from "@/components/ResponsiveSheet";
import { SheetCloseButton } from "@/components/SheetCloseButton";
import { SheetGrabber, SHEET_GRABBER_ROOM } from "@/components/SheetGrabber";
import { SHEET_TRANSITION } from "@/components/sheetMotion";
import { useMyProfile } from "@/features/profile/profile.queries";
import { useChatConversations } from "@/features/chat/chat.queries";
import { useChatNavStore } from "@/features/chat/chatNav.store";
import { useOverlayBack } from "@/hooks/useOverlayBack";
import { BADGE_CAP } from "./HeaderCountBadge";
import { CONTENT_MAX_WIDTH } from "./contentWidth";

// Over the tab bar the sheet is opened from, as the settings drawers sit over their page.
const DRAWER_Z_INDEX = 320;

// A step lighter than the sheet, which is cards-6 like every drawer, so the tiles stand off it.
const CARD: CSSProperties = {
  display: "block",
  width: "100%",
  borderRadius: "var(--mantine-radius-lg)",
  backgroundColor: "color-mix(in srgb, var(--mantine-color-cards-6), white 4%)",  backgroundImage: "var(--card-glow)",
  boxShadow: "var(--elev-row)",
  transition: "transform 0.12s ease",
};

interface CardProps {
  icon: ReactNode;
  title: string;
  // The figures or the pitch under the title, in the data voice.
  detail: string;
  // What waits inside: a count, or nothing.
  tag: ReactNode;
  onOpen: () => void;
}

function MoreCard({ icon, title, detail, tag, onOpen }: CardProps): ReactElement {
  return (
    <UnstyledButton onClick={onOpen} className="active:scale-[0.985]" style={CARD}>
      <Stack gap={10} px="sm" py="sm" h="100%" style={{ minWidth: 0 }}>
        {/* Half a row wide, the tag has no row end to sit at, so it shares the icon's line. */}
        <Group gap="xs" wrap="nowrap" justify="space-between" style={{ minWidth: 0 }}>
          <Box
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              width: "2.25rem",
              height: "2.25rem",
              borderRadius: "0.625rem",
              flexShrink: 0,
              backgroundColor: "rgba(255,255,255,0.06)",
            }}
          >
            {icon}
          </Box>
          {tag}
        </Group>
        <Stack gap={2} style={{ minWidth: 0 }}>
          <Text fz={15} fw={600} c="text.6" lineClamp={1}>
            {title}
          </Text>
          {/* Two lines: "12 sledujících · 2 žádosti" does not fit one at this width. */}
          <Text className="tabular-nums" fz={11} tt="uppercase" lts="var(--tracking-label)" c="var(--color-text-dim)" lineClamp={2}>
            {detail}
          </Text>
        </Stack>
      </Stack>
    </UnstyledButton>
  );
}

// The count of waiting requests, in the bell badge's voice.
function CountPill({ count }: { count: number }): ReactElement {
  return (
    <Box
      miw={20}
      h={20}
      px={6}
      style={{
        borderRadius: "9999px",
        backgroundColor: "var(--mantine-color-primary-6)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      }}
    >
      <Text className="tabular-nums" fz={11} fw={700} c="var(--mantine-color-cards-8)" lh={1}>
        {count > BADGE_CAP ? `${BADGE_CAP}+` : count}
      </Text>
    </Box>
  );
}

const RECENT_COUNT = 3;

// The three latest conversations under the tiles, and "Všechny ›" into Historie. The sheet only
// mounts its content while open, so the list is read only then. Nothing shows without any.
function RecentConversations({ open }: { open: (path: string) => void }): ReactElement | null {
  const { t } = useTranslation();
  const { data: conversations } = useChatConversations();
  const setSelection = useChatNavStore((state) => state.setSelection);
  const setHistoryOpened = useChatNavStore((state) => state.setHistoryOpened);
  if (conversations === undefined || conversations.length === 0) return null;

  return (
    <Stack gap={0} pt={4}>
      <Group justify="space-between" wrap="nowrap" px={4} pb={4}>
        <Text fz={11} tt="uppercase" lts="var(--tracking-label)" c="var(--color-text-dim)">
          {t("chat.conversation.recent")}
        </Text>
        <UnstyledButton
          onClick={() => {
            setHistoryOpened(true);
            open("/chat");
          }}
          h={40}
          px={4}
        >
          <Group gap={2} wrap="nowrap" c="var(--color-text-dim)">
            <Text fz={13} inherit>
              {t("chat.conversation.allShort")}
            </Text>
            <ChevronRight size={14} strokeWidth={2} />
          </Group>
        </UnstyledButton>
      </Group>
      {conversations.slice(0, RECENT_COUNT).map((conversation) => (
        <UnstyledButton
          key={conversation.id}
          mih={48}
          px={12}
          className="active:bg-white/[0.04]"
          style={{ borderRadius: 12 }}
          onClick={() => {
            setSelection(conversation.id);
            open("/chat");
          }}
        >
          <Text fz={15} c="text.6" truncate="end">
            {conversation.title ?? t("chat.conversation.new")}
          </Text>
        </UnstyledButton>
      ))}
    </Stack>
  );
}

interface MoreDrawerProps {
  opened: boolean;
  onClose: () => void;
}

export function MoreDrawer({ opened, onClose }: MoreDrawerProps): ReactElement {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { data: profile } = useMyProfile();
  // Nothing here is remounted per opening, so the sheet takes `opened` straight through and
  // still slides (docs/conventions/drawers.md).
  // Android's back gesture dismisses this rather than the page under it.
  useOverlayBack(opened, onClose);

  const followers = profile?.stats.followers ?? 0;
  const requests = profile?.stats.pending_requests ?? 0;
  // Requests are named only while some wait; the figure alone would read as a zero score.
  // Own keys, because a counted noun is not the column heading Czech declines differently.
  const ridersDetail =
    requests > 0
      ? `${followers} ${t("more.ridersFollowers")} · ${requests} ${t("more.ridersRequests")}`
      : `${followers} ${t("more.ridersFollowers")}`;

  // The sheet closes as it navigates, so back from the page lands where it was opened.
  function open(path: string): void {
    onClose();
    navigate(path);
  }

  return (
    <Drawer
      opened={opened}
      onClose={onClose}
      position="bottom"
      radius="lg"
      zIndex={DRAWER_Z_INDEX}
      withCloseButton={false}
      transitionProps={SHEET_TRANSITION}
      overlayProps={{ backgroundOpacity: 0.7, blur: 4 }}
      // The spacing every bottom sheet gets from ResponsiveSheet, by hand.
      styles={{
        content: { backgroundColor: "var(--mantine-color-cards-6)", height: "auto", position: "relative" },
        body: {
          paddingInline: "var(--sheet-pad-x)",
          paddingTop: SHEET_GRABBER_ROOM,
          paddingBottom: SHEET_PAD_BOTTOM,
        },
      }}
    >
      <SheetGrabber onClose={onClose} />
      <SheetCloseButton onClose={onClose} />
      {/* In the browser the sheet is the page's own column rather than the whole window. */}
      <Stack gap="sm" maw={CONTENT_MAX_WIDTH} mx="auto">
        <Text fw={700} fz={18} c="text.6" lh={1.2} pr="var(--sheet-title-pad-right)">
          {t("nav.more")}
        </Text>
        {/* Side by side and equal: two tiles, neither the headline of the other. */}
        <Group grow align="stretch" gap="sm" wrap="nowrap">
          <MoreCard
            icon={<Users size={19} color="var(--mantine-color-text-6)" />}
            title={t("page.follows")}
            detail={ridersDetail}
            tag={requests > 0 ? <CountPill count={requests} /> : null}
            onOpen={() => open("/follows")}
          />
          <MoreCard
            icon={<MessageCircleMore size={19} color="var(--mantine-color-text-6)" />}
            title={t("page.chat")}
            detail={t("more.chatDetail")}
            tag={null}
            onOpen={() => open("/chat")}
          />
        </Group>
        <RecentConversations open={open} />
      </Stack>
    </Drawer>
  );
}
