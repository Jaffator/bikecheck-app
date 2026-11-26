import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { BIKES_UNLOCKED_QUEUE } from './bikes-unlocked';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { GooglePlayStoreAdapter } from './store/google-play-store.adapter';
import { StripeStoreAdapter } from './store/stripe-store.adapter';

@Module({
  imports: [PrismaModule, BullModule.registerQueue({ name: BIKES_UNLOCKED_QUEUE })],
  controllers: [BillingController],
  providers: [BillingService, StripeStoreAdapter, GooglePlayStoreAdapter],
  exports: [BillingService],
})
export class BillingModule {}
