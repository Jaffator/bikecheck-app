import { useTranslation } from "react-i18next";
import { useBikes } from "@/features/bikes/bikes.queries";
import { bikeTitle } from "@/features/bikes/bikeTitle";
import { type LockPreview, lockPreview } from "./lockPreview";

interface LockPreviewText {
  preview: LockPreview;
  // What happens once Pro ends, in one sentence or two.
  afterEnd: string;
}

export function useLockPreview(): LockPreviewText {
  const { t } = useTranslation();
  const { data: bikes = [] } = useBikes();
  const preview = lockPreview(bikes);
  const { keeper, locking } = preview;

  if (keeper === null) return { preview, afterEnd: t("billing.manage.afterEndLocks") };
  const bike = bikeTitle(keeper);
  return {
    preview,
    afterEnd: locking.length === 0 ? t("billing.manage.afterEndOnly", { bike }) : t("billing.manage.afterEndKeeps", { bike }),
  };
}
