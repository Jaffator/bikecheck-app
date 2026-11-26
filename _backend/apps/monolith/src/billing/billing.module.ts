import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { NotificationModule } from '../notification/notification.module';
import { BIKES_UNLOCKED_QUEUE } from './bikes-unlocked';
import { BILLING_NOTICES_QUEUE } from './billing-notices';
import { BillingNoticesProcessor } from './billing-notices.processor';
import { BillingNoticesService } from './billing-notices.service';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { GooglePlayStoreAdapter } from './store/google-play-store.adapter';
import { StripeStoreAdapter } from './store/stripe-store.adapter';

@Module({
  imports: [
    PrismaModule,
    NotificationModule,
    BullModule.registerQueue({ name: BIKES_UNLOCKED_QUEUE }, { name: BILLING_NOTICES_QUEUE }),
  ],
  controllers: [BillingController],
  providers: [
    BillingService,
    BillingNoticesService,
    BillingNoticesProcessor,
    StripeStoreAdapter,
    GooglePlayStoreAdapter,
  ],
  exports: [BillingService, BillingNoticesService],
})
export class BillingModule {}
