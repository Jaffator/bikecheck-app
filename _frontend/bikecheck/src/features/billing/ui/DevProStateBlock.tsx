// Development only: puts the account into any Pro state, so every board can be seen without Stripe.
import { useState, type ReactElement } from "react";
import { Select, Stack, Text } from "@mantine/core";
import { useTranslation } from "react-i18next";
import {
  dropdownProps,
  inputStyles,
} from "@/features/add_bike_page/formStyles";
import { useBillingMe, useSetDevProState } from "../billing.queries";
import type { DevProState } from "../billing.types";
import {
  DEV_AI_QUESTIONS,
  DEV_PRO_STATES,
  devProStateOf,
} from "../devProState";

export function DevProStateBlock(): ReactElement | null {
  const { t } = useTranslation();
  const { data: me } = useBillingMe();
  const setState = useSetDevProState();
  // The server counts no AI questions yet, so the last choice is kept here.
  const [aiQuestions, setAiQuestions] = useState<string | null>(null);

  if (!me) return null;

  return (
    <Stack
      gap="sm"
      className="m-3"
      p="md"
      style={{
        backgroundColor: "var(--color-surface-well)",
        border: "1px dashed var(--color-border-strong)",
        borderRadius: 16,
      }}
    >
      <Text
        fz={11}
        fw={400}
        tt="uppercase"
        lts="var(--tracking-label)"
        c="var(--color-text-dim)"
      >
        {t("billing.dev.title")}
      </Text>
      <Select
        label={t("billing.dev.state")}
        value={devProStateOf(me)}
        // The list holds only switch states, so the value is one of them.
        onChange={(next) =>
          next !== null && setState.mutate({ state: next as DevProState })
        }
        data={DEV_PRO_STATES.map((state) => ({
          value: state,
          label: t(`billing.dev.states.${state}`),
        }))}
        allowDeselect={false}
        disabled={setState.isPending}
        radius="md"
        styles={inputStyles}
        comboboxProps={dropdownProps}
      />
      <Select
        label={t("billing.dev.aiQuestions")}
        value={aiQuestions ?? String(me.ai_questions_used)}
        onChange={(next) => {
          if (next === null) return;
          setAiQuestions(next);
          setState.mutate({
            ai_questions_used: Number(
              next,
            ) as (typeof DEV_AI_QUESTIONS)[number],
          });
        }}
        data={DEV_AI_QUESTIONS.map((count) => String(count))}
        allowDeselect={false}
        disabled={setState.isPending}
        radius="md"
        styles={inputStyles}
        comboboxProps={dropdownProps}
      />
    </Stack>
  );
}
