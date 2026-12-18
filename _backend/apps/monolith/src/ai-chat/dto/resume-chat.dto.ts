import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsUUID } from 'class-validator';
import { SHOPPER_ANSWERS, type ShopperAnswer } from '../ai-chat.types';

// The owner's answer to a paused run, by the thread id the `interrupt` event named.
export class ResumeChatDto {
  @IsUUID()
  @ApiProperty({ example: '0b6f7c1e-3d0a-4a53-9b1e-6c2f0c9d7a11' })
  thread_id!: string;

  @IsIn(SHOPPER_ANSWERS)
  @ApiProperty({ enum: SHOPPER_ANSWERS, example: 'search' })
  answer!: ShopperAnswer;
}
