import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { StravaEventsProcessor } from './strava.processor';
import { StravaEventsService } from './strava.service';
import { PrismaModule } from '../../prisma/prisma.module';
import { NotificationModule } from '../notification/notification.module';
import { StravaController } from './strava.controller';
import { ServiceTrackingModule } from '../service-tracking/service-tracking.module';
import { RideModule } from '../ride/ride.module';
import { BillingModule } from '../billing/billing.module';

@Module({
  imports: [
    BullModule.registerQueue({ name: 'strava-monolith-queue' }),
    PrismaModule,
    NotificationModule,
    ServiceTrackingModule,
    RideModule,
    BillingModule,
  ],
  controllers: [StravaController],
  providers: [StravaEventsProcessor, StravaEventsService],
})
export class StravaModule {}
