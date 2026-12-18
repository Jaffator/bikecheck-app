// What of a bike is out there, in its card's quiet line: its profile and its open Share Links.
// No handlers, so a tap on a mark goes to the card under it.
import type { ReactElement } from "react";
import { Group, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { Link2, type LucideIcon } from "lucide-react";
import type { Bike } from "@/features/bikes/bikes.types";
import { useMyProfile } from "@/features/profile/profile.queries";
import { profileVisibilityOf } from "@/features/bikes/bikeSharing";
import { VISIBILITY_ICON, VISIBILITY_LABEL_KEY } from "@/features/profile/profileVisibility";
import { useOpenLinkCount } from "@/features/report/report.queries";

interface MarkProps {
  icon: LucideIcon;
  text: string;
  // Said in full where the text is only a number.
  label?: string;
}

function Mark({ icon: Icon, text, label }: MarkProps): ReactElement {
  return (
    <Group role={label && "img"} aria-label={label} title={label} gap={6} wrap="nowrap">
      <Icon size={14} color="var(--mantine-color-text-8)" style={{ display: "block", flexShrink: 0 }} aria-hidden />
      <Text className="tabular-nums" fz={12} lh="16px" c="text.8" style={{ whiteSpace: "nowrap" }}>
        {text}
      </Text>
    </Group>
  );
}

export function BikeShareMarks({ bike }: { bike: Bike }): ReactElement | null {
  const { t } = useTranslation();
  const { data: profile } = useMyProfile();
  const openLinks = useOpenLinkCount(bike.id);
  const visibility = profileVisibilityOf(bike, profile);

  if (visibility === null && openLinks === 0) return null;

  return (
    <Group gap={12} ml="auto" wrap="nowrap">
      {visibility !== null && <Mark icon={VISIBILITY_ICON[visibility]} text={t(VISIBILITY_LABEL_KEY[visibility])} />}
      {openLinks > 0 && (
        <Mark icon={Link2} text={String(openLinks)} label={t("report.openLinks", { count: openLinks })} />
      )}
    </Group>
  );
}
