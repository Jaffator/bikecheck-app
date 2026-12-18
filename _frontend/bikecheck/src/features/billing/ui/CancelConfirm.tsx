// Asked before paid Pro is cancelled: when it ends, which bike stays and which lock.
import type { ReactElement } from "react";
import { Box, Button, Center, Group, Image, SimpleGrid, Stack, Text } from "@mantine/core";
import { Gauge } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ListedBike } from "@/features/bikes/bikes.types";
import { bikeTitle } from "@/features/bikes/bikeTitle";
import { proDate } from "../proDates";
import { useLockPreview } from "../useLockPreview";
import { NoticeCard, NoticeText } from "./ManageParts";

interface CancelConfirmProps {
  endsAt: string;
  pending: boolean;
  onCancel: () => void;
  onKeep: () => void;
}

export function CancelConfirm({ endsAt, pending, onCancel, onKeep }: CancelConfirmProps): ReactElement {
  const { t } = useTranslation();
  const { preview, afterEnd } = useLockPreview();
  const bikes = preview.keeper === null ? preview.locking : [preview.keeper, ...preview.locking];
  const heading = t("billing.manage.confirmTitle", { date: proDate(endsAt) });

  return (
    <NoticeCard label={heading}>
      <NoticeText tone="status" title={heading} body={`${t("billing.manage.confirmUntilThen")} ${afterEnd}`} />
      {bikes.length > 0 && (
        <SimpleGrid cols={3} spacing={8} verticalSpacing={12} maw={420}>
          {bikes.map((bike) => (
            <BikeFate key={bike.id} bike={bike} stays={bike === preview.keeper} />
          ))}
        </SimpleGrid>
      )}
      <Group gap={8}>
        <Button variant="outline" color="red.5" h={48} radius={8} fz={15} fw={600} style={{ flex: "1 1 160px" }} loading={pending} onClick={onCancel}>
          {t("billing.manage.cancel")}
        </Button>
        <Button variant="outline" h={48} radius={8} fz={15} fw={600} style={{ flex: "1 1 160px" }} disabled={pending} onClick={onKeep}>
          {t("billing.manage.keep")}
        </Button>
      </Group>
    </NoticeCard>
  );
}

// A locked bike is shown greyed, as the garage will show it.
function BikeFate({ bike, stays }: { bike: ListedBike; stays: boolean }): ReactElement {
  const { t } = useTranslation();

  return (
    <Stack gap={6}>
      <Box
        h={62}
        style={{ borderRadius: 10, overflow: "hidden", filter: stays ? undefined : "grayscale(1) brightness(.5)" }}
      >
        {bike.image_url ? (
          <Image src={bike.image_url} alt={bikeTitle(bike)} w="100%" h="100%" fit="cover" loading="lazy" bg="#FFFFFF" style={{ objectPosition: "bottom" }} />
        ) : (
          <Center h="100%" bg="cards.7" aria-label={bikeTitle(bike)} role="img">
            <Gauge size={18} color="var(--mantine-color-text-9)" />
          </Center>
        )}
      </Box>
      <Text fz={12} fw={500} c={stays ? "text.6" : "var(--color-text-dim)"}>
        {stays ? t("billing.manage.stays") : t("billing.manage.locks")}
      </Text>
    </Stack>
  );
}
