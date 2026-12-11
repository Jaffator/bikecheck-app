import { tool, type StructuredToolInterface } from '@langchain/core/tools';
import type { Prisma } from '@prisma/client';
import type { ToolCallRecord } from '../../ai-core/agent-run';
import type { PageTool } from './tool-page';

// The thin LangChain wrapper: a page tool as the agent calls it, with one metadata record per
// call handed to `onCall`. The tool itself is untouched, so a new tool costs one line in the agent.
export function langChainTool<Input, Row>(
  name: string,
  pageTool: PageTool<Input, Row>,
  onCall: (record: ToolCallRecord) => void,
): StructuredToolInterface {
  return tool(
    async (input: Input): Promise<string> => {
      const started = performance.now();
      const page = await pageTool.execute(input);
      onCall({
        tool_name: name,
        // The tool's own arguments: ids, dates, a cursor or a web query - never the user's text.
        arguments: { ...input } as Prisma.InputJsonObject,
        row_count: page.rows.length,
        truncated: page.truncated === true,
        duration_ms: Math.round(performance.now() - started),
      });

      return JSON.stringify(page);
    },
    { name, description: pageTool.description, schema: pageTool.inputSchema },
  );
}
