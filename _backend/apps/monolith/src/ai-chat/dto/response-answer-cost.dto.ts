import { ApiProperty } from '@nestjs/swagger';

// One agent and model's share of an answer.
export class AgentCostDto {
  @ApiProperty({ example: 'garage' })
  agent!: string;

  @ApiProperty({ example: 'gpt-6-luna' })
  model!: string;

  @ApiProperty({ example: 4200 })
  input_tokens!: number;

  @ApiProperty({ example: 1024, description: 'Part of input_tokens served from the prompt cache' })
  cached_tokens!: number;

  @ApiProperty({ example: 180 })
  output_tokens!: number;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 0.011,
    description: 'Approximate CZK; null if the model has no price',
  })
  cost_czk!: number | null;
}

// What an answer cost, for admins: tokens and approximate CZK, priced at read time.
export class ResponseAnswerCostDto {
  @ApiProperty({ example: 42 })
  message_id!: number;

  @ApiProperty({ example: 4600 })
  input_tokens!: number;

  @ApiProperty({ example: 1024 })
  cached_tokens!: number;

  @ApiProperty({ example: 190 })
  output_tokens!: number;

  @ApiProperty({ type: Number, nullable: true, example: 0.012 })
  cost_czk!: number | null;

  @ApiProperty({ type: AgentCostDto, isArray: true })
  agents!: AgentCostDto[];
}
