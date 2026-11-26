import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { BillingNoticesService } from '../billing-notices.service';
import { BillingService } from '../billing.service';
import { aiMonthStart } from '../ai-month';
import { ResponseBillingMeDto } from '../dto/response-billing-me.dto';
import { SetDevEntitlementDto } from './dto/set-dev-entitlement.dto';
import { DevProState, devEntitlement } from './dev-entitlement';

@Injectable()
export class BillingDevService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billingService: BillingService,
    private readonly notices: BillingNoticesService,
  ) {}

  async setEntitlement(userId: number, body: SetDevEntitlementDto): Promise<ResponseBillingMeDto> {
    const before = await this.prisma.pro_entitlements.findUnique({ where: { user_id: userId } });
    await this.prisma.$transaction(async (db) => {
      if (body.state !== undefined) await writeEntitlement(db, userId, body.state);
      if (body.ai_questions_used !== undefined) await writeAiQuestions(db, userId, body.ai_questions_used);
    });
    await this.billingService.announceUnlock(userId, before);
    await this.announcePaymentFailed(userId, body.state);
    return await this.billingService.me(userId);
  }

  // The dev block stands in for the store webhook, which is where a failed payment is written.
  private async announcePaymentFailed(userId: number, state: DevProState | undefined): Promise<void> {
    if (state !== 'payment_failed') return;
    const entitlement = await this.prisma.pro_entitlements.findUnique({ where: { user_id: userId } });
    if (entitlement !== null) await this.notices.announcePaymentFailed(entitlement);
  }
}

// Free also forgets the Key, so redeeming one can be tried again.
async function writeEntitlement(db: Prisma.TransactionClient, userId: number, state: DevProState): Promise<void> {
  const entitlement = devEntitlement(state, new Date());
  if (entitlement === null) {
    await db.pro_entitlements.deleteMany({ where: { user_id: userId } });
    await db.users.update({ where: { id: userId }, data: { bike_key_id: null } });
    return;
  }
  await db.pro_entitlements.upsert({
    where: { user_id: userId },
    create: { user_id: userId, ...entitlement },
    update: entitlement,
  });
}

// The month's thread is replaced by answered placeholder questions, which is what the limit counts.
async function writeAiQuestions(db: Prisma.TransactionClient, userId: number, count: number): Promise<void> {
  const monthStart = aiMonthStart(new Date());
  await db.chat_messages.deleteMany({ where: { user_id: userId, created_at: { gte: monthStart } } });
  await db.chat_messages.createMany({ data: placeholderTurns(userId, count, monthStart) });
}

function placeholderTurns(userId: number, count: number, monthStart: Date): Prisma.chat_messagesCreateManyInput[] {
  return Array.from({ length: count }, (_, index) => {
    const asked = monthStart.getTime() + index * 2;
    return [
      { user_id: userId, role: 'user', content: `Dev question ${index + 1}`, created_at: new Date(asked) },
      { user_id: userId, role: 'assistant', content: `Dev answer ${index + 1}`, created_at: new Date(asked + 1) },
    ];
  }).flat();
}
