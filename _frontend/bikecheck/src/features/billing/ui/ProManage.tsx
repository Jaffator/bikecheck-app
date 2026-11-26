// The Manage page's content: the Pro card, then what can be read and done in its state.
import { useState, type ReactElement } from "react";
import { Button, Stack, Text } from "@mantine/core";
import { notifications } from "@mantine/notifications";
import { CircleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useChangePaidPro } from "../billing.queries";
import type { BillingMe, PaidProChange } from "../billing.types";
import { proDate, proLongDate } from "../proDates";
import { PRO_PLATFORM, PRO_PRICE, PRO_SALES } from "../proSales";
import type { ProTarif } from "../tarifState";
import { useLockPreview } from "../useLockPreview";
import { useSimulatedStore } from "../useSimulatedStore";
import { CancelConfirm } from "./CancelConfirm";
import { type Fact, FactList, NoticeCard, NoticeText, SectionLabel } from "./ManageParts";
import { PaymentLinks } from "./PaymentLinks";
import { TarifCard } from "./TarifCard";
import "./proSheet.css";

type Entitlement = NonNullable<BillingMe["entitlement"]>;

interface ProManageProps {
  tarif: ProTarif;
  entitlement: Entitlement;
}

export function ProManage({ tarif, entitlement }: ProManageProps): ReactElement {
  return (
    <Stack gap={20} className="pro-manage">
      <TarifCard tarif={tarif} />
      <ManageBody tarif={tarif} entitlement={entitlement} />
    </Stack>
  );
}

function ManageBody({ tarif, entitlement }: ProManageProps): ReactElement {
  const [asking, setAsking] = useState(false);
  const change = useChangePaidPro();
  const { t } = useTranslation();

  const changePlan = (what: PaidProChange): void =>
    change.mutate(what, {
      onSuccess: () => setAsking(false),
      onError: () => notifications.show({ color: "red.5", message: t("billing.manage.changeFailed") }),
    });

  switch (tarif.kind) {
    case "renewing":
      return asking ? (
        <CancelConfirm
          endsAt={tarif.renewsAt}
          pending={change.isPending}
          onCancel={() => changePlan("cancel")}
          onKeep={() => setAsking(false)}
        />
      ) : (
        <Running renewsAt={tarif.renewsAt} entitlement={entitlement} onAsk={() => setAsking(true)} />
      );
    case "cancelled":
      return <Cancelled endsAt={tarif.endsAt} pending={change.isPending} onResume={() => changePlan("resume")} />;
    case "paymentFailed":
      return <PaymentFailed graceEnd={tarif.graceEnd} entitlement={entitlement} />;
    case "key":
      return <KeyPro endsAt={tarif.endsAt} startedAt={entitlement.started_at} />;
  }
}

function Running({ renewsAt, entitlement, onAsk }: { renewsAt: string; entitlement: Entitlement; onAsk: () => void }): ReactElement {
  const { t, i18n } = useTranslation();
  const language = i18n.language;
  const facts: Fact[] = [
    ...priceFact(t),
    { label: t("billing.rowNextPayment"), value: proLongDate(renewsAt, language) },
    { label: t("billing.manage.bought"), value: boughtValue(entitlement, language, t) },
  ];

  return (
    <Stack gap={20}>
      <FactList title={t("billing.manage.subscription")} facts={facts} />
      <Stack gap={12}>
        <SectionLabel>{t("billing.manage.payments")}</SectionLabel>
        <PaymentLinks withdrawUntil={entitlement.withdraw_until} />
      </Stack>
      <Stack gap={12} px="md" pt={4} align="flex-start">
        <Text fz={13} lh={1.5} c="var(--color-text-dim)">
          {t("billing.manage.cancelNote")}
        </Text>
        <Button variant="outline" color="red.5" h={48} px={20} radius={8} fz={15} fw={600} onClick={onAsk}>
          {t("billing.manage.cancel")}
        </Button>
      </Stack>
    </Stack>
  );
}

