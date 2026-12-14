import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SHOPPER_ANSWERS, type AgentEndStatus, type ShopperAnswer, type ShopperPause } from '../ai-chat.types';
import type { StopReason } from '../../ai-core/agent-loop';

// One tool call of an agent, as the live `tool_start` + `tool_end` pair tells it.
export class ToolTraceDto {
  @ApiProperty({ example: '311' })
  call_id!: string;

  @ApiProperty({ example: 'web_search' })
  tool!: string;

  @ApiProperty({
    type: 'object',
    additionalProperties: { oneOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }] },
    example: { query: 'Shimano XT M8100 kompatibilita' },
    description: 'Whitelisted arguments, never a cursor',
  })
  args!: Record<string, string | number | boolean>;

  @ApiProperty({ enum: ['completed', 'failed'], example: 'completed' })
  status!: 'completed' | 'failed';

  @ApiProperty({ example: 5 })
  row_count!: number;

  @ApiProperty({ example: false })
  truncated!: boolean;

  @ApiProperty({ type: Number, nullable: true, example: 840 })
  duration_ms!: number | null;

  @ApiPropertyOptional({ type: 'object', additionalProperties: true, description: 'Admins only: every argument' })
  raw_args?: Record<string, unknown>;

  @ApiPropertyOptional({ type: String, nullable: true, description: 'Admins only: why a failed call failed' })
  error?: string | null;
}

// One agent run, as the live `agent_start` + `agent_end` pair tells it; the tree is `parent_id`.
export class AgentTraceDto {
  @ApiProperty({ example: '57' })
  run_id!: string;

  @ApiProperty({ type: String, nullable: true, example: '56', description: 'Null on a root agent' })
  parent_id!: string | null;

  @ApiProperty({ example: 'compatibility' })
  agent!: string;

  @ApiProperty({ type: String, nullable: true, example: 'bazos.cz', description: "A Search Worker's source" })
  source!: string | null;

  @ApiProperty({ enum: ['completed', 'stopped', 'failed'], example: 'completed' })
  status!: AgentEndStatus;

  @ApiProperty({ enum: ['timeout', 'rounds'], nullable: true, example: null, description: 'Set when stopped' })
  reason!: StopReason | null;

  @ApiProperty({ type: Number, nullable: true, example: 12000 })
  duration_ms!: number | null;

  @ApiPropertyOptional({ example: 'gpt-6-luna', description: 'Admins only' })
  model?: string;

  @ApiProperty({ type: ToolTraceDto, isArray: true })
  tools!: ToolTraceDto[];
}

// The "search bazaars?" pause the answer stopped at, and the owner's answer once given.
export class PauseTraceDto {
  @ApiProperty({ enum: ['search_bazaars', 'pro_offer'], example: 'search_bazaars' })
  kind!: ShopperPause['kind'];

  @ApiProperty({ example: 'Shimano XT CS-M8100 kazeta' })
  part!: string;

  @ApiProperty({ enum: SHOPPER_ANSWERS, nullable: true, example: 'search', description: 'Null while paused' })
  answer!: ShopperAnswer | null;
}

// Admins only: what the whole answer cost, priced now from the config.
export class TraceTotalDto {
  @ApiProperty({ example: 4600 })
  input_tokens!: number;

  @ApiProperty({ example: 1024 })
  cached_tokens!: number;

  @ApiProperty({ example: 190 })
  output_tokens!: number;

  @ApiProperty({ type: Number, nullable: true, example: 0.012, description: 'Null if a model has no price' })
  cost_czk!: number | null;
}

// The saved run timeline of one answer, the same rows the live events draw.
export class ResponseAnswerTraceDto {
  @ApiProperty({ example: 42 })
  message_id!: number;

  @ApiProperty({ type: String, nullable: true, example: 'kompatibilita kazety pro Santa Cruz Megatower' })
  intent!: string | null;

  @ApiProperty({ type: AgentTraceDto, isArray: true, description: 'In the order they ran; the router for admins only' })
  agents!: AgentTraceDto[];

  @ApiProperty({ type: PauseTraceDto, nullable: true })
  pause!: PauseTraceDto | null;

  @ApiPropertyOptional({ type: TraceTotalDto, description: 'Admins only' })
  total?: TraceTotalDto;
}
