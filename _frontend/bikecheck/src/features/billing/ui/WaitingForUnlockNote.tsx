import type { ReactElement } from "react";
import { Group, Text } from "@mantine/core";
import { Lock } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useBikes } from "@/features/bikes/bikes.queries";
import { bikeTitle } from "@/features/bikes/bikeTitle";

// Stands where an Unassigned Ride's assign action would: its bike is known, only locked.
export function WaitingForUnlockNote({ bikeId }: { bikeId: number }): ReactElement {
  const { t } = useTranslation();
  const { data: bikes } = useBikes();
  const bike = bikes?.find((item) => item.id === bikeId);

  return (
    <Group gap={6} wrap="nowrap">
      <Lock size={13} color="var(--color-text-dim)" style={{ flexShrink: 0 }} aria-hidden />
      <Text fz={13} c="var(--color-text-dim)" lineClamp={2}>
        {t("billing.locked.waitingForBike", { bike: bike ? bikeTitle(bike) : "" })}
      </Text>
    </Group>
  );
}
