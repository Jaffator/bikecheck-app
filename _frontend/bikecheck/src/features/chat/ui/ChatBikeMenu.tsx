// The bike a question is about, at the composer's bottom-left. One bike is no choice: a plain label.
import { useMemo, type CSSProperties, type ReactElement } from "react";
import { Group, Menu, Text, UnstyledButton } from "@mantine/core";
import { useTranslation } from "react-i18next";
import { Check, ChevronDown } from "lucide-react";
import { BikeIcon } from "@/assets/icons/bikecheck";
import type { Bike } from "@/features/bikes/bikes.types";
import { bikeTitle } from "@/features/bikes/bikeTitle";
import { useIsDesktop } from "@/layout/breakpoints";
import { chatBikeNames } from "../bikeNames";

const TRIGGER_STYLE: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: 6,
  height: 32,
  padding: "0 10px",
  minWidth: 0,
  borderRadius: 999,
  border: "1px solid var(--color-border-strong)",
  backgroundColor: "var(--color-surface-well)",
};

interface ChatBikeMenuProps {
  bikes: Bike[];
  // Null is all bikes.
  selected: number | null;
  onSelect: (bikeId: number | null) => void;
}

export function ChatBikeMenu({ bikes, selected, onSelect }: ChatBikeMenuProps): ReactElement {
  const { t } = useTranslation();
  const isDesktop = useIsDesktop();
  const names = useMemo(() => chatBikeNames(bikes, bikeTitle), [bikes]);
  const label = (bikeId: number | null): string =>
    bikeId === null ? t("service.allBikes") : (names.get(bikeId) ?? t("service.allBikes"));
  const face = (
    <>
      <BikeIcon width={16} height={10} style={{ color: "var(--mantine-color-primary-6)", flexShrink: 0 }} aria-hidden />
      <Text fz={13} c="text.6" truncate>
        {label(selected)}
      </Text>
    </>
  );
  if (bikes.length < 2) {
    return (
      <Group gap={6} wrap="nowrap" miw={0} style={{ ...TRIGGER_STYLE, border: 0, backgroundColor: "transparent" }}>
        {face}
      </Group>
    );
  }

  const options: (number | null)[] = [null, ...bikes.map((bike) => bike.id)];

  return (
    // Not portalled on the phone: a portalled list flickers in the Capacitor webview.
    <Menu position="top-start" radius="lg" withinPortal={isDesktop} zIndex={200}>
      <Menu.Target>
        <UnstyledButton aria-label={t("chat.bike")} className="hover-veil" style={TRIGGER_STYLE}>
          {face}
          <ChevronDown size={12} strokeWidth={2.2} color="var(--mantine-color-text-6)" style={{ flexShrink: 0 }} />
        </UnstyledButton>
      </Menu.Target>
      <Menu.Dropdown>
        {options.map((bikeId) => (
          <Menu.Item
            key={bikeId ?? "all"}
            py={10}
            c="text.6"
            rightSection={bikeId === selected ? <Check size={16} strokeWidth={2.5} /> : undefined}
            onClick={() => onSelect(bikeId)}
          >
            {label(bikeId)}
          </Menu.Item>
        ))}
      </Menu.Dropdown>
    </Menu>
  );
}
