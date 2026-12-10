import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';
import { DEV_PRO_STATES, type DevProState } from '../dev-entitlement';

export const DEV_AI_QUESTIONS = [0, 99, 100] as const;

export class SetDevEntitlementDto {
  @ApiPropertyOptional({ enum: DEV_PRO_STATES, example: 'renewing', description: 'Dated from today' })
  @IsOptional()
  @IsIn(DEV_PRO_STATES)
  state?: DevProState;

  @ApiPropertyOptional({ enum: DEV_AI_QUESTIONS, example: 99, description: "The month's AI questions asked" })
  @IsOptional()
  @IsIn(DEV_AI_QUESTIONS)
  ai_questions_used?: number;
}
