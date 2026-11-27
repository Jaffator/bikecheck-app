// Renders pending rides through query hooks.
import { useState, type ReactElement } from "react";
import { Group, Loader, Stack, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { Clock, Mountain, Route } from "lucide-react";
import dayjs from "dayjs";
import { RouteMap } from "@/components/RouteMap";
import { CompletedRideCard, HistoryMetric } from "@/components/CompletedRideCard";
import { EmptyStateLayout } from "@/components/EmptyStateLayout";
import { PullFrame } from "@/components/PullFrame";
import { usePullToRefresh } from "@/hooks/usePullToRefresh";
import { RIDES_TAB_TOP_SPACE } from "@/features/rides_page/EmptyRides";
import trailIllustration from "@/assets/images/rides.png";
import { usePendingRides } from "@/features/strava/strava.queries";
import type { PendingRide } from "@/features/strava/strava.types";
import { pendingItemOf } from "@/features/rides/rideDetail";
import { formatDuration } from "@/features/rides/rideDuration";
import { useReleasedRideLink } from "@/features/rides/useReleasedRideLink";
import { PrivateMark } from "@/features/rides/ui/PrivateMark";
import { RideDetailSheet } from "@/features/rides/ui/RideDetailSheet";
import { WaitingForUnlockNote } from "@/features/billing/ui/WaitingForUnlockNote";
import { DismissPendingRideModal } from "./DismissPendingRideModal";

// How far a point may stray before the thumbnail drops it, in viewBox units. Matches the
// completed list: the same route drawn at the same fifty pixels.
const CARD_SIMPLIFY = 1;

// Renders a pending ride with recognizable route and metrics.
interface PendingRideRowProps {
  ride: PendingRide;
  onOpen: () => void;
  onDismiss: () => void;
}

function PendingRideRow({ ride, onOpen, onDismiss }: PendingRideRowProps): ReactElement {
  const { t } = useTranslation();

  return (
    <CompletedRideCard
      onOpen={onOpen}
      /* Route shape distinguishes otherwise similar ride rows. */
      leading={<RouteMap polyline={ride.summary_polyline} width={50} height={50} simplify={CARD_SIMPLIFY} />}
      /* Clamps long Strava titles to preserve row height. */
      title={
        <>
          {ride.name || dayjs(ride.started_at).format("D. M. YYYY")}
          <PrivateMark isPrivate={ride.is_private} />
        </>
      }
      subtitle={dayjs(ride.started_at).format("D. M. YYYY H:mm")}
      meta={
        ride.waiting_for_bike_id !== null && (
          <WaitingForUnlockNote bikeId={ride.waiting_for_bike_id} onDismiss={onDismiss} />
        )
      }
      metrics={
        <>
          <HistoryMetric icon={Route}>{t("pendingRides.distance", { count: ride.distance_km })}</HistoryMetric>
          <HistoryMetric icon={Clock}>{formatDuration(ride.duration_min)}</HistoryMetric>
          <HistoryMetric icon={Mountain}>{t("pendingRides.elevation", { count: ride.elevation_up_m })}</HistoryMetric>
        </>
      }
    />
  );
}

interface PendingRidesProps {
  // Optional activity id from a notification URL.
  openActivityId?: string;
  onOpenedActivityHandled?: () => void;
  // The page decides what a pull does; the Strava sync lives there.
  onRefresh?: () => Promise<unknown>;
}

// The Pending tab: every ride still waiting to be told which bike it was on.
export function PendingRides({ openActivityId, onOpenedActivityHandled, onRefresh }: PendingRidesProps): ReactElement {
  const { t } = useTranslation();
  const { data, isLoading, isError, refetch } = usePendingRides();
  const [openedRide, setOpenedRide] = useState<PendingRide | null>(null);
  const [dismissing, setDismissing] = useState<PendingRide | null>(null);
  const linkedId = useReleasedRideLink(openActivityId);
  const pull = usePullToRefresh(onRefresh ?? refetch);

  const rides = data ?? [];

  // Resolves the notification-requested ride once list data arrives.
  const requested = linkedId === undefined ? null : (rides.find((ride) => ride.activity_id === linkedId) ?? null);
  const shownRide = openedRide ?? requested;

  function closeSheet(): void {
    setOpenedRide(null);
    // Clears the URL parameter to prevent reopening.
    onOpenedActivityHandled?.();
  }

  if (isLoading) {
    return (
      <Group justify="center" p="xl">
        <Loader size="sm" />
      </Group>
    );
  }

  if (isError) {
    return (
      <PullFrame {...pull}>
        <Text size="sm" c="red.5" className="m-3">
          {t("pendingRides.loadFailed")}
        </Text>
      </PullFrame>
    );
  }

  if (rides.length === 0) {
    // Reuses the rides tab empty-state layout.
    return (
      <PullFrame {...pull}>
        <EmptyStateLayout
          illustration={trailIllustration}
          title={t("pendingRides.empty")}
          body={t("pendingRides.emptyBody")}
          topSpace={RIDES_TAB_TOP_SPACE}
        />
      </PullFrame>
    );
  }

  return (
    <>
      <PullFrame {...pull}>
        <Stack gap="sm" className="m-3">
          {rides.map((ride) => (
            <PendingRideRow
              key={ride.activity_id}
              ride={ride}
              onDismiss={() => setDismissing(ride)}
              onOpen={() => {
                // A waiting ride has no bike to pick, so the drawer that assigns stays shut.
                if (ride.waiting_for_bike_id === null) setOpenedRide(ride);
              }}
            />
          ))}
        </Stack>
      </PullFrame>

      <RideDetailSheet item={pendingItemOf(shownRide)} onClose={closeSheet} />
      <DismissPendingRideModal ride={dismissing} onClose={() => setDismissing(null)} />
    </>
  );
}
