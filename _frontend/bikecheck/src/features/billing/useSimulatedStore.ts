import { notifications } from "@mantine/notifications";
import { useTranslation } from "react-i18next";

// Card, invoices and withdrawal belong to Stripe's portal, which the Stripe branch (#356) wires in.
export function useSimulatedStore(): () => void {
  const { t } = useTranslation();
  return () => {
    if (import.meta.env.DEV) notifications.show({ message: t("billing.manage.simulated") });
  };
}
