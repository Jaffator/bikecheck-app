import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { AiCoreModule } from '../ai-core/ai-core.module';
import { BillingModule } from '../billing/billing.module';
import { NotificationModule } from '../notification/notification.module';
import { ServiceTrackingModule } from '../service-tracking/service-tracking.module';
import { AiChatController } from './ai-chat.controller';
import { AiChatService } from './ai-chat.service';
import { ChatRunRegistry } from './chat-run.registry';

@Module({
  imports: [PrismaModule, BillingModule, NotificationModule, ServiceTrackingModule, AiCoreModule],
  controllers: [AiChatController],
  providers: [AiChatService, ChatRunRegistry],
})
export class AiChatModule {}
