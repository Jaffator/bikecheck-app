import { ApiExtraModels, ApiProperty, getSchemaPath } from '@nestjs/swagger';
import type { AttentionLevel, WearAxis } from '../../service-tracking/attention-level';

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

// One Tracked Action on a wear card, every number read from the database, never from the model.
export class ChatWearItemDto {
  @ApiProperty({ example: 12 })
  bike_id!: number;

  @ApiProperty({ example: 'Santa Cruz Hightower' })
  bike!: string;

  @ApiProperty({ example: 'Chain' })
  component_type!: string;

  @ApiProperty({ example: 'Shimano XT' })
  component_desc!: string;

  @ApiProperty({ example: 'Replace' })
  action_name!: string;

  @ApiProperty({ enum: ['km', 'min', 'health_index'], example: 'km' })
  axis!: WearAxis;

  @ApiProperty({ example: 1320, description: 'Used so far, in the unit of `axis`' })
  current!: number;

  @ApiProperty({ example: 1000, description: 'The Service Interval, in the unit of `axis`' })
  interval!: number;

  @ApiProperty({ example: 132, description: 'Whole percent of the way to being due, never capped' })
  percentage!: number;

  @ApiProperty({ enum: ['very_good', 'good', 'warning', 'critical', 'overdue'], example: 'overdue' })
  level!: AttentionLevel;
}

// Wear bars: the Tracked Actions the garage agent picked, filled in by the server.
export class ChatWearCardDto {
  @ApiProperty({ enum: ['wear'], example: 'wear' })
  type!: 'wear';

  @ApiProperty({ type: ChatWearItemDto, isArray: true })
  items!: ChatWearItemDto[];
}

// Verified / missing: what the compatibility agent confirmed and what it could not.
export class ChatChecklistCardDto {
  @ApiProperty({ enum: ['checklist'], example: 'checklist' })
  type!: 'checklist';

  @ApiProperty({ type: String, isArray: true, example: ['axle: 15x110 Boost'] })
  verified!: string[];

  @ApiProperty({ type: String, isArray: true, example: ['steerer length'] })
  missing!: string[];
}

// Answers to the question the answer ends with; a click sends one as the next question.
export class ChatChoicesCardDto {
  @ApiProperty({ enum: ['choices'], example: 'choices' })
  type!: 'choices';

  @ApiProperty({ type: String, isArray: true, example: ['Santa Cruz Hightower', 'Canyon Grail'] })
  options!: string[];
}

export type ChatCardDto = ChatWearCardDto | ChatChecklistCardDto | ChatChoicesCardDto;

// One turn of a conversation as it is read back. What the model did to answer is stored beside it
// and never returned: the thread is what was said, not how it was found out.
@ApiExtraModels(ChatWearCardDto, ChatChecklistCardDto, ChatChoicesCardDto)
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

  @ApiProperty({
    type: 'array',
    items: {
      oneOf: [
        { $ref: getSchemaPath(ChatWearCardDto) },
        { $ref: getSchemaPath(ChatChecklistCardDto) },
        { $ref: getSchemaPath(ChatChoicesCardDto) },
      ],
    },
    required: false,
    description: 'Only on an answer the agent added cards to',
  })
  cards?: ChatCardDto[];
}
