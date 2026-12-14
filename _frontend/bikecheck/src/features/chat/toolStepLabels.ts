// The progress line, one key per tool. The stream sends the tool's bare name; the sentence
// is the user's language, so it is composed here rather than on the server.
const TOOL_STEP_KEYS: Record<string, string> = {
  get_garage: "chat.stepGarage",
  list_parts: "chat.stepParts",
  list_services: "chat.stepServices",
  get_setup: "chat.stepSetup",
  list_reports: "chat.stepReports",
  list_tracked_actions: "chat.stepTrackedActions",
};

// Agents other than the garage say who is working, not which table they read.
const AGENT_STEP_KEYS: Record<string, string> = {
  diagnostic: "chat.stepDiagnostic",
  compatibility: "chat.stepCompatibility",
  market: "chat.stepMarket",
  shopper: "chat.stepShopper",
  search_worker: "chat.stepShopper",
};

// A Search Worker's latest tool, as its source's state.
const SOURCE_STEP_KEYS: Record<string, string> = {
  search: "chat.sourceSearching",
  extract: "chat.sourceOpening",
  search_worker_result: "chat.sourceDone",
};

// A round not yet announced, and a tool this build does not know, both read as work in
// progress - never as a raw tool name. The bazaar search names what it looks for once known.
export function stepKey(agent: string | null, tool: string | null, part: string | null = null): string {
  if (agent !== null && agent in AGENT_STEP_KEYS) {
    return part !== null && AGENT_STEP_KEYS[agent] === "chat.stepShopper" ? "chat.stepShopperPart" : AGENT_STEP_KEYS[agent];
  }
  if (tool === null) return "chat.thinking";

  return TOOL_STEP_KEYS[tool] ?? "chat.thinking";
}

export function sourceStepKey(tool: string): string {
  return SOURCE_STEP_KEYS[tool] ?? "chat.sourceSearching";
}
