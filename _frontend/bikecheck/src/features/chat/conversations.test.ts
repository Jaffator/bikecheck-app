import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { conversationDay, currentConversationId, lastQuestionBike, lockingRun, upsertConversation } from "./conversations.ts";
import type { ChatMessage } from "./chat.types.ts";

const LIST = [
  { id: 7, title: "Řetězy", updated_at: "2026-12-15T10:00:00.000Z" },
  { id: 3, title: null, updated_at: "2026-12-14T10:00:00.000Z" },
];
const NOW = "2026-12-15T12:00:00.000Z";

describe("currentConversationId", () => {
  it("opens the last conversation when nothing is picked", () => {
    assert.equal(currentConversationId(null, LIST), 7);
  });
  it("is the empty state with no conversations or a new one", () => {
    assert.equal(currentConversationId(null, []), null);
    assert.equal(currentConversationId(null, undefined), null);
    assert.equal(currentConversationId("new", LIST), null);
  });
  it("keeps the picked one", () => {
    assert.equal(currentConversationId(3, LIST), 3);
  });
});

describe("upsertConversation", () => {
  it("adds a new conversation first, untitled", () => {
    const next = upsertConversation(LIST, { conversation_id: 9, title: null }, NOW);
    assert.deepEqual(next[0], { id: 9, title: null, updated_at: NOW });
    assert.equal(next.length, 3);
  });
  it("moves a known one first and takes the router's title", () => {
    const next = upsertConversation(LIST, { conversation_id: 3, title: "Vidlice" }, NOW);
    assert.deepEqual(
      next.map((row) => [row.id, row.title]),
      [
        [3, "Vidlice"],
        [7, "Řetězy"],
      ],
    );
  });
  it("keeps the title it has when the event carries none", () => {
    const next = upsertConversation(LIST, { conversation_id: 7, title: null }, NOW);
    assert.equal(next[0].title, "Řetězy");
  });
  it("starts a list that was never read", () => {
    assert.deepEqual(upsertConversation(undefined, { conversation_id: 1, title: null }, NOW), [
      { id: 1, title: null, updated_at: NOW },
    ]);
  });
});

describe("lockingRun", () => {
  it("locks nothing without a run", () => {
    assert.equal(lockingRun(null, 7), null);
  });
  it("does not lock the run's own conversation", () => {
    assert.equal(lockingRun({ id: 7, title: "Řetězy" }, 7), null);
    assert.equal(lockingRun({ id: null, title: null }, null), null);
  });
  it("locks another conversation and the empty state", () => {
    const run = { id: 7, title: "Řetězy" };
    assert.equal(lockingRun(run, 3), run);
    assert.equal(lockingRun(run, null), run);
  });
});

describe("conversationDay", () => {
  const now = new Date(2026, 11, 15, 0, 1);
  it("reads the calendar day, not 24 hours", () => {
    assert.equal(conversationDay(new Date(2026, 11, 15, 0, 0).toISOString(), now), "today");
    assert.equal(conversationDay(new Date(2026, 11, 14, 23, 59).toISOString(), now), "yesterday");
    assert.equal(conversationDay(new Date(2026, 11, 14, 0, 0).toISOString(), now), "yesterday");
    assert.equal(conversationDay(new Date(2026, 11, 13, 23, 59).toISOString(), now), "date");
  });
});

describe("lastQuestionBike", () => {
  const message = (id: number, role: "user" | "assistant", bike_id: number | null): ChatMessage => ({
    id,
    conversation_id: 7,
    role,
    content: "",
    bike_id,
    created_at: NOW,
    status: "done",
  });
  it("is the bike of the last question", () => {
    assert.equal(lastQuestionBike([message(1, "user", 4), message(2, "assistant", 4), message(3, "user", null), message(4, "assistant", 9)]), null);
    assert.equal(lastQuestionBike([message(1, "user", 4), message(2, "assistant", null)]), 4);
  });
  it("is undefined with no question", () => {
    assert.equal(lastQuestionBike([]), undefined);
  });
});
