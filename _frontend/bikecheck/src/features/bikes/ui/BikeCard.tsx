// A component only talks to hooks — no fetch, no URL, no manual loading state.
import type { ReactElement } from "react";
import { Box, Group, Paper, Stack, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { Clock, Lock, Mountain, Route, type LucideIcon } from "lucide-react";
import type { ListedBike } from "@/features/bikes/bikes.types";
import { usePhotoTone } from "@/features/bikes/bikes.queries";
import { bikeTitle } from "@/features/bikes/bikeTitle";
import { bikeFigures } from "@/features/bikes/bikeFigures";
import { BikePoster } from "./BikePoster";
import { BikeShareMarks } from "./BikeShareMarks";
import { attentionColor, barFill, QUIET_BELOW, worstAction } from "@/features/service_tracking/attentionLevel";
import { useBikeTrackedActions } from "@/features/service_tracking/tracking.queries";
import type { TrackedAction } from "@/features/service_tracking/tracking.types";
import { catalogueLabel } from "@/features/service/serviceLabels";
import { HealthBadge } from "@/features/service_tracking/ui/HealthBadge";
import { StravaBikeBadge } from "@/features/strava/ui/StravaBikeBadge";
import { formatNumber } from "@/utils/number";
import { UnlockButton } from "@/features/billing/ui/UnlockButton";
import { useWaitingRideCount } from "@/features/billing/useLockedBikes";

interface BikeCardProps {
  bike: ListedBike;
  onOpen: () => void;
  locked?: boolean;
}

// The hairline between the card's parts — the same one its edge wears.
const HAIRLINE = "1px solid var(--mantine-color-cards-5)";
const INSET = 18;

// One figure: the icon says which, so the label is only read out.
function Reading({ icon: Icon, value, unit, label }: { icon: LucideIcon; value: string; unit: string; label: string }): ReactElement {
  return (
    <Group gap={6} wrap="nowrap" role="img" aria-label={`${label}: ${value} ${unit}`} title={label}>
      <Icon size={15} color="var(--mantine-color-text-8)" style={{ flexShrink: 0 }} aria-hidden />
      <Text
        className="tabular-nums"
        // Gives way on the narrowest phones, so three long figures still share the line.
        fz="clamp(14px, 5.2cqi, 17px)"
        fw={600}
        lh="24px"
        c="text.6"
        lts="var(--tracking-display)"
        style={{ whiteSpace: "nowrap" }}
      >
        {value}
        <Text span fz={12} fw={500} c="text.8" ml={3} lts={0}>
          {unit}
        </Text>
      </Text>
    </Group>
  );
}

// The part that needs attention first, over a bar that is the card's own bottom edge. The
// percentage rather than the figures behind it - a wear index has no unit.
function AttentionEdge({ action }: { action: TrackedAction }): ReactElement {
  const { t } = useTranslation();
  const color = attentionColor(action.percentage);

  return (
    <div>
      <Group justify="space-between" wrap="nowrap" gap="sm" mx={INSET} py={14} style={{ borderTop: HAIRLINE }}>
        <Text fz={13} lh="18px" c="text.6" lineClamp={1}>
          <Text span inherit c="text.8">
            {t("bikes.cardService")}
          </Text>{" "}
          {catalogueLabel(action.action_i18n_key, action.action_name, t)}
        </Text>
        <Text
          className="tabular-nums"
          fz={13}
          fw={600}
          // Emphasize a reading the ramp has started to warm.
          c={action.percentage < QUIET_BELOW ? "text.6" : color}
          style={{ whiteSpace: "nowrap" }}
        >
          {t("tracking.percentage", { value: action.percentage })}
        </Text>
      </Group>
      <div aria-hidden style={{ height: 4, backgroundColor: "var(--mantine-color-cards-5)" }}>
        <div style={{ height: "100%", width: `${barFill(action) * 100}%`, backgroundColor: color }} />
      </div>
    </div>
  );
}

export function BikeCard({ bike, onOpen, locked = false }: BikeCardProps): ReactElement {
  // The badge and the meter are two views of one answer, so they come from one request.
  const { data: actions } = useBikeTrackedActions(bike.id);
  const tone = usePhotoTone(bike.id);

  // The garage tells two same-named bikes apart by their nicknames, so it stands beside the maker.
  const hasModel = bike.bike_model !== null && bike.bike_model !== "";
  const nickname = bike.bikename === bikeTitle(bike) ? null : bike.bikename;
  const maker = [hasModel ? bike.bike_brand : null, nickname].filter(Boolean).join(" · ");

  return (
    <Paper
      radius="lg"
      // Open bike details from the entire card.
      onClick={() => {
        onOpen();
      }}
      role="button"
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        // Space would scroll the garage instead of opening the bike.
        event.preventDefault();
        onOpen();
      }}
      style={{
        overflow: "hidden",
        // `bg` would emit the `background` shorthand - see docs/ui/card-surface.md.
        backgroundColor: "var(--mantine-color-cards-6)",
        border: HAIRLINE,
        boxShadow: "var(--elev-hero)",
        // Animate tap feedback before navigation.
        transition: "transform 0.12s ease, box-shadow 0.12s ease",
        cursor: "pointer",
        position: "relative",
      }}
      // Tailwind's active: variant handles the pressed state without tracking it.
      className="bike-card hover-veil active:scale-[0.985]"
    >
      <BikePoster
        imageUrl={bike.image_url}
        tone={tone}
        maker={maker}
        model={hasModel ? (bike.bike_model ?? "") : bike.bike_brand}
        dimmed={locked}
      >
        {locked ? <LockedBadge /> : <HealthBadge actions={actions ?? []} />}
      </BikePoster>

      {locked ? <LockedFoot bikeId={bike.id} /> : <CardBody bike={bike} actions={actions} />}
    </Paper>
  );
}

