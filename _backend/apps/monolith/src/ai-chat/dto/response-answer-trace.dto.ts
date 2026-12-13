import { ApiProperty } from '@nestjs/swagger';
import type { AgentRunRecord } from '../../ai-core/agent-run';

// One agent's part in an answer, in the order the agents ran.
export class AgentTraceDto {
  @ApiProperty({ example: 'diagnostic' })
  agent!: string;

  @ApiProperty({ type: String, nullable: true, example: 'bazos.cz', description: "A Search Worker's source" })
  source!: string | null;

  @ApiProperty({ enum: ['completed', 'stopped', 'failed'], example: 'completed' })
  status!: AgentRunRecord['status'];

  @ApiProperty({ type: String, nullable: true, example: 'Likely a loose cassette lockring.' })
  summary!: string | null;
}

// "How I got there": the agents behind one answer, the orchestrator's routing left out.
export class ResponseAnswerTraceDto {
  @ApiProperty({ example: 42 })
  message_id!: number;

  @ApiProperty({ type: AgentTraceDto, isArray: true })
  agents!: AgentTraceDto[];
}
