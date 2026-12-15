import { ApiProperty } from '@nestjs/swagger';

// One conversation in the owner's list, newest question first.
export class ResponseChatConversationDto {
  @ApiProperty({ example: 3 })
  id!: number;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Kazeta pro Megatower',
    description: 'Null until the router names it; the client shows "Nová konverzace"',
  })
  title!: string | null;

  @ApiProperty({ example: '2026-12-15T08:39:40.000Z', description: 'The last question asked in it' })
  updated_at!: string;
}
