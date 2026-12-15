import { ApiProperty } from '@nestjs/swagger';

export type ChatRole = 'user' | 'assistant';

export const CHAT_MESSAGE_STATUSES = ['running', 'paused', 'done', 'failed'] as const;
export type ChatMessageStatus = (typeof CHAT_MESSAGE_STATUSES)[number];

// A paused run's "search bazaars?", read again on return to the page.
export class ChatPauseDto {
  @ApiProperty({ example: '0b6f7c1e-3d0a-4a53-9b1e-6c2f0c9d7a11' })
  thread_id!: string;

  @ApiProperty({ enum: ['search_bazaars', 'pro_offer'], example: 'search_bazaars' })
  kind!: 'search_bazaars' | 'pro_offer';

  @ApiProperty({ example: 'RockShox Pike Ultimate 29 150 mm' })
  part!: string;
}

// One listing the Shopper found, as a card under its answer.
export class ChatListingDto {
  @ApiProperty({ example: 'RockShox Pike Ultimate 29 150 mm' })
  part!: string;

  @ApiProperty({ example: 9500 })
  price!: number;

  @ApiProperty({ enum: ['CZK', 'EUR'], example: 'CZK' })
  currency!: 'CZK' | 'EUR';

  @ApiProperty({ example: 'used, one season' })
  condition!: string;

  @ApiProperty({ type: String, nullable: true, example: 'Brno' })
  location!: string | null;

  @ApiProperty({ example: 'https://sport.bazos.cz/inzerat/190001/rockshox-pike-29.php' })
  link!: string;

  @ApiProperty({ example: 'bazos.cz' })
  source!: string;
}

// One turn of a conversation as it is read back. What the model did to answer is stored beside it
// and never returned: the thread is what was said, not how it was found out.
export class ResponseChatMessageDto {
  @ApiProperty({ example: 1 })
  id!: number;

  @ApiProperty({ example: 3 })
  conversation_id!: number;

  @ApiProperty({ enum: ['user', 'assistant'], example: 'assistant' })
  role!: ChatRole;

  @ApiProperty({ example: 'You have two bikes: a Santa Cruz Hightower and a Canyon Grail.' })
  content!: string;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 12,
    description: 'The bike bound when the question was asked; a change between turns is the divider',
  })
  bike_id!: number | null;

  @ApiProperty({ example: '2026-09-09T08:39:40.000Z' })
  created_at!: string;

  @ApiProperty({
    enum: CHAT_MESSAGE_STATUSES,
    example: 'done',
    description: "Where the answer's run is; an answer is written empty when its run starts. A question is always done",
  })
  status!: ChatMessageStatus;

  @ApiProperty({ type: ChatPauseDto, required: false, description: 'Only on a paused answer' })
  pause?: ChatPauseDto;

  @ApiProperty({ type: ChatListingDto, isArray: true, required: false, description: "Only on the Shopper's answer" })
  listings?: ChatListingDto[];
}
