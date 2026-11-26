import { Module } from '@nestjs/common';
import { PrismaModule } from '../../../prisma/prisma.module';
import { BillingModule } from '../billing.module';
import { BillingDevController } from './billing-dev.controller';
import { BillingDevService } from './billing-dev.service';

// Never imported by a production build (AppModule), so the route does not exist there.
@Module({
  imports: [PrismaModule, BillingModule],
  controllers: [BillingDevController],
  providers: [BillingDevService],
})
export class BillingDevModule {}
