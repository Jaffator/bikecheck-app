import type { ReactElement } from "react";
import { Button, Group, Text } from "@mantine/core";
import { Ban, Lock } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useBikes } from "@/features/bikes/bikes.queries";
import { bikeTitle } from "@/features/bikes/bikeTitle";

interface WaitingForUnlockNoteProps {
  bikeId: number;
  onDismiss: () => void;
}

// Stands where an Unassigned Ride's assign action would: its bike is known, only locked.
export function WaitingForUnlockNote({ bikeId, onDismiss }: WaitingForUnlockNoteProps): ReactElement {
  const { t } = useTranslation();
  const { data: bikes } = useBikes();
  const bike = bikes?.find((item) => item.id === bikeId);

  return (
    <Group gap={8} wrap="nowrap" justify="space-between">
      <Group gap={6} wrap="nowrap" style={{ minWidth: 0 }}>
        <Lock size={13} color="var(--color-text-dim)" style={{ flexShrink: 0 }} aria-hidden />
        <Text fz={13} c="var(--color-text-dim)" lineClamp={2}>
          {t("billing.locked.waitingForBike", { bike: bike ? bikeTitle(bike) : "" })}
        </Text>
      </Group>
      {/* The row itself is a button, so the click stops here. */}
      <Button
        variant="outline"
        radius="md"
        size="xs"
        leftSection={<Ban size={14} />}
        style={{ flexShrink: 0 }}
        onClick={(event) => {
          event.stopPropagation();
          onDismiss();
        }}
      >
        {t("billing.locked.dismissWaiting")}
      </Button>
    </Group>
  );
}
