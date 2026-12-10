import type { MouseEvent, ReactElement } from "react";
import { Button } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { useBikeLimitStore } from "@/store/store";

// Opens the Pro sheet; stops the tap there, since it sits on a card that opens the bike.
export function UnlockButton(): ReactElement {
  const { t } = useTranslation();
  const showPro = useBikeLimitStore((state) => state.show);

  return (
    <Button
      variant="outline"
      radius="md"
      onClick={(event: MouseEvent) => {
        event.stopPropagation();
        showPro();
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      {t("billing.locked.unlock")}
    </Button>
  );
}
