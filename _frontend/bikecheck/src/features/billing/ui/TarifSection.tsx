// Settings' Tarif: Free with the way to Pro, or the Pro card with what can be done with it.
import type { ReactElement } from "react";
import { Group, Stack, Text, UnstyledButton } from "@mantine/core";
import { ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useBikeLimitStore } from "@/store/store";
import { useBillingMe } from "../billing.queries";
import { PRO_PRICE, PRO_SALES } from "../proSales";
import { tarifState } from "../tarifState";
import { TarifCard } from "./TarifCard";
import { TarifRows } from "./TarifRows";
import "./proSheet.css";

export function TarifSection(): ReactElement | null {
  const { t } = useTranslation();
  const { data: me } = useBillingMe();

  // Nothing until the plan is known, so a Pro rider never sees Free flash by.
  if (!me) return null;
  const tarif = tarifState(me);

  return (
    <>
      <Text className="tabular-nums" fz={11} fw={400} tt="uppercase" lts="var(--tracking-label)" c="var(--color-text-dim)" px="md">
        {t("billing.tarif.section")}
      </Text>
      {tarif.kind === "free" ? (
        <FreeTarif />
      ) : (
        <div className="pro-tarif m-3">
          <TarifCard tarif={tarif} />
          <TarifRows tarif={tarif} />
        </div>
      )}
    </>
  );
}

function FreeTarif(): ReactElement {
  const { t } = useTranslation();
  const showPro = useBikeLimitStore((state) => state.show);

  return (
    <Stack
      component="section"
      gap="md"
      className="m-3"
      p="md"
      style={{ borderRadius: 16, backgroundColor: "var(--mantine-color-cards-6)", boxShadow: "var(--elev-panel)" }}
    >
      <Text fz={16} fw={600} c="text.6">
        {t("billing.tarif.free")}
      </Text>
      {/* Not only at the bike limit: here the rider finds Pro, and their Key, any time. */}
      <UnstyledButton
        onClick={showPro}
        mih={48}
        mx={-4}
        mb={-4}
        px={14}
        style={{
          borderRadius: 10,
          backgroundColor: "color-mix(in srgb, var(--mantine-color-primary-6) 15%, transparent)",
          color: "var(--mantine-color-primary-4)",
        }}
      >
        <Group justify="space-between" wrap="nowrap" mih={48}>
          <Text fz={15} fw={600} c="inherit">
            {PRO_SALES ? t("billing.tarif.goPro") : t("billing.proName")}
          </Text>
          <Group gap={6} wrap="nowrap">
            {PRO_SALES && (
              <Text className="tabular-nums" fz={13} fw={500} c="inherit">
                {`${PRO_PRICE} ${t("billing.perMonth")}`}
              </Text>
            )}
            <ChevronRight size={18} />
          </Group>
        </Group>
      </UnstyledButton>
    </Stack>
  );
}
