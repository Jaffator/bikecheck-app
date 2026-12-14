import { randomUUID } from 'node:crypto';
import { tool, type StructuredToolInterface } from '@langchain/core/tools';
import type { Prisma } from '@prisma/client';
import type { ToolCallRecord } from '../../ai-core/agent-run';
import type { EmitTimelineEvent, ToolArgs } from '../ai-chat.types';
import type { PageTool } from './tool-page';

// Where one agent run's tool calls go: the timeline, under the run, and the saved trace.
export interface ToolTrace {
  runId: string;
  emit: EmitTimelineEvent;
  onCall: (record: ToolCallRecord) => void;
}

// The arguments the timeline shows, per tool. Never a cursor, an id the owner cannot read
// (bike_id is resolved to a name on the client), or a url list.
const SHOWN_ARGS: Record<string, string[]> = {
  list_parts: ['bike_id', 'mounted_from', 'mounted_to', 'removed_from', 'removed_to'],
  list_services: ['bike_id', 'from', 'to'],
  get_setup: ['bike_id'],
  list_reports: ['bike_id', 'from', 'to'],
  list_tracked_actions: ['bike_id'],
  search_manuals: ['query', 'brand', 'year'],
  web_search: ['query'],
  search: ['query'],
};

// The thin LangChain wrapper: a page tool as the agent calls it, with a start and an end on the
// timeline and one metadata record per call. The tool itself is untouched, so a new tool costs one line.
export function langChainTool<Input, Row>(
  name: string,
  pageTool: PageTool<Input, Row>,
  trace: ToolTrace,
): StructuredToolInterface {
  return tool(
    async (input: Input): Promise<string> => {
      const callId = randomUUID();
      const started = performance.now();
      const duration = (): number => Math.round(performance.now() - started);
      // The tool's own arguments: ids, dates, a cursor or a web query - never the user's text.
      const args = { ...input } as Prisma.InputJsonObject;
      trace.emit({
        type: 'tool_start',
        call_id: callId,
        run_id: trace.runId,
        tool: name,
        args: shownArgs(name, input),
      });

      try {
        const page = await pageTool.execute(input);
        const record: ToolCallRecord = {
          tool_name: name,
          arguments: args,
          row_count: page.rows.length,
          truncated: page.truncated === true,
          duration_ms: duration(),
          status: 'completed',
        };
        trace.emit({
          type: 'tool_end',
          call_id: callId,
          status: 'completed',
          row_count: record.row_count,
          truncated: record.truncated,
          duration_ms: record.duration_ms,
        });
        trace.onCall(record);

        return JSON.stringify(page);
      } catch (error) {
        const record: ToolCallRecord = {
          tool_name: name,
          arguments: args,
          row_count: 0,
          truncated: false,
          duration_ms: duration(),
          status: 'failed',
          error: error instanceof Error ? error.message : String(error),
        };
        trace.emit({
          type: 'tool_end',
          call_id: callId,
          status: 'failed',
          row_count: 0,
          truncated: false,
          duration_ms: record.duration_ms,
          error: record.error,
        });
        trace.onCall(record);
        throw error;
      }
    },
    { name, description: pageTool.description, schema: pageTool.inputSchema },
  );
}

// The whitelisted arguments the model actually sent; an unknown tool shows none. Also read back
// from the saved arguments for the saved timeline.
export function shownArgs(name: string, input: unknown): ToolArgs {
  const sent = input as Record<string, unknown>;
  const shown: ToolArgs = {};
  for (const key of SHOWN_ARGS[name] ?? []) {
    const value = sent[key];
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') shown[key] = value;
  }

  return shown;
}