// A Locked Bike counts for nothing, so its card says that instead of its figures.
function LockedFoot({ bikeId }: { bikeId: number }): ReactElement {
  const { t } = useTranslation();
  const waiting = useWaitingRideCount(bikeId);

  return (
    <Group justify="space-between" wrap="nowrap" gap="sm" px={INSET} py="md">
      <Stack gap={2}>
        <Text fz={14} c="text.8">
          {t("billing.locked.cardNote")}
        </Text>
        {waiting > 0 && (
          <Text className="tabular-nums" fz={13} c="var(--color-text-dim)">
            {t("billing.locked.waitingRides", { count: waiting })}
          </Text>
        )}
      </Stack>
      <Box style={{ flexShrink: 0 }}>
        <UnlockButton />
      </Box>
    </Group>
  );
}

function LockedBadge(): ReactElement {
  const { t } = useTranslation();

  return (
    <Group
      gap={6}
      wrap="nowrap"
      px={10}
      h={26}
      style={{ borderRadius: 999, backgroundColor: "color-mix(in srgb, var(--mantine-color-cards-6) 85%, transparent)" }}
    >
      <Lock size={12} color="var(--mantine-color-text-6)" aria-hidden />
      <Text fz={12} fw={600} c="text.6">
        {t("billing.locked.badge")}
      </Text>
    </Group>
  );
}

interface CardBodyProps {
  bike: ListedBike;
  actions: TrackedAction[] | undefined;
}

function CardBody({ bike, actions }: CardBodyProps): ReactElement {
  const { t, i18n } = useTranslation();
  // The garage leads with the part that needs attention first; the whole list is on the bike's page.
  const worst = worstAction(actions ?? []);
  // Three zeros read as a broken card, not as a bike that has not ridden yet.
  const figures = bikeFigures(bike);
  const hasFigures = figures.km > 0 || figures.elevationM > 0 || figures.timeMin > 0;
  const number = (value: number): string => formatNumber(value, i18n.language);

  return (
    <div style={{ containerType: "inline-size" }}>
      <Stack gap={14} px={INSET} pt={16} pb={14}>
        {hasFigures ? (
          <Group justify="space-between" wrap="nowrap" gap={8}>
            <Reading icon={Route} value={number(figures.km)} unit="km" label={t("bikes.distance")} />
            <Reading icon={Mountain} value={number(figures.elevationM)} unit="m" label={t("bikes.elevation")} />
            <Reading icon={Clock} value={number(Math.round(figures.timeMin / 60))} unit="h" label={t("bikes.time")} />
          </Group>
        ) : (
          <Text fz={13} lh="24px" c="text.8">
            {t("bikes.noRidesYet")}
          </Text>
        )}

        {/* Both may have nothing to say; the line then takes no room. */}
        <Group justify="space-between" gap="6px 12px" className="empty:hidden">
          <StravaBikeBadge bikeId={bike.id} stravaGearId={bike.strava_gear_id} />
          <BikeShareMarks bike={bike} />
        </Group>
      </Stack>

      {/* A worst reading of 0% has nothing to report. */}
      {worst !== null && worst.percentage > 0 && <AttentionEdge action={worst} />}
    </div>
  );
}
