import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { latestChoicesId, nearestLimitIndex, wearBarFill } from "./answerCards.ts";
import type { ChatCard, ChatMessage, ChatWearItem } from "./chat.types.ts";

const ITEM: ChatWearItem = {
  bike_id: 1,
  bike: "Canyon Strive",
  component_type: "Chain",
  component_desc: "Shimano XT",
  action_name: "Replace",
  axis: "km",
  current: 560,
  interval: 800,
  percentage: 70,
  level: "good",
};

const CHOICES: ChatCard = { type: "choices", options: ["Citlivější chod", "Nižší hmotnost"] };

function message(id: number, role: ChatMessage["role"], cards?: ChatCard[]): ChatMessage {
  return {
    id,
    conversation_id: 1,
    role,
    content: "",
    bike_id: null,
    created_at: "2026-12-15T10:00:00.000Z",
    status: "done",
    ...(cards === undefined ? {} : { cards }),
  };
}

describe("nearestLimitIndex", () => {
  it("picks the item with the highest percentage", () => {
    const items = [ITEM, { ...ITEM, percentage: 132 }, { ...ITEM, percentage: 16 }];
    assert.equal(nearestLimitIndex(items), 1);
  });
  it("keeps the first of a tie", () => {
    assert.equal(nearestLimitIndex([ITEM, ITEM]), 0);
  });
});

describe("wearBarFill", () => {
  it("is the share of the interval, capped at full", () => {
    assert.equal(wearBarFill(70), 0.7);
    assert.equal(wearBarFill(132), 1);
    assert.equal(wearBarFill(-5), 0);
  });
});

describe("latestChoicesId", () => {
  it("shows the choices of the last answer", () => {
    const messages = [message(1, "user"), message(2, "assistant", [CHOICES])];
    assert.equal(latestChoicesId(messages, false), 2);
  });
  it("hides them once the next question is sent", () => {
    const messages = [message(1, "user"), message(2, "assistant", [CHOICES]), message(3, "user")];
    assert.equal(latestChoicesId(messages, false), null);
    assert.equal(latestChoicesId(messages.slice(0, 2), true), null);
  });
  it("is null when the last answer has no choices", () => {
    const messages = [message(2, "assistant", [CHOICES]), message(3, "user"), message(4, "assistant")];
    assert.equal(latestChoicesId(messages, false), null);
  });
  it("is null for an answer that is not done", () => {
    const running = { ...message(2, "assistant", [CHOICES]), status: "running" as const };
    assert.equal(latestChoicesId([running], false), null);
  });
});
