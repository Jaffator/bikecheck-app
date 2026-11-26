import type { ReactElement } from "react";
import { Group, Paper, Stack, Text } from "@mantine/core";
import { Lock } from "lucide-react";
import { useTranslation } from "react-i18next";
import { UnlockButton } from "./UnlockButton";

// What a Locked Bike's own page says in place of the actions that are gone.
export function LockedBikeNote(): ReactElement {
  const { t } = useTranslation();

  return (
    <Paper
      radius="lg"
      p="md"
      style={{
        backgroundColor: "var(--mantine-color-cards-6)",
        backgroundImage: "var(--card-glow)",
        boxShadow: "var(--elev-row)",
      }}
    >
      <Group gap={8} wrap="nowrap" align="flex-start">
        <Lock size={16} color="var(--color-text-dim)" style={{ flexShrink: 0, marginTop: 2 }} aria-hidden />
        <Stack gap="sm" align="flex-start">
          <Stack gap={2}>
            <Text fz={13} fw={600} c="text.6">
              {t("billing.locked.detailNote")}
            </Text>
            <Text fz={12} c="var(--color-text-dim)" style={{ lineHeight: 1.45 }}>
              {t("billing.locked.detailBody")}
            </Text>
          </Stack>
          <UnlockButton />
        </Stack>
      </Group>
    </Paper>
  );
}
