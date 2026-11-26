// The Pro sheet's graphite card, standing still in Settings: what Pro the rider has and until when.
import type { ReactElement } from "react";
import { Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { proDate } from "../proDates";
import type { ProTarif } from "../tarifState";
import { FootFact } from "./ProCardFoot";

export function TarifCard({ tarif }: { tarif: ProTarif }): ReactElement {
  const { t } = useTranslation();
  const unpaid = tarif.kind === "paymentFailed";

  return (
    <div className={unpaid ? "pro-card pro-card--unpaid" : "pro-card"}>
      <div className="pro-card__turn">
        <div className="pro-card__face pro-card__face--front">
          <div className="pro-card__mark" aria-hidden />
          <Text className="pro-card__name" fz={16} lh="20px" fw={600}>
            {t("billing.proName")}
          </Text>
          <div className="pro-card__foot">
            <TarifFoot tarif={tarif} />
          </div>
        </div>
      </div>
    </div>
  );
}

function TarifFoot({ tarif }: { tarif: ProTarif }): ReactElement {
  const { t } = useTranslation();
  const dim = "var(--color-text-dim)";

  switch (tarif.kind) {
    case "renewing":
      return <FootFact label={t("billing.tarif.renewsOn")} labelColor={dim} value={proDate(tarif.renewsAt)} />;
    case "cancelled":
      return <FootFact label={t("billing.activeUntil")} labelColor={dim} value={proDate(tarif.endsAt)} />;
    case "key":
      return tarif.endsAt === null ? (
        <FootFact value={t("billing.tarif.noEndFromKey")} />
      ) : (
        <FootFact
          label={t("billing.activeUntil")}
          labelColor={dim}
          value={t("billing.tarif.fromKey", { date: proDate(tarif.endsAt) })}
        />
      );
    case "paymentFailed":
      return (
        <>
          <Text fz={15} lh="20px" fw={600} c="text.6">
            {t("billing.tarif.paymentFailed")}
          </Text>
          <Text className="tabular-nums" mt={2} fz={12} lh="16px" c={dim}>
            {t("billing.tarif.graceUntil", { date: proDate(tarif.graceEnd) })}
          </Text>
        </>
      );
  }
}
