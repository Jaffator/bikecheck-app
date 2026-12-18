// The garage card's poster: the model set large over the bike's photo, the maker above it. A bike
// on white rides over its name; any other photo fills the stage with the name on top of it. One too
// wide for that stays whole, and the room above it is frosted glass in the photo's own colours.
import { useState, type CSSProperties, type ReactElement, type ReactNode } from "react";
import { Gauge } from "lucide-react";
import { CROP_ASPECT } from "@/features/add_bike_page/photoCrop";
import type { PhotoTone } from "@/features/bikes/bikes.types";
import { posterName } from "@/features/bikes/posterName";

interface BikePosterProps {
  imageUrl: string | null;
  // Null while it is being read; the photo waits for it, so its layout never jumps.
  tone: PhotoTone | null;
  // Empty when the bike is named by its maker alone.
  maker: string;
  model: string;
  // Greys out a Locked Bike, so it reads as kept but out of use.
  dimmed: boolean;
  // The bike's condition, in the top right corner.
  children: ReactNode;
}

const LIGHT_STAGE = "#f4f3f1";
const DARK_STAGE =
  "radial-gradient(120% 95% at 50% 30%, var(--mantine-color-cards-5) 0%, var(--mantine-color-cards-6) 70%)";
const DARK_INK = "rgba(26, 25, 24, 0.92)";
const DARK_INK_DIM = "rgba(26, 25, 24, 0.66)";
const LIGHT_INK = "#f2f1ef";
const LIGHT_INK_DIM = "rgba(242, 241, 239, 0.85)";

const DIMMED_FILTER = "grayscale(1) brightness(0.3)";

// Only behind the text, and gone before the bike begins.
const SCRIM =
  "linear-gradient(to bottom, rgba(10, 10, 11, 0.38) 0%, rgba(10, 10, 11, 0.34) 40%, rgba(10, 10, 11, 0.18) 70%, " +
  "rgba(10, 10, 11, 0.05) 90%, transparent 100%)";

// A white photo this much wider than the stage is laid in whole; the stage continues its white.
const WIDE_WHITE_FROM = CROP_ASPECT + 0.05;
// A scene this wide, as every photo cut 2:1 is, would lose its wheels to the stage.
const WIDE_SCENE_FROM = 1.8;
// The photo rises out of the glass instead of starting with an edge.
const GLASS_FADE =
  "linear-gradient(to bottom, transparent 0%, rgba(0, 0, 0, 0.2) 3%, rgba(0, 0, 0, 0.55) 8%, rgba(0, 0, 0, 0.88) 13%, #000 18%)";

export function BikePoster({ imageUrl, tone, maker, model, dimmed, children }: BikePosterProps): ReactElement {
  const [loaded, setLoaded] = useState<{ url: string; aspect: number } | null>(null);
  const aspect = loaded !== null && loaded.url === imageUrl ? loaded.aspect : null;
  const onWhite = imageUrl !== null && tone === "white";
  // A Locked Bike is darkened whole, so its name is light on any photo.
  const lightInk = !onWhite || dimmed;
  const { size, lines } = posterName(model);
  const glass = imageUrl !== null && tone === "scene" && aspect !== null && aspect >= WIDE_SCENE_FROM;

  return (
    <div
      style={{
        position: "relative",
        aspectRatio: CROP_ASPECT,
        overflow: "hidden",
        containerType: "inline-size",
        backgroundColor: "var(--mantine-color-cards-6)",
      }}
    >
      <div
        className="bike-poster-photo"
        style={{
          position: "absolute",
          inset: 0,
          // Keeps the white photo's blending inside the stage.
          isolation: "isolate",
          background: onWhite ? LIGHT_STAGE : DARK_STAGE,
          filter: dimmed ? DIMMED_FILTER : undefined,
        }}
      >
        {imageUrl === null ? (
          <div className="flex h-full items-center justify-center" style={{ paddingTop: "22%" }}>
            <Gauge size={32} color="var(--mantine-color-text-9)" />
          </div>
        ) : (
          <>
            {/* Under the bike on white, so the bike rides over it. */}
            {onWhite && !dimmed && <ModelName model={model} size={size} lines={lines} color={DARK_INK} />}
            {glass && <Glass imageUrl={imageUrl} aspect={aspect} />}
            <img
              src={imageUrl}
              alt={[maker, model].filter(Boolean).join(" ")}
              loading="lazy"
              onLoad={({ currentTarget }) =>
                setLoaded({ url: imageUrl, aspect: currentTarget.naturalWidth / currentTarget.naturalHeight })
              }
              style={photoStyle(tone, aspect)}
            />
          </>
        )}
      </div>

      {lightInk && imageUrl !== null && (
        <div aria-hidden style={{ position: "absolute", inset: "0 0 auto", height: "62%", background: SCRIM }} />
      )}
      {lightInk && <ModelName model={model} size={size} lines={lines} color={LIGHT_INK} />}

      <div
        className="flex items-center justify-between gap-3"
        style={{ position: "absolute", top: "1rem", left: "1.125rem", right: "1rem", minHeight: 26 }}
      >
        <span
          className="truncate"
          style={{ fontSize: 13, fontWeight: 600, color: lightInk ? LIGHT_INK_DIM : DARK_INK_DIM }}
        >
          {maker}
        </span>
        <div style={{ flexShrink: 0 }}>{children}</div>
      </div>
    </div>
  );
}

