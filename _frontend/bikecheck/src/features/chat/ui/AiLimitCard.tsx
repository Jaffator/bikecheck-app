// Stands where the composer was once the month's Free questions are used up.
import type { ReactElement } from "react";
import { Box, Stack, Text, type BoxProps } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { ProPrimaryButton } from "@/features/billing/ui/ProButtons";
import { PRO_PRICE, PRO_SALES } from "@/features/billing/proSales";
import { PINNED_BAR_LEFT, PINNED_BAR_WIDTH } from "@/layout/contentWidth";
import { useBikeLimitStore } from "@/store/store";
import { aiMonth, aiResetDay } from "../aiLimit";

const BOTTOM_CLEARANCE = "calc(0.75rem + var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 10px)))";

interface AiLimitCardProps {
  limit: number;
  // A Key is offered only while one may still be redeemed.
  canRedeemKey: boolean;
}

// Phone: pinned to the bottom edge, as the composer is.
export function AiLimitCardPinned(props: AiLimitCardProps): ReactElement {
  return (
    <Box
      left={PINNED_BAR_LEFT}
      right={0}
      bottom={0}
      pb={BOTTOM_CLEARANCE}
      style={{
        position: "fixed",
        zIndex: 100,
        display: "flex",
        justifyContent: "center",
      }}
    >
      <AiLimitCard {...props} width={PINNED_BAR_WIDTH} />
    </Box>
  );
}

export function AiLimitCard({
  limit,
  canRedeemKey,
  width = "100%",
}: AiLimitCardProps & { width?: BoxProps["w"] }): ReactElement {
  const { t, i18n } = useTranslation();
  const showPro = useBikeLimitStore((state) => state.show);
  const showKey = useBikeLimitStore((state) => state.showKey);
  const { month, nextStart } = aiMonth(new Date());

  return (
    <Stack
      gap={6}
      w={width}
      p="lg"
      style={{
        borderRadius: 24,
        border: "1px solid var(--color-border-subtle)",
        backgroundColor: "var(--mantine-color-cards-6)",
        boxShadow: "var(--elev-panel)",
      }}
    >
      <Text className="tabular-nums" fz={18} fw={700} c="text.6">
        {t("chat.limit.title", { month: t(`chat.limit.month${month}`), limit })}
      </Text>
      <Text className="tabular-nums" fz={15} c="var(--color-text-dim)">
        {t("chat.limit.body", {
          limit,
          date: aiResetDay(nextStart, i18n.language),
        })}
      </Text>
      {PRO_SALES ? (
        <Box mt="sm">
          <ProPrimaryButton label={t("chat.limit.continueWithPro", { price: PRO_PRICE })} onClick={showPro} />
        </Box>
      ) : (
        canRedeemKey && (
          <Box mt="sm">
            <ProPrimaryButton label={t("billing.haveKey")} onClick={showKey} />
          </Box>
        )
      )}
    </Stack>
  );
}
