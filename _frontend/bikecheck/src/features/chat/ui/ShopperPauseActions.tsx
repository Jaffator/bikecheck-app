// The pause before the Shopper: Pro confirms or declines the bazaar search, Free gets the Pro offer.
import type { ReactElement } from "react";
import { Box, Button, Group, Stack, Text } from "@mantine/core";
import { Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import { disabledButtonStyles } from "@/features/add_bike_page/formStyles";
import { useBillingMe } from "@/features/billing/billing.queries";
import { ProPrimaryButton } from "@/features/billing/ui/ProButtons";
import { PRO_PRICE, PRO_SALES } from "@/features/billing/proSales";
import { useBikeLimitStore } from "@/store/store";
import type { ChatPause, ShopperAnswer } from "../chat.types";

interface ShopperPauseActionsProps {
  pause: ChatPause;
  onResume: (threadId: string, answer: ShopperAnswer) => void;
  // Another run is being watched; nothing else may be sent.
  disabled: boolean;
}

export function ShopperPauseActions({ pause, onResume, disabled }: ShopperPauseActionsProps): ReactElement {
  const { t } = useTranslation();
  const { data: billing } = useBillingMe();
  const showPro = useBikeLimitStore((state) => state.show);
  const showKey = useBikeLimitStore((state) => state.showKey);

  if (pause.kind === "pro_offer") {
    return (
      <Stack gap={8} mt={12}>
        <Text fz={13} c="var(--color-text-dim)">
          {t("chat.pause.proOffer", { part: pause.part })}
        </Text>
        {PRO_SALES ? (
          <Box maw={360}>
            <ProPrimaryButton label={t("chat.limit.continueWithPro", { price: PRO_PRICE })} onClick={showPro} />
          </Box>
        ) : (
          billing?.can_redeem_key === true && (
            <Box maw={360}>
              <ProPrimaryButton label={t("billing.haveKey")} onClick={showKey} />
            </Box>
          )
        )}
      </Stack>
    );
  }

  return (
    <Stack gap={8} mt={12}>
      <Text fz={13} c="var(--color-text-dim)">
        {t("chat.pause.searchQuestion", { part: pause.part })}
      </Text>
      <Group gap={8}>
        <Button
          color="primary.6"
          c="textDark.6"
          radius={12}
          fw={600}
          leftSection={<Search size={16} />}
          styles={disabledButtonStyles}
          disabled={disabled}
          onClick={() => onResume(pause.thread_id, "search")}
        >
          {t("chat.pause.search")}
        </Button>
        <Button
          variant="outline"
          radius={12}
          styles={disabledButtonStyles}
          disabled={disabled}
          onClick={() => onResume(pause.thread_id, "decline")}
        >
          {t("chat.pause.decline")}
        </Button>
      </Group>
    </Stack>
  );
}
