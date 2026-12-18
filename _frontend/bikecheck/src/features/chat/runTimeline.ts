// The run timeline of one answer, one shape for both sources: folded from the live stream events
// or read from the saved trace. The component draws only this.
import type { AnswerTrace, ChatTimelineEvent, StopReason, TracePause, TraceTotal } from "./chat.types";

export type TimelineToolStatus = "running" | "completed" | "failed";
export type TimelineAgentStatus = "running" | "completed" | "stopped" | "failed";

export interface TimelineTool {
  id: string;
  tool: string;
  args: Record<string, string | number | boolean>;
  status: TimelineToolStatus;
  rowCount: number;
  truncated: boolean;
  durationMs: number | null;
  // Admins only, and only from the saved trace.
  rawArgs?: Record<string, unknown>;
  error?: string | null;
}

export interface TimelineAgent {
  id: string;
  parentId: string | null;
  agent: string;
  source: string | null;
  status: TimelineAgentStatus;
  reason: StopReason | null;
  durationMs: number | null;
  // Admins only, and only from the saved trace.
  model?: string;
  tools: TimelineTool[];
}

export interface Timeline {
  intent: string | null;
  // In the order they started; the router's run among them.
  agents: TimelineAgent[];
  pause: TracePause | null;
  total: TraceTotal | null;
}

export const EMPTY_TIMELINE: Timeline = { intent: null, agents: [], pause: null, total: null };

// ---------- One live event folded in ----------
// Idempotent by id, so a reattach that replays the buffer draws no row twice.
export function applyTimelineEvent(timeline: Timeline, event: ChatTimelineEvent): Timeline {
  switch (event.type) {
    case "understood":
      return { ...timeline, intent: event.text };
    case "pause":
      return { ...timeline, pause: { kind: event.kind, part: event.part, answer: timeline.pause?.answer ?? null } };
    case "pause_answer":
      return timeline.pause === null ? timeline : { ...timeline, pause: { ...timeline.pause, answer: event.answer } };
    case "agent_start": {
      const agent: TimelineAgent = {
        id: event.run_id,
        parentId: event.parent_id,
        agent: event.agent,
        source: event.source ?? null,
        status: "running",
        reason: null,
        durationMs: null,
        tools: [],
      };
      const known = timeline.agents.some((row) => row.id === event.run_id);
      return {
        ...timeline,
        agents: known
          ? timeline.agents.map((row) => (row.id === event.run_id ? { ...agent, tools: row.tools } : row))
          : [...timeline.agents, agent],
      };
    }
    case "agent_end":
      return {
        ...timeline,
        agents: timeline.agents.map((row) =>
          row.id === event.run_id
            ? { ...row, status: event.status, reason: event.reason ?? null, durationMs: event.duration_ms }
            : row,
        ),
      };
    case "tool_start": {
      const tool: TimelineTool = {
        id: event.call_id,
        tool: event.tool,
        args: event.args,
        status: "running",
        rowCount: 0,
        truncated: false,
        durationMs: null,
      };
      return {
        ...timeline,
        agents: timeline.agents.map((row) =>
          row.id !== event.run_id || row.tools.some((known) => known.id === event.call_id)
            ? row
            : { ...row, tools: [...row.tools, tool] },
        ),
      };
    }
    case "tool_end":
      return {
        ...timeline,
        agents: timeline.agents.map((row) => ({
          ...row,
          tools: row.tools.map((tool) =>
            tool.id === event.call_id
              ? {
                  ...tool,
                  status: event.status,
                  rowCount: event.row_count,
                  truncated: event.truncated,
                  durationMs: event.duration_ms,
                  error: event.error ?? null,
                }
              : tool,
          ),
        })),
      };
  }
}

// ---------- The saved trace as a timeline ----------
export function timelineFromTrace(trace: AnswerTrace): Timeline {
  return {
    intent: trace.intent,
    agents: trace.agents.map((agent) => ({
      id: agent.run_id,
      parentId: agent.parent_id,
      agent: agent.agent,
      source: agent.source,
      status: agent.status,
      reason: agent.reason,
      durationMs: agent.duration_ms,
      model: agent.model,
      tools: agent.tools.map((tool) => ({
        id: tool.call_id,
        tool: tool.tool,
        args: tool.args,
        status: tool.status,
        rowCount: tool.row_count,
        truncated: tool.truncated,
        durationMs: tool.duration_ms,
        rawArgs: tool.raw_args,
        error: tool.error,
      })),
    })),
    pause: trace.pause,
    total: trace.total ?? null,
  };
}

// ---------- The tree the component draws ----------
// The router is no heading: its children become roots. A parent not on the timeline (a run before
// a pause, seen from the resumed stream) makes a root too.
export function timelineRoots(timeline: Timeline): TimelineAgent[] {
  const headings = new Set(timeline.agents.filter((agent) => agent.agent !== "orchestrator").map((agent) => agent.id));

  return timeline.agents.filter(
    (agent) => agent.agent !== "orchestrator" && (agent.parentId === null || !headings.has(agent.parentId)),
  );
}

// ---------- The agents one heading ran: a Shopper's Search Workers ----------
export function timelineChildren(timeline: Timeline, parent: TimelineAgent): TimelineAgent[] {
  return timeline.agents.filter((agent) => agent.parentId === parent.id && agent.agent !== "orchestrator");
}

// ---------- The answer's time: its visible root agents, both sides of a pause ----------
export function timelineDurationMs(timeline: Timeline): number {
  return timelineRoots(timeline).reduce((sum, agent) => sum + (agent.durationMs ?? 0), 0);
}
