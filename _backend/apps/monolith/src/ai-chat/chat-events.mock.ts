import type { ChatStreamEvent } from './ai-chat.types';

// For tests: the stream split into the run timeline, as short readable lines, and the run's end.

// The run's last events (interrupt, done, error); the timeline and pings left out.
export function endEvents(events: ChatStreamEvent[]): ChatStreamEvent[] {
  return events.filter((event) => event.type === 'interrupt' || event.type === 'done' || event.type === 'error');
}

// The timeline as one line per event, e.g. "tool_end garage/get_garage completed 1". An end is
// named by its start, so a line says which agent or tool ended.
export function timelineLines(events: ChatStreamEvent[]): string[] {
  const agents = new Map<string, string>();
  const tools = new Map<string, string>();
  const lines: string[] = [];

  for (const event of events) {
    if (event.type === 'understood') lines.push(`understood ${event.text}`);
    if (event.type === 'agent_start') {
      const agent = event.source === undefined ? event.agent : `${event.agent}:${event.source}`;
      agents.set(event.run_id, agent);
      lines.push(`agent_start ${agent}`);
    }
    if (event.type === 'agent_end') {
      const reason = event.reason === undefined ? '' : ` ${event.reason}`;
      lines.push(`agent_end ${agents.get(event.run_id) ?? '?'} ${event.status}${reason}`);
    }
    if (event.type === 'tool_start') {
      const tool = `${agents.get(event.run_id) ?? '?'}/${event.tool}`;
      tools.set(event.call_id, tool);
      const args = Object.keys(event.args).length === 0 ? '' : ` ${JSON.stringify(event.args)}`;
      lines.push(`tool_start ${tool}${args}`);
    }
    if (event.type === 'tool_end') {
      const result = event.status === 'failed' ? `failed ${event.error ?? ''}` : `completed ${String(event.row_count)}`;
      lines.push(`tool_end ${tools.get(event.call_id) ?? '?'} ${result}`);
    }
    if (event.type === 'pause') lines.push(`pause ${event.kind} ${event.part}`);
    if (event.type === 'pause_answer') lines.push(`pause_answer ${event.answer}`);
  }

  return lines;
}