function photoStyle(tone: PhotoTone | null, aspect: number | null): CSSProperties {
  const base: CSSProperties = { position: "absolute", left: 0, bottom: 0, width: "100%" };
  if (tone === null || aspect === null) return { ...base, height: "100%", opacity: 0 };
  // Multiplied into the light stage, white disappears and only the bike is left.
  const mixBlendMode = tone === "white" ? "multiply" : undefined;
  if (tone === "white" && aspect >= WIDE_WHITE_FROM) return { ...base, height: "auto", bottom: "4%", mixBlendMode };
  if (tone === "scene" && aspect >= WIDE_SCENE_FROM) {
    return { ...base, height: "auto", maskImage: GLASS_FADE, WebkitMaskImage: GLASS_FADE };
  }
  return { ...base, height: "100%", objectFit: "cover", objectPosition: "bottom", mixBlendMode };
}

// The photo and its reflection above it, so the colours run on through the seam, behind frosted glass.
function Glass({ imageUrl, aspect }: { imageUrl: string; aspect: number }): ReactElement {
  const height = `calc(100cqi / ${aspect.toFixed(4)})`;
  const copy: CSSProperties = { position: "absolute", left: 0, width: "100%", height };
  return (
    <div aria-hidden style={{ position: "absolute", inset: 0 }}>
      {/* Scaled past the stage, so the blur never thins out at its edges. */}
      <div style={{ position: "absolute", inset: 0, filter: "blur(7cqi) saturate(1.25)", transform: "scale(1.25)" }}>
        <img src={imageUrl} alt="" style={{ ...copy, bottom: 0 }} />
        <img src={imageUrl} alt="" style={{ ...copy, bottom: height, transform: "scaleY(-1)" }} />
      </div>
      {/* The sheen of the pane: light catches its top edge. */}
      <div
        style={{
          position: "absolute",
          inset: 0,
          background: "linear-gradient(to bottom, rgba(255, 255, 255, 0.1) 0%, rgba(255, 255, 255, 0.04) 40%, transparent 60%)",
          boxShadow: "inset 0 1px 0 rgba(255, 255, 255, 0.16)",
        }}
      />
    </div>
  );
}

// In cqi: a name set larger than this ends well before the badge.
const SHORT_NAME_FROM = 14.5;

interface ModelNameProps {
  model: string;
  size: number;
  lines: 1 | 2;
  color: string;
}

function ModelName({ model, size, lines, color }: ModelNameProps): ReactElement {
  return (
    <span
      style={{
        position: "absolute",
        // Close under the maker, clear of the bike; a name long enough to reach the badge keeps below it.
        top: lines === 1 && size > SHORT_NAME_FROM ? "calc(1rem + 13px)" : "calc(1rem + 20px)",
        left: "1rem",
        right: "0.75rem",
        fontSize: `${size.toFixed(2)}cqi`,
        // Room for a descender under the last line.
        lineHeight: lines === 1 ? 1.15 : 1.02,
        fontWeight: 700,
        letterSpacing: "var(--tracking-poster)",
        textWrap: "balance",
        whiteSpace: lines === 1 ? "nowrap" : undefined,
        color,
      }}
    >
      {model}
    </span>
  );
}
