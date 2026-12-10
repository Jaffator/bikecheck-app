// Where the payment itself is managed: Stripe's on the web, Google Play's in the Android app.
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { canWithdraw, proDayMonth } from "../proDates";
import { PRO_PLATFORM } from "../proSales";
import { useSimulatedStore } from "../useSimulatedStore";
import { LinkList, type ManageLink } from "./ManageParts";

const GOOGLE_PLAY_SUBSCRIPTIONS = "https://play.google.com/store/account/subscriptions";

// The app never mentions the web or Stripe on Android (#350).
export function PaymentLinks({ withdrawUntil }: { withdrawUntil: string | null }): ReactElement {
  const { t, i18n } = useTranslation();
  const simulate = useSimulatedStore();

  if (PRO_PLATFORM === "android") {
    const openPlay = (): void => void window.open(GOOGLE_PLAY_SUBSCRIPTIONS, "_blank");
    return <LinkList links={[{ label: t("billing.manage.googlePlay"), onClick: openPlay, external: true }]} />;
  }

  const links: ManageLink[] = [{ label: t("billing.manage.cardAndInvoices"), onClick: simulate, external: true }];
  if (canWithdraw(withdrawUntil)) {
    links.push({
      label: t("billing.manage.withdraw"),
      onClick: simulate,
      aside: t("billing.manage.withdrawUntil", { date: proDayMonth(withdrawUntil, i18n.language) }),
    });
  }
  return <LinkList links={links} />;
}
