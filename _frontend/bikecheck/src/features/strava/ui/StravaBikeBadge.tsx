// Strava in the bike card's quiet line: paired or not, and the way to pair it. Strava's brand rules
// keep their mark off it, so the word carries the brand and the icon the state.
import { useState, type CSSProperties, type ReactElement, type SyntheticEvent } from "react";
import { Box, Text, UnstyledButton } from "@mantine/core";
import { CircleCheck, Link2Off } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useCurrentUser } from "@/features/users/users.queries";
import { GearLinkingSheet } from "./GearLinkingSheet";

interface StravaBikeBadgeProps {
  bikeId: number;
  // Null means the bike collects no rides from Strava.
  stravaGearId: string | null;
}

const LINE: CSSProperties = { display: "flex", alignItems: "center", gap: 6, color: "var(--mantine-color-text-8)" };

// Events from the sheet's portal still bubble through React, so the card under it must not hear them.
function keepFromCard(event: SyntheticEvent): void {
  event.stopPropagation();
}

export function StravaBikeBadge({ bikeId, stravaGearId }: StravaBikeBadgeProps): ReactElement | null {
  const { data: user } = useCurrentUser();

  if (stravaGearId !== null) return <Paired />;
  if (!user?.strava_athlete_id) return null;
  return <Unpaired bikeId={bikeId} />;
}

function Paired(): ReactElement {
  const { t } = useTranslation();

  return (
    <Box style={LINE}>
      <CircleCheck size={14} color="var(--mantine-color-strava-6)" style={{ display: "block", flexShrink: 0 }} aria-hidden />
      <Text fz={12} lh="16px" c="inherit" style={{ whiteSpace: "nowrap" }}>
        {t("strava.statusConnected")}
      </Text>
    </Box>
  );
}

function Unpaired({ bikeId }: { bikeId: number }): ReactElement {
  const { t } = useTranslation();
  const [pairing, setPairing] = useState(false);

  return (
    <Box onClick={keepFromCard} onKeyDown={keepFromCard}>
      {/* Taller than its text, so a thumb hits it and not the card; the margin gives the height back. */}
      <UnstyledButton
        onClick={() => setPairing(true)}
        aria-label={`${t("strava.notPaired")} · ${t("strava.pair")}`}
        style={{ ...LINE, minHeight: 40, marginBlock: -12 }}
      >
        <Link2Off size={14} style={{ display: "block", flexShrink: 0 }} aria-hidden />
        <Text fz={12} lh="16px" c="inherit" style={{ whiteSpace: "nowrap" }}>
          {t("strava.statusTitle")} ·{" "}
          <Text span inherit fw={600} c="strava.6">
            {t("strava.pair")}
          </Text>
        </Text>
      </UnstyledButton>
      <GearLinkingSheet opened={pairing} onClose={() => setPairing(false)} bikeIds={[bikeId]} />
    </Box>
  );
}
