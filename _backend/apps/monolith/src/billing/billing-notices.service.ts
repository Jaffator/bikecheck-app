import { Injectable } from '@nestjs/common';
import { pro_entitlements } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationService } from '../notification/notification.service';
import { DAY_MS, lockedBikeIds, proEnd } from './pro-entitlement';

// A Key warns this long before its Pro ends.
const KEY_WARNING_DAYS = 7;
// How far back an end still counts as news, so a missed run catches up and an old lapse stays quiet.
const LOCK_LOOKBACK_DAYS = 7;

@Injectable()
export class BillingNoticesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationService,
  ) {}

  // Runs daily; every notice is keyed on its entitlement's date, so a rerun repeats none.
  async sendDaily(now: Date): Promise<void> {
    await this.warnEndingKeys(now);
    await this.announceLocks(now);
  }

  // Sent by whoever writes the failed state, once per failed period.
  async announcePaymentFailed(entitlement: pro_entitlements): Promise<void> {
    if (entitlement.state !== 'payment_failed' || entitlement.period_end === null) return;
    await this.notifications.create({
      userId: entitlement.user_id,
      type: 'pro_payment_failed',
      dedupKey: `pro-payment-failed-${entitlement.period_end.toISOString()}`,
      payload: { endsAt: (entitlement.grace_end ?? entitlement.period_end).toISOString() },
    });
  }

  // After the waiting rides landed; once per lock, whatever wrote the new Pro.
  async announceUnlocked(userId: number, rideCount: number, lockedSince: string): Promise<void> {
    await this.notifications.create({
      userId,
      type: 'pro_bikes_unlocked',
      dedupKey: `pro-unlocked-${lockedSince}`,
      payload: { rideCount },
    });
  }

  private async warnEndingKeys(now: Date): Promise<void> {
    const ending = await this.prisma.pro_entitlements.findMany({
      where: { source: 'key', period_end: { gt: now, lte: new Date(now.getTime() + KEY_WARNING_DAYS * DAY_MS) } },
    });
    for (const { user_id, period_end } of ending) {
      if (period_end === null) continue;
      const endsAt = period_end.toISOString();
      await this.notifications.create({
        userId: user_id,
        type: 'pro_key_ending',
        dedupKey: `pro-key-ending-${endsAt}`,
        payload: { endsAt },
      });
    }
  }

  // Only an end that locked something is news; a rider with one bike hears nothing.
  private async announceLocks(now: Date): Promise<void> {
    const since = new Date(now.getTime() - LOCK_LOOKBACK_DAYS * DAY_MS);
    const ended = await this.prisma.pro_entitlements.findMany({
      where: {
        period_end: { lte: now },
        OR: [{ grace_end: null, period_end: { gt: since } }, { grace_end: { lte: now, gt: since } }],
      },
    });
    for (const entitlement of ended) {
      const [account, bikes] = await Promise.all([
        this.prisma.users.findUniqueOrThrow({ where: { id: entitlement.user_id }, select: { bike_limit: true } }),
        this.prisma.bikes.findMany({ where: { user_id: entitlement.user_id }, select: { id: true } }),
      ]);
      const bikeCount = lockedBikeIds(
        { entitlement, bike_limit: account.bike_limit },
        bikes.map((bike) => bike.id),
        now,
      ).length;
      const end = proEnd(entitlement);
      if (bikeCount === 0 || end === null) continue;

      await this.notifications.create({
        userId: entitlement.user_id,
        type: 'pro_bikes_locked',
        dedupKey: `pro-locked-${end.toISOString()}`,
        payload: { bikeCount },
      });
    }
  }
}
