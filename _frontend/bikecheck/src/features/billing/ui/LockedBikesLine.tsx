import type { ReactElement } from "react";
import { Group, Text, UnstyledButton } from "@mantine/core";
import { ChevronRight, Lock } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useBikeLimitStore } from "@/store/store";
import { useLockedBikeIds } from "../useLockedBikes";

// The garage's one line after Pro ended; nothing while no bike is locked.
export function LockedBikesLine(): ReactElement | null {
  const { t } = useTranslation();
  const count = useLockedBikeIds().length;
  const showPro = useBikeLimitStore((state) => state.show);

  if (count === 0) return null;

  return (
    <UnstyledButton
      onClick={showPro}
      px="md"
      py={14}
      className="hover-veil active:scale-[0.985]"
      style={{
        borderRadius: 16,
        border: "1px solid color-mix(in srgb, var(--mantine-color-primary-6) 45%, transparent)",
        backgroundColor: "color-mix(in srgb, var(--mantine-color-primary-6) 6%, var(--mantine-color-cards-6))",
      }}
    >
      <Group gap="sm" wrap="nowrap">
        <Lock size={20} color="var(--mantine-color-primary-5)" aria-hidden style={{ flexShrink: 0 }} />
        <Text className="tabular-nums" fz={15} fw={600} c="text.6" style={{ flex: 1 }}>
          {t("billing.locked.line", { count })}
        </Text>
        <ChevronRight size={18} color="var(--color-text-dim)" aria-hidden />
      </Group>
    </UnstyledButton>
  );
}
