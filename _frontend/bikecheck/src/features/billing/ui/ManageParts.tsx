// The Manage page's building blocks: a labelled list of facts and a card of links.
import type { CSSProperties, ReactElement, ReactNode } from "react";
import { Box, Group, Stack, Text, UnstyledButton } from "@mantine/core";
import { ChevronRight, ExternalLink } from "lucide-react";

// The panel surface every card in the app stands on - docs/ui/card-surface.md.
const MANAGE_CARD_STYLE: CSSProperties = {
  borderRadius: 16,
  backgroundColor: "var(--mantine-color-cards-6)",
  boxShadow: "var(--elev-panel)",
};

const DIVIDER = "1px solid var(--color-border-subtle)";

export interface Fact {
  label: string;
  value: string;
}

export function FactList({ title, facts }: { title: string; facts: Fact[] }): ReactElement {
  return (
    <Stack gap={12}>
      <SectionLabel>{title}</SectionLabel>
      <Box component="dl" m={0} py={4} style={MANAGE_CARD_STYLE}>
        {facts.map((fact, index) => (
          <Group
            key={fact.label}
            justify="space-between"
            wrap="nowrap"
            gap="md"
            mih={44}
            px="md"
            style={index > 0 ? { borderTop: DIVIDER } : undefined}
          >
            <Text component="dt" fz={14} c="var(--color-text-dim)">
              {fact.label}
            </Text>
            <Text component="dd" m={0} className="tabular-nums" fz={14} fw={500} c="text.6" ta="right">
              {fact.value}
            </Text>
          </Group>
        ))}
      </Box>
    </Stack>
  );
}

export function SectionLabel({ children }: { children: ReactNode }): ReactElement {
  return (
    <Text fz={11} fw={400} tt="uppercase" lts="var(--tracking-label)" c="var(--color-text-dim)" px="md">
      {children}
    </Text>
  );
}

export interface ManageLink {
  label: string;
  onClick: () => void;
  // Leaving the app gets the outward arrow; a step inside it the chevron.
  external?: boolean;
  aside?: string;
}

export function LinkList({ links }: { links: ManageLink[] }): ReactElement {
  return (
    <Box py={4} style={MANAGE_CARD_STYLE}>
      {links.map((link, index) => (
        <UnstyledButton
          key={link.label}
          onClick={link.onClick}
          className="w-full"
          mih={48}
          px="md"
          style={index > 0 ? { borderTop: DIVIDER } : undefined}
        >
          <Group justify="space-between" wrap="nowrap" gap="md" mih={48}>
            <Text fw={600} fz={15} c="text.6">
              {link.label}
            </Text>
            <Group gap={10} wrap="nowrap">
              {link.aside !== undefined && (
                <Text className="tabular-nums" fz={13} c="var(--color-text-dim)" style={{ whiteSpace: "nowrap" }}>
                  {link.aside}
                </Text>
              )}
              {link.external ? (
                <ExternalLink size={18} color="var(--color-text-dim)" aria-hidden />
              ) : (
                <ChevronRight size={18} color="var(--color-text-dim)" aria-hidden />
              )}
            </Group>
          </Group>
        </UnstyledButton>
      ))}
    </Box>
  );
}

// A state the page announces or asks about: cancelled, a failed payment, the cancel question.
export function NoticeCard({ label, children }: { label?: string; children: ReactNode }): ReactElement {
  return (
    <Stack component="section" aria-label={label} gap="md" p={20} style={MANAGE_CARD_STYLE}>
      {children}
    </Stack>
  );
}

// An alert reads in red and is announced at once; a status waits its turn.
export function NoticeText({ title, body, tone }: { title: ReactNode; body: string; tone: "status" | "alert" }): ReactElement {
  return (
    <Stack gap={8} role={tone}>
      <Text
        component="h2"
        m={0}
        fz={20}
        fw={700}
        lh={1.25}
        lts="var(--tracking-title)"
        c={tone === "alert" ? "red.5" : "text.6"}
      >
        {title}
      </Text>
      <Text fz={14} lh={1.5} c="var(--color-text-dim)">
        {body}
      </Text>
    </Stack>
  );
}
