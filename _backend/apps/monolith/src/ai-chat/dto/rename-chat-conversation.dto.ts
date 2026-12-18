import { ApiProperty } from '@nestjs/swagger';
import { IsString, Matches, MaxLength } from 'class-validator';

// The owner's own title; the router never overwrites it.
export class RenameChatConversationDto {
  @IsString()
  @Matches(/\S/, { message: 'title must not be blank' })
  @MaxLength(80)
  @ApiProperty({ example: 'Kazeta pro Megatower' })
  title!: string;
}
