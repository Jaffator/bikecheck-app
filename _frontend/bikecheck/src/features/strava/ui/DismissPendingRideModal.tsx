import type { ReactElement } from "react";
import { Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { ConfirmModal } from "@/components/ConfirmModal";
import { useDismissPendingRide } from "@/features/strava/strava.queries";
import type { PendingRide } from "@/features/strava/strava.types";

interface DismissPendingRideModalProps {
  ride: PendingRide | null;
  onClose: () => void;
}

// Asks before a pending ride leaves for good; shared by the phone list and the desktop table.
export function DismissPendingRideModal({ ride, onClose }: DismissPendingRideModalProps): ReactElement {
  const { t } = useTranslation();
  const dismiss = useDismissPendingRide();

  return (
    <ConfirmModal
      opened={ride !== null}
      onCancel={() => {
        dismiss.reset();
        onClose();
      }}
      onConfirm={() => {
        if (ride === null) return;
        dismiss.mutate(ride.activity_id, { onSuccess: onClose });
      }}
      title={t("pendingRides.dismissTitle")}
      body={t("pendingRides.dismissBody")}
      cancelLabel={t("pendingRides.dismissCancel")}
      confirmLabel={t("pendingRides.dismissConfirm")}
      pending={dismiss.isPending}
    >
      {dismiss.isError && (
        <Text fz={13} c="red.5">
          {t("pendingRides.dismissFailed")}
        </Text>
      )}
    </ConfirmModal>
  );
}
