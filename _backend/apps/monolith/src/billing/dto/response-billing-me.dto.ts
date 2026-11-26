import { ApiProperty } from '@nestjs/swagger';
import { pro_source, pro_state } from '@prisma/client';

export type Plan = 'free' | 'pro';

export class ResponseEntitlementDto {
  @ApiProperty({ enum: pro_source, example: 'key' })
  source!: pro_source;

  @ApiProperty({ enum: pro_state, example: 'key' })
  state!: pro_state;

  @ApiProperty({ example: '2026-11-26T10:00:00.000Z' })
  started_at!: Date;

  @ApiProperty({ type: Date, nullable: true, example: '2027-02-26T10:00:00.000Z', description: 'Null has no end' })
  period_end!: Date | null;

  @ApiProperty({ type: Date, nullable: true, description: 'Pro runs until then after a failed payment' })
  grace_end!: Date | null;

  @ApiProperty({ type: Date, nullable: true, description: 'Last day of the right to withdraw from a web purchase' })
  withdraw_until!: Date | null;
}

export class ResponseBillingMeDto {
  @ApiProperty({ enum: ['free', 'pro'], example: 'pro', description: 'Pro while the entitlement runs' })
  plan!: Plan;

  @ApiProperty({
    type: ResponseEntitlementDto,
    nullable: true,
    description: 'Null for an account that never had Pro; kept once it ended',
  })
  entitlement!: ResponseEntitlementDto | null;

  @ApiProperty({ example: 1, description: 'How many Bikes the account may hold without Pro' })
  bike_limit!: number;

  @ApiProperty({ example: 1, description: 'Bikes counted against the limit, archived ones included' })
  bike_count!: number;

  @ApiProperty({ example: false, description: 'True when an Archived Bike is among the counted' })
  has_archived_bikes!: boolean;

  @ApiProperty({ type: [Number], example: [], description: 'Bikes locked after Pro ended' })
  locked_bike_ids!: number[];

  @ApiProperty({ example: 0, description: "The month's AI questions asked" })
  ai_questions_used!: number;

  @ApiProperty({ example: 100, description: 'AI questions a month without Pro' })
  ai_questions_limit!: number;

  @ApiProperty({ example: true, description: 'False once a Key was used, or while paid Pro renews' })
  can_redeem_key!: boolean;
}
