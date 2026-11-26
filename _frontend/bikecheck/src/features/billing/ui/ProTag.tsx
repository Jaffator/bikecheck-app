import type { ReactElement } from "react";
import { Text } from "@mantine/core";

interface ProTagLook {
  fz: number;
  px: number;
  py: number;
  c: string;
  background: string;
}

const QUIET: ProTagLook = {
  fz: 13,
  px: 10,
  py: 3,
  c: "primary.5",
  background:
    "color-mix(in srgb, var(--mantine-color-primary-6) 15%, transparent)",
};

// On a filled primary button the gold tint would vanish, so it takes the button's dark text.
const ON_PRIMARY: ProTagLook = {
  fz: 12,
  px: 8,
  py: 2,
  c: "inherit",
  background: "color-mix(in srgb, currentColor 12%, transparent)",
};

// The quiet mark on whatever needs Pro. "Pro" is the plan's name, never translated.
export function ProTag({
  onPrimary = false,
}: {
  onPrimary?: boolean;
}): ReactElement {
  const { fz, px, py, c, background } = onPrimary ? ON_PRIMARY : QUIET;
  return (
    <Text
      component="span"
      fz={fz}
      fw={600}
      px={px}
      py={py}
      c={c}
      style={{
        borderRadius: 999,
        lineHeight: 1.4,
        backgroundColor: background,
      }}
    >
      Pro
    </Text>
  );
}
