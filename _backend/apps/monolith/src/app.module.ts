import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { UserModule } from './user/user.module';
import { AuthModule } from './auth/auth.module';
import { RefreshTokenModule } from './refreshtoken/refreshtoken.module';
import { JwtAuthGuard } from './auth/guards/jwt-auth.guard';
import { APP_GUARD } from '@nestjs/core/constants';
import { APP_FILTER } from '@nestjs/core';
import { AllExceptionsFilter } from './_filters/all-exceptions.filter';
import { ThrottlerModule } from '@nestjs/throttler';
import { UserThrottlerGuard } from './_guards/user-throttler.guard';
import { hidePdfTicket } from './report/report-pdf.service';
import { BikeModule } from './bike/bike.module';
import { BillingModule } from './billing/billing.module';
import { BillingDevModule } from './billing/dev/billing-dev.module';
import { BikeEventModule } from './bike-event/bike-event.module';
import { ComponentModuleModule } from './component/component.module';
import { OrganizationModule } from './organization/organization.module';
import { StorageModule } from './storage/storage.module';
import { StravaModule } from './strava/strava.module';
import { RideModule } from './ride/ride.module';
import { NotificationModule } from './notification/notification.module';
import { ReportModule } from './report/report.module';
import { ServiceTrackingModule } from './service-tracking/service-tracking.module';
import { AiChatModule } from './ai-chat/ai-chat.module';
import { SetupModule } from './setup/setup.module';
import { ProfileModule } from './profile/profile.module';
import { FollowModule } from './follow/follow.module';
import { PreviewModule } from './preview/preview.module';
import { StatsModule } from './stats/stats.module';
import { HealthModule } from './health/health.module';
import { BullModule } from '@nestjs/bullmq';
import { LoggerModule } from 'nestjs-pino';
import { BullBoardModule } from '@bull-board/nestjs';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { ExpressAdapter } from '@bull-board/express';
import pino from 'pino';

const isTestEnv = process.env.NODE_ENV === 'test';
const isProductionEnv = process.env.NODE_ENV === 'production';
// Dev runs the compose Loki; prod pushes only to a Loki someone configured, stdout is always there.
const lokiHost = process.env.LOKI_HOST ?? (isProductionEnv ? undefined : 'http://localhost:3100');

@Module({
  imports: [
    BullBoardModule.forRoot({
      route: '/queues',
      adapter: ExpressAdapter,
    }),
    BullBoardModule.forFeature({
      name: 'strava-monolith-queue',
      adapter: BullMQAdapter,
    }),
    BullBoardModule.forFeature({
      name: 'strava-webhook-queue',
      adapter: BullMQAdapter,
    }),
    // Tests run on .env.test alone: the dev .env would hand them real keys (a real Resend send).
    ConfigModule.forRoot({ envFilePath: 'apps/monolith/.env', ignoreEnvFile: isTestEnv, isGlobal: true }),
    // Global rate limit: 100 requests / 60s, per user where there is one and per IP otherwise
    // (UserThrottlerGuard). Stricter limits set per-route (e.g. auth).
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }]),
    BullModule.forRoot({
      connection: {
        host: process.env.REDIS_HOST ?? 'localhost',
        port: Number(process.env.REDIS_PORT ?? 6379),
      },
    }),
    BullModule.registerQueue({ name: 'strava-webhook-queue' }),
    LoggerModule.forRoot({
      pinoHttp: {
        level: isTestEnv ? 'silent' : isProductionEnv ? 'info' : 'debug',
        timestamp: pino.stdTimeFunctions.isoTime,
        transport: isTestEnv
          ? undefined
          : {
              targets: [
                ...(lokiHost !== undefined
                  ? [
                      {
                        target: 'pino-loki',
                        level: 'info',
                        options: {
                          host: lokiHost,
                          labels: { app: 'bikecheck-monolith' },
                          batching: true,
                          interval: 5,
                          replaceTimestamp: true,
                          convertArrays: true,
                        },
                      },
                    ]
                  : []),
                isProductionEnv
                  ? { target: 'pino/file', level: 'info', options: { destination: 1 } }
                  : {
                      target: 'pino-pretty',
                      level: 'info',
                      options: {
                        colorize: true,
                        singleLine: true,
                        translateTime: 'SYS:standard',
                      },
                    },
              ],
            },
        redact: [
          'req.headers.authorization',
          'req.headers.cookie',
          'req.headers["x-report-print-key"]',
          'res.headers["set-cookie"]',
        ],
        serializers: { req: hidePdfTicket },
      },
    }),
    UserModule,
    AuthModule,
    RefreshTokenModule,
    BikeModule,
    BillingModule,
    BikeEventModule,
    ComponentModuleModule,
    StorageModule,
    OrganizationModule,
    StravaModule,
    RideModule,
    NotificationModule,
    ReportModule,
    ServiceTrackingModule,
    AiChatModule,
    SetupModule,
    ProfileModule,
    FollowModule,
    PreviewModule,
    StatsModule,
    HealthModule,
    // Not loaded at all in production, so no guard is needed to keep it shut.
    ...(isProductionEnv ? [] : [BillingDevModule]),
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: UserThrottlerGuard,
    },
    {
      provide: APP_FILTER,
      useClass: AllExceptionsFilter,
    },
  ],
})
export class AppModule {}
