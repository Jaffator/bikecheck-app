import type { CSSProperties, ReactElement } from "react";
import { Box, Center, Stack, Text, UnstyledButton } from "@mantine/core";
import { useTranslation } from "react-i18next";
import BikeGlyph from "@/assets/icons/svg_icons/bike_fill.svg?react";
import { useIsDesktop } from "@/layout/breakpoints";
import { PRO_PRICE, PRO_SALES } from "../proSales";
import { useAddBikeGate } from "../useAddBikeGate";
import { useOutOfRoom } from "../useOutOfRoom";
import { ProTag } from "./ProTag";

// The glyph is drawn white; this dims it to a card's grey on the page.
const GLYPH_OPACITY = 0.12;

// A bike card's height, for when the slot stands alone.
const DESKTOP_MIN_HEIGHT = 300;

const SLOT_STYLE: CSSProperties = {
  position: "relative",
  overflow: "hidden",
  borderRadius: 16,
  border: "1.5px dashed var(--mantine-color-cards-4)",
  transition: "transform 0.12s ease",
};

// Where another bike would go. Through the same gate as Add bike, so it opens the Pro sheet.
export function FreeBikeSlot(): ReactElement | null {
  const outOfRoom = useOutOfRoom();
  const enterAddBike = useAddBikeGate();
  const isDesktop = useIsDesktop();

  if (!outOfRoom) return null;

  return (
    <UnstyledButton
      onClick={() => void enterAddBike()}
      style={SLOT_STYLE}
      className="hover-veil active:scale-[0.985]"
      // Stretches to its grid row, so it stands as tall as the bike cards beside it.
      h={isDesktop ? "100%" : undefined}
    >
      {isDesktop ? <DesktopSlot /> : <PhoneSlot />}
    </UnstyledButton>
  );
}

// The glyph runs off the right edge, behind the copy.
function PhoneSlot(): ReactElement {
  return (
    <Box p={24}>
      <BikeGlyph
        aria-hidden
        width={230}
        style={{
          position: "absolute",
          right: -40,
          top: "50%",
          transform: "translateY(-45%)",
          opacity: GLYPH_OPACITY,
        }}
      />
      <Box pos="relative" maw="65%">
        <SlotCopy />
      </Box>
    </Box>
  );
}

// The glyph stands where a bike card has its photo.
function DesktopSlot(): ReactElement {
  return (
    <Stack
      h="100%"
      mih={DESKTOP_MIN_HEIGHT}
      justify="space-between"
      gap="md"
      p={20}
    >
      <Center pt={16}>
        <BikeGlyph
          aria-hidden
          width="70%"
          height="auto"
          style={{ opacity: GLYPH_OPACITY }}
        />
      </Center>
      <SlotCopy />
    </Stack>
  );
}

function SlotCopy(): ReactElement {
  const { t } = useTranslation();
  const body = PRO_SALES
    ? t("billing.freeSlot.bodyWithPrice", { price: PRO_PRICE })
    : t("billing.freeSlot.body");

  return (
    <Stack gap={10} align="flex-start">
      <Text fz={18} fw={600} c="text.6">
        {t("billing.freeSlot.title")}
      </Text>
      <Text
        className="tabular-nums"
        fz={14}
        lh="22px"
        c="var(--color-text-dim)"
      >
        {body}
      </Text>
      <ProTag />
    </Stack>
  );
}
