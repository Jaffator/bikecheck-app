// The Shopper's listings under its answer: the price range first, then one card per listing.
import type { ReactElement } from "react";
import { Anchor, Group, Stack, Text } from "@mantine/core";
import { ExternalLink } from "lucide-react";
import { useTranslation } from "react-i18next";
import { formatCost } from "@/utils/money";
import type { ChatListing } from "../chat.types";

interface PriceRange {
  currency: string;
  min: number;
  max: number;
}

export function ListingCards({ listings }: { listings: ChatListing[] }): ReactElement | null {
  const { t, i18n } = useTranslation();
  if (listings.length === 0) return null;

  // One range per currency: CZK and EUR listings are not compared.
  const ranges: PriceRange[] = [];
  for (const { currency, price } of listings) {
    const range = ranges.find((candidate) => candidate.currency === currency);
    if (range === undefined) ranges.push({ currency, min: price, max: price });
    else {
      range.min = Math.min(range.min, price);
      range.max = Math.max(range.max, price);
    }
  }
  const price = (amount: number, currency: string): string => formatCost(amount, currency, i18n.language);

  return (
    <Stack gap={8} mt={12}>
      <Text className="tabular-nums" fz={13} fw={500} c="text.6">
        {t("chat.listings.range", {
          count: listings.length,
          range: ranges
            .map((range) =>
              range.min === range.max
                ? price(range.min, range.currency)
                : `${price(range.min, range.currency)} – ${price(range.max, range.currency)}`,
            )
            .join(", "),
        })}
      </Text>
      {listings.map((listing) => (
        <Stack
          key={listing.link}
          gap={4}
          p="sm"
          style={{
            borderRadius: 16,
            border: "1px solid var(--color-border-subtle)",
            backgroundColor: "var(--mantine-color-cards-6)",
          }}
        >
          <Group justify="space-between" wrap="nowrap" align="flex-start" gap={12}>
            <Text fz={14} fw={600} c="text.6" style={{ minWidth: 0 }}>
              {listing.part}
            </Text>
            <Text className="tabular-nums" fz={14} fw={600} c="text.6" style={{ flexShrink: 0 }}>
              {price(listing.price, listing.currency)}
            </Text>
          </Group>
          <Text fz={13} c="var(--color-text-dim)">
            {[listing.condition, listing.location].filter((part) => part !== null && part !== "").join(" · ")}
          </Text>
          <Anchor
            href={listing.link}
            target="_blank"
            rel="noopener noreferrer"
            fz={13}
            c="primary.6"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              alignSelf: "flex-start",
            }}
          >
            {listing.source}
            <ExternalLink size={13} />
          </Anchor>
        </Stack>
      ))}
    </Stack>
  );
}
