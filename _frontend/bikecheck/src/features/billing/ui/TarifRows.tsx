// What stands beside the Pro card: the facts of the plan and what can be done with it.
import type { CSSProperties, ReactElement } from "react";
import { Box, Group, Text, UnstyledButton } from "@mantine/core";
import { ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useIsDesktop } from "@/layout/breakpoints";
import { useBikeLimitStore } from "@/store/store";
import { proDate, proDayMonth } from "../proDates";
import { PRO_MANAGE_PATH } from "../proManage";
import { PRO_PRICE, PRO_SALES } from "../proSales";
import type { ProTarif } from "../tarifState";
import { ProPrimaryButton } from "./ProButtons";

// The panel surface every card in the app stands on - docs/ui/card-surface.md.
const CARD_STYLE: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  justifyContent: "center",
  padding: "10px 0",
  borderRadius: 16,
  backgroundColor: "var(--mantine-color-cards-6)",
  boxShadow: "var(--elev-panel)",
};

export function TarifRows({ tarif }: { tarif: ProTarif }): ReactElement {
  return (
    <Box component="section" style={CARD_STYLE}>
      <TarifRowsBody tarif={tarif} />
    </Box>
  );
}

function TarifRowsBody({ tarif }: { tarif: ProTarif }): ReactElement {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const showPro = useBikeLimitStore((state) => state.show);
  const manage = (): void => void navigate(PRO_MANAGE_PATH);

  switch (tarif.kind) {
    case "renewing":
      return (
        <>
          <NextPayment date={tarif.renewsAt} />
          <LinkRow label={t("billing.tarif.manageAndCancel")} onClick={manage} />
        </>
      );
    case "cancelled":
      // Resuming is one tap on the Manage page, which says what it brings back.
      return (
        <>
          <ActionBlock label={t("billing.tarif.resume")} onClick={manage} />
          <LinkRow label={t("billing.tarif.manage")} onClick={manage} divided />
        </>
      );
    case "paymentFailed":
      return (
        <>
          <ActionBlock label={t("billing.tarif.updateCard")} onClick={manage} />
          <LinkRow label={t("billing.tarif.manage")} onClick={manage} divided />
        </>
      );
    case "key":
      return (
        <>
          <FactRow
            label={t("billing.tarif.unlockedByKey")}
            value={
              tarif.endsAt === null
                ? t("billing.tarif.keyFreeNoEnd")
                : t("billing.tarif.keyFreeUntil", { date: proDate(tarif.endsAt) })
            }
          />
          {PRO_SALES && tarif.endsSoon && <ActionBlock label={t("billing.continueWithPro")} onClick={showPro} />}
        </>
      );
  }
}

// The price shows only where Pro is sold; the desktop gives it a row of its own.
function NextPayment({ date }: { date: string }): ReactElement {
  const { t, i18n } = useTranslation();
  const isDesktop = useIsDesktop();
  const day = proDayMonth(date, i18n.language);

  if (isDesktop || !PRO_SALES) {
    return (
      <>
        {PRO_SALES && <FactRow label={t("billing.proName")} value={`${PRO_PRICE} ${t("billing.perMonth")}`} />}
        <FactRow label={t("billing.rowNextPayment")} value={day} />
      </>
    );
  }
  return (
    <FactRow
      label={t("billing.rowNextPayment")}
      value={t("billing.tarif.nextPaymentValue", { price: PRO_PRICE, date: day })}
    />
  );
}

function FactRow({ label, value }: { label: string; value: string }): ReactElement {
  return (
    <Group justify="space-between" wrap="nowrap" mih={44} px="md">
      <Text fw={600} fz={15} c="text.6">
        {label}
      </Text>
      <Text className="tabular-nums" fz={13} c="var(--color-text-dim)" ta="right">
        {value}
      </Text>
    </Group>
  );
}

interface ActionProps {
  label: string;
  onClick: () => void;
}

function LinkRow({ label, onClick, divided = false }: ActionProps & { divided?: boolean }): ReactElement {
  return (
    <UnstyledButton
      onClick={onClick}
      className="w-full"
      mih={44}
      px="md"
      style={divided ? { borderTop: "1px solid var(--color-border-subtle)" } : undefined}
    >
      <Group justify="space-between" wrap="nowrap" mih={44}>
        <Text fw={600} fz={15} c="text.6">
          {label}
        </Text>
        <ChevronRight size={18} color="var(--color-text-dim)" />
      </Group>
    </UnstyledButton>
  );
}

function ActionBlock({ label, onClick }: ActionProps): ReactElement {
  return (
    <Box px="md" pt={6} pb={10}>
      <ProPrimaryButton label={label} onClick={onClick} />
    </Box>
  );
}
