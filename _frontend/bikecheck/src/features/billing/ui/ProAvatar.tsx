// The rider's own avatar; with Pro it wears a gold ring and a graphite PRO plate (AvatarStitek).
import type { CSSProperties, ReactElement } from "react";
import { Avatar, Box } from "@mantine/core";
import { useHasPro } from "../useHasPro";

// From 60 px up the avatar takes the large look, as on the canvas.
const LARGE_FROM = 60;

const SMALL_TONE = { bg: "var(--mantine-color-cards-5)", ink: "var(--mantine-color-text-6)" };
const LARGE_TONE = {
  bg: "color-mix(in srgb, var(--mantine-color-primary-5) 50%, transparent)",
  ink: "var(--mantine-color-primary-3)",
};

const SMALL_PLATE = { height: 14, padding: 5, radius: 4, fontSize: 9, bottom: -7 };
const LARGE_PLATE = { height: 22, padding: 8, radius: 6, fontSize: 12, bottom: -10 };

interface ProAvatarProps {
  src?: string | null;
  name?: string | null;
  size: number;
  // What the avatar stands on: the plate is cut out of it where it crosses the ring.
  ground: string;
}

export function ProAvatar({ src, name, size, ground }: ProAvatarProps): ReactElement {
  const pro = useHasPro();
  const large = size >= LARGE_FROM;
  const tone = large ? LARGE_TONE : SMALL_TONE;
  const style = {
    "--avatar-bg": tone.bg,
    "--avatar-color": tone.ink,
    // An outline, so the gap is the ground itself, whatever is under it.
    outline: pro ? "1.5px solid var(--mantine-color-primary-6)" : undefined,
    outlineOffset: pro ? 2 : undefined,
  } as CSSProperties;

  return (
    <Box pos="relative" w={size} h={size} style={{ flex: "none" }}>
      {/* name drives the initials fallback when the user has no picture */}
      <Avatar src={src} name={name ?? undefined} radius="xl" size={size} style={style} />
      {pro && <ProPlate large={large} ground={ground} />}
    </Box>
  );
}

// Decorative: the row or button around it says Pro in words.
function ProPlate({ large, ground }: { large: boolean; ground: string }): ReactElement {
  const plate = large ? LARGE_PLATE : SMALL_PLATE;
  return (
    <Box
      component="span"
      aria-hidden
      style={{
        position: "absolute",
        left: "50%",
        bottom: plate.bottom,
        transform: "translateX(-50%)",
        display: "inline-flex",
        alignItems: "center",
        height: plate.height,
        padding: `0 ${String(plate.padding)}px`,
        borderRadius: plate.radius,
        background: "var(--pro-metal)",
        boxShadow: `inset 0 0 0 1px rgba(255, 255, 255, 0.2), inset 0 1px 0 0 rgba(255, 255, 255, 0.42), 0 0 0 2px ${ground}`,
        fontSize: plate.fontSize,
        fontWeight: 700,
        letterSpacing: "var(--tracking-label)",
        lineHeight: 1,
        color: "var(--mantine-color-primary-4)",
      }}
    >
      PRO
    </Box>
  );
}
