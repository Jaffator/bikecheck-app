// /settings/pro: paid Pro's Manage page. Free has nothing to manage, so it goes back to Settings.
import { useEffect, type ReactElement } from "react";
import { Box, Group, Text } from "@mantine/core";
import { ChevronLeft } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, Navigate } from "react-router-dom";
import { useBillingMe } from "@/features/billing/billing.queries";
import { tarifState } from "@/features/billing/tarifState";
import { ProManage } from "@/features/billing/ui/ProManage";
import { useIsDesktop } from "@/layout/breakpoints";
import { useHeaderStore } from "@/store/store";

const PAGE_END_MARGIN = "calc(1.5rem + var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 10px)))";

export function ProManagePage(): ReactElement | null {
  const { t } = useTranslation();
  const { data: me } = useBillingMe();
  const isDesktop = useIsDesktop();
  useDesktopSettingsLink(isDesktop);

  if (!me) return null;
  const tarif = tarifState(me);
  if (tarif.kind === "free" || me.entitlement === null) return <Navigate to="/settings" replace />;

  return (
    <Box px={12} pt={12} mb={PAGE_END_MARGIN} maw={700} mx="auto">
      {isDesktop && (
        <Text component="h1" m={0} px="md" pb={24} fz={28} fw={700} lh={1.2} lts="var(--tracking-display)" c="text.6">
          {t("billing.proName")}
        </Text>
      )}
      <ProManage tarif={tarif} entitlement={me.entitlement} />
    </Box>
  );
}

// Desktop names where the page hangs instead of a back arrow; the phone keeps its arrow.
function useDesktopSettingsLink(isDesktop: boolean): void {
  const setTitleSlot = useHeaderStore((state) => state.setTitleSlot);
  const setBackHidden = useHeaderStore((state) => state.setBackHidden);

  useEffect(() => {
    if (!isDesktop) return;
    setTitleSlot(<SettingsLink />);
    setBackHidden(true);
    return () => {
      setTitleSlot(null);
      setBackHidden(false);
    };
  }, [isDesktop, setTitleSlot, setBackHidden]);
}

function SettingsLink(): ReactElement {
  const { t } = useTranslation();

  return (
    <Link to="/settings" className="flex min-h-[44px] items-center no-underline">
      <Group gap={6} wrap="nowrap" c="var(--color-text-dim)">
        <ChevronLeft size={16} aria-hidden />
        <Text fz={14} c="inherit">
          {t("page.settings")}
        </Text>
      </Group>
    </Link>
  );
}