function Cancelled({ endsAt, pending, onResume }: { endsAt: string; pending: boolean; onResume: () => void }): ReactElement {
  const { t } = useTranslation();
  const { afterEnd } = useLockPreview();

  return (
    <Stack gap={20}>
      <NoticeCard>
        <NoticeText
          tone="status"
          title={t("billing.manage.cancelledTitle")}
          body={`${t("billing.manage.cancelledBody", { date: proDate(endsAt) })} ${afterEnd}`}
        />
        <PrimaryAction label={t("billing.tarif.resume")} loading={pending} onClick={onResume} />
      </NoticeCard>
      <PaymentLinks withdrawUntil={null} />
    </Stack>
  );
}

function PaymentFailed({ graceEnd, entitlement }: { graceEnd: string; entitlement: Entitlement }): ReactElement {
  const { t } = useTranslation();
  const simulate = useSimulatedStore();
  const dueOn = proDate(entitlement.period_end ?? graceEnd);
  const facts: Fact[] = [
    ...priceFact(t),
    { label: t("billing.unpaid"), value: PRO_SALES ? t("billing.manage.unpaidValue", { price: PRO_PRICE, date: dueOn }) : dueOn },
  ];

  return (
    <Stack gap={20}>
      <NoticeCard>
        <NoticeText
          tone="alert"
          title={
            <span className="flex items-center gap-2">
              <CircleAlert size={20} aria-hidden />
              {t("billing.manage.failedTitle")}
            </span>
          }
          body={t("billing.manage.failedBody", { date: proDate(graceEnd) })}
        />
        {/* Google Play takes the card itself, from the row below. */}
        {PRO_PLATFORM === "web" && <PrimaryAction label={t("billing.tarif.updateCard")} onClick={simulate} />}
      </NoticeCard>
      <FactList title={t("billing.manage.subscription")} facts={facts} />
      <PaymentLinks withdrawUntil={null} />
    </Stack>
  );
}

function KeyPro({ endsAt, startedAt }: { endsAt: string | null; startedAt: string }): ReactElement {
  const { t, i18n } = useTranslation();
  const facts: Fact[] = [
    { label: t("billing.manage.unlocked"), value: proLongDate(startedAt, i18n.language) },
    { label: t("billing.rowPrice"), value: t("billing.rowPriceValue") },
    { label: t("billing.manage.end"), value: endsAt === null ? t("billing.manage.noEnd") : proLongDate(endsAt, i18n.language) },
  ];

  return (
    <Stack gap={20}>
      <FactList title={t("billing.manage.fromKey")} facts={facts} />
      <Text px="md" fz={13} lh={1.5} c="var(--color-text-dim)">
        {endsAt === null ? t("billing.manage.keyNoteNoEnd") : t("billing.manage.keyNote")}
      </Text>
    </Stack>
  );
}

function PrimaryAction({ label, loading = false, onClick }: { label: string; loading?: boolean; onClick: () => void }): ReactElement {
  return (
    <Button color="primary.6" c="textDark.6" h={48} px={20} radius={8} fz={15} fw={600} loading={loading} onClick={onClick} style={{ alignSelf: "flex-start" }}>
      {label}
    </Button>
  );
}

// The price shows only where Pro is sold.
function priceFact(t: (key: string) => string): Fact[] {
  return PRO_SALES ? [{ label: t("billing.rowPrice"), value: `${PRO_PRICE} ${t("billing.perMonth")}` }] : [];
}

// "na webu, 25. listopadu 2026"; on Android the web is not named (#350).
function boughtValue(entitlement: Entitlement, language: string, t: (key: string) => string): string {
  const date = proLongDate(entitlement.started_at, language);
  if (entitlement.source === "google_play") return `${t("billing.manage.boughtGooglePlay")}, ${date}`;
  return PRO_PLATFORM === "android" ? date : `${t("billing.manage.boughtWeb")}, ${date}`;
}
