// A component only talks to hooks — no fetch, no URL, no manual loading state.
import type { ReactElement } from "react";
import { Box, Group, Paper, Progress, SimpleGrid, Stack, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { Lock } from "lucide-react";
import type { ListedBike } from "@/features/bikes/bikes.types";
import { bikeTitle } from "@/features/bikes/bikeTitle";
import { bikeFigures } from "@/features/bikes/bikeFigures";
import { lastRideDate } from "@/features/bikes/lastRideDate";
import { BikePhoto } from "./BikePhoto";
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

// One figure: the number leads, the unit and the label step back.
function Reading({ value, unit, label }: { value: string; unit: string; label: string }): ReactElement {
  return (
    <Stack gap={2} style={{ minWidth: 0 }}>
      <Text className="tabular-nums" fz={18} fw={600} lh="22px" c="text.6" style={{ whiteSpace: "nowrap" }}>
        {value}
        <Text span fz={13} fw={500} c="text.8" ml={3}>
          {unit}
        </Text>
      </Text>
      <Text fz={12} lh="16px" c="text.8">
        {label}
      </Text>
    </Stack>
  );
}

// The part that needs attention first: the job and its percentage over a bar as wide as the
// card. The percentage rather than the figures behind it - a wear index has no unit.
function AttentionMeter({ action }: { action: TrackedAction }): ReactElement {
  const { t } = useTranslation();
  const color = attentionColor(action.percentage);

  return (
    <Stack gap={8} pt="sm" style={{ borderTop: HAIRLINE }}>
      <Group justify="space-between" wrap="nowrap" gap="sm">
        <Text fz={13} c="text.8" lineClamp={1}>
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
      <Progress
        value={barFill(action) * 100}
        size={4}
        radius="xl"
        styles={{ root: { backgroundColor: "var(--mantine-color-cards-5)" }, section: { backgroundColor: color } }}
      />
    </Stack>
  );
}

export function BikeCard({ bike, onOpen, locked = false }: BikeCardProps): ReactElement {
  const { t } = useTranslation();
  // The badge and the meter are two views of one answer, so they come from one request.
  const { data: actions } = useBikeTrackedActions(bike.id);

  const title = bikeTitle(bike);
  // Nickname and last ride share the line under the name.
  const subline = [bike.bikename, bike.last_ride_at !== null ? t("bikes.lastRide", { date: lastRideDate(bike.last_ride_at) }) : null]
    .filter((part) => part !== null && part !== "")
    .join(" · ");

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
      {/* The photo shows only the bike; the name is read below it, like on the bike's own page. */}
      <BikePhoto imageUrl={bike.image_url} title={title} subtitle={null} titleSize={20} showCaption={false} dimmed={locked} />

      {/* Sharing and Strava sit in the photo's top corner, clear of the wheels. */}
      <Group gap={6} wrap="nowrap" style={{ position: "absolute", top: 10, right: 10, zIndex: 2 }}>
        {locked ? (
          <LockedBadge />
        ) : (
          <>
            <BikeShareMarks bike={bike} />
            <StravaBikeBadge bikeId={bike.id} stravaGearId={bike.strava_gear_id} />
          </>
        )}
      </Group>

      <Stack gap="md" px="md" pt={14} pb="md" style={{ position: "relative", zIndex: 2 }}>
        <Group justify="space-between" align="flex-start" wrap="nowrap" gap="sm">
          <Stack gap={2} style={{ minWidth: 0 }}>
            <Text fw={700} fz={20} lh="26px" c="text.6" lineClamp={1}>
              {title}
            </Text>
            {subline !== "" && (
              <Text className="tabular-nums" fz={13} c="text.8" lineClamp={1}>
                {subline}
              </Text>
            )}
          </Stack>
          {!locked && (
            <Box pt={1} style={{ flexShrink: 0 }}>
              <HealthBadge actions={actions ?? []} />
            </Box>
          )}
        </Group>

        {locked ? <LockedFoot bikeId={bike.id} /> : <CardBody bike={bike} actions={actions} />}
      </Stack>
    </Paper>
  );
}

// A Locked Bike counts for nothing, so its card says that instead of its figures.
function LockedFoot({ bikeId }: { bikeId: number }): ReactElement {
  const { t } = useTranslation();
  const waiting = useWaitingRideCount(bikeId);

  return (
    <Group justify="space-between" wrap="nowrap" gap="sm" pt="sm" style={{ borderTop: HAIRLINE }}>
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
      <UnlockButton />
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
    <>
      {hasFigures ? (
        <SimpleGrid cols={3} spacing="sm">
          <Reading value={number(figures.km)} unit="km" label={t("bikes.distance")} />
          <Reading value={number(figures.elevationM)} unit="m" label={t("bikes.elevation")} />
          <Reading value={number(Math.round(figures.timeMin / 60))} unit="h" label={t("bikes.time")} />
        </SimpleGrid>
      ) : (
        <Text fz={13} c="text.8">
          {t("bikes.noRidesYet")}
        </Text>
      )}

      {/* A worst reading of 0% has nothing to report. */}
      {worst !== null && worst.percentage > 0 && <AttentionMeter action={worst} />}
    </>
  );
}
