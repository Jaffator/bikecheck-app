import { InjectQueue } from '@nestjs/bullmq';
import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, bike_keys, pro_entitlements } from '@prisma/client';
import { Queue } from 'bullmq';
import { PrismaService } from '../../prisma/prisma.service';
import { aiMonthStart, aiQuestionsThisMonth } from './ai-month';
import { ownedBikesWhere } from '../bike/owned-bike.where';
import { BIKES_UNLOCKED_JOB, BIKES_UNLOCKED_QUEUE, BikesUnlockedJob } from './bikes-unlocked';
import { ResponseBillingMeDto, ResponseEntitlementDto } from './dto/response-billing-me.dto';
import {
  CHANGE_TO,
  EntitlementDates,
  PaidChange,
  addCalendarMonths,
  hasEnded,
  hasPro,
  lockedBikeIds,
  mayChange,
  proEnd,
} from './pro-entitlement';
import { GooglePlayStoreAdapter } from './store/google-play-store.adapter';
import { PaidSource, StoreAdapter } from './store/store-adapter';
import { StripeStoreAdapter } from './store/stripe-store.adapter';

const FREE_AI_QUESTIONS = 100;

const CHANGE_REFUSED: Record<PaidChange, string> = { cancel: 'NOT_RENEWING', resume: 'NOT_CANCELLED' };

interface Account {
  bike_limit: number;
  bike_key_id: number | null;
  entitlement: pro_entitlements | null;
}

@Injectable()
export class BillingService {
  private readonly stores: Record<PaidSource, StoreAdapter>;

  constructor(
    private readonly prisma: PrismaService,
    stripe: StripeStoreAdapter,
    googlePlay: GooglePlayStoreAdapter,
    @InjectQueue(BIKES_UNLOCKED_QUEUE) private readonly unlocks: Queue<BikesUnlockedJob>,
  ) {
    this.stores = { stripe, google_play: googlePlay };
  }

  // Archived bikes count too: only deleting a bike frees its place.
  async me(userId: number): Promise<ResponseBillingMeDto> {
    const now = new Date();
    const [account, bikes, aiQuestionsUsed] = await Promise.all([
      this.readAccount(userId),
      this.prisma.bikes.findMany({ where: { user_id: userId }, select: { id: true, is_deleted: true } }),
      this.aiQuestionsUsed(userId, now),
    ]);
    const bikeIds = bikes.map((bike) => bike.id);
    return {
      plan: hasPro(account.entitlement, now) ? 'pro' : 'free',
      entitlement: account.entitlement && entitlementView(account.entitlement),
      bike_limit: account.bike_limit,
      bike_count: bikes.length,
      has_archived_bikes: bikes.some((bike) => bike.is_deleted === true),
      locked_bike_ids: lockedBikeIds(account, bikeIds, now),
      ai_questions_used: aiQuestionsUsed,
      ai_questions_limit: FREE_AI_QUESTIONS,
      can_redeem_key: mayRedeemKey(account, now),
    };
  }

  // Refused before the model is called; questions asked with Pro still count once it ends.
  async refuseOverAiLimit(userId: number): Promise<void> {
    const now = new Date();
    const [entitlement, used] = await Promise.all([
      this.prisma.pro_entitlements.findUnique({ where: { user_id: userId } }),
      this.aiQuestionsUsed(userId, now),
    ]);
    if (!hasPro(entitlement, now) && used >= FREE_AI_QUESTIONS) throw new ForbiddenException('AI_MONTHLY_LIMIT');
  }

  // ---------- Whether the account has Pro now ----------
  // Pro-only features (the Shopper's bazaar search) ask this at the moment they would run.
  async isPro(userId: number): Promise<boolean> {
    const entitlement = await this.prisma.pro_entitlements.findUnique({ where: { user_id: userId } });
    return hasPro(entitlement, new Date());
  }

  // Every domain leaves these out of what counts and refuses writes on them.
  async lockedBikeIds(userId: number): Promise<number[]> {
    const [account, bikes] = await Promise.all([
      this.readAccount(userId),
      this.prisma.bikes.findMany({ where: { user_id: userId }, select: { id: true } }),
    ]);
    return lockedBikeIds(
      account,
      bikes.map((bike) => bike.id),
      new Date(),
    );
  }

  // The owner's bikes that count, for every read that totals or lists them.
  async countedBikesWhere(userId: number): Promise<Prisma.bikesWhereInput> {
    return ownedBikesWhere(userId, { exceptBikeIds: await this.lockedBikeIds(userId) });
  }

  // Strava gear id to the Locked Bike paired with it: rides on that gear wait for its unlock.
  async lockedGear(userId: number): Promise<Map<string, number>> {
    const locked = await this.lockedBikeIds(userId);
    if (locked.length === 0) return new Map();
    const bikes = await this.prisma.bikes.findMany({
      where: { id: { in: locked }, strava_gear_id: { not: null } },
      select: { id: true, strava_gear_id: true },
    });
    return new Map(bikes.map((bike) => [bike.strava_gear_id as string, bike.id]));
  }

  // Whoever writes Pro calls this with what was there before; Pro after an end unlocks the bikes.
  async announceUnlock(userId: number, before: EntitlementDates | null): Promise<void> {
    const now = new Date();
    if (!hasEnded(before, now)) return;
    const after = await this.prisma.pro_entitlements.findUnique({ where: { user_id: userId } });
    if (!hasPro(after, now)) return;

    const [account, bikes] = await Promise.all([
      this.readAccount(userId),
      this.prisma.bikes.findMany({ where: { user_id: userId }, select: { id: true } }),
    ]);
    const wereLocked =
      lockedBikeIds(
        { entitlement: before, bike_limit: account.bike_limit },
        bikes.map((bike) => bike.id),
        now,
      ).length > 0;
    const lockedSince = wereLocked ? (proEnd(before)?.toISOString() ?? null) : null;
    await this.unlocks.add(BIKES_UNLOCKED_JOB, { userId, lockedSince });
  }

  async refuseLockedBike(bikeId: number, userId: number): Promise<void> {
    const locked = await this.lockedBikeIds(userId);
    if (locked.includes(bikeId)) throw new ForbiddenException('BIKE_LOCKED');
  }

  // Cheap refusal before any photo is stored; holdBikePlace is what actually keeps the limit.
  async requireBikePlace(userId: number): Promise<void> {
    const state = await this.me(userId);
    refuseOverLimit(state.plan === 'pro', state.bike_limit, state.bike_count);
  }

  // Locks the account row until the creating transaction ends, so two requests cannot take one place.
  async holdBikePlace(db: Prisma.TransactionClient, userId: number): Promise<void> {
    const account = await lockAccount(db, userId);
    const bikeCount = await db.bikes.count({ where: { user_id: userId } });
    refuseOverLimit(hasPro(account.entitlement, new Date()), account.bike_limit, bikeCount);
  }

  // One Key ever; it replaces any paid Pro except one that still renews (ADR 0049).
  async redeemKey(userId: number, code: string): Promise<ResponseBillingMeDto> {
    const before = await this.prisma.$transaction(async (db) => {
      const account = await lockAccount(db, userId);
      const now = new Date();
      if (isRenewingPaid(account.entitlement, now)) throw new ConflictException('ALREADY_PRO');
      if (hasUsedKey(account)) throw new ConflictException('KEY_ALREADY_USED');

      const key = await lockKey(db, code);
      const uses = await db.users.count({ where: { bike_key_id: key.id } });
      if (uses >= key.max_accounts) throw new ConflictException('KEY_USED_UP');

      await db.users.update({ where: { id: userId }, data: { bike_key_id: key.id } });
      await writeKeyEntitlement(db, userId, keyEntitlement(key, now));
      return account.entitlement;
    });

    await this.announceUnlock(userId, before);
    return await this.me(userId);
  }

  // The store hears first, so its refusal leaves the state as it was.
  async changePaid(userId: number, change: PaidChange): Promise<ResponseBillingMeDto> {
    await this.prisma.$transaction(async (db) => {
      const { entitlement } = await lockAccount(db, userId);
      if (!mayChange(entitlement, change, new Date())) throw new ConflictException(CHANGE_REFUSED[change]);

      await this.stores[entitlement.source][change](entitlement);
      await db.pro_entitlements.update({ where: { user_id: userId }, data: { state: CHANGE_TO[change] } });
    });

    return await this.me(userId);
  }

  // Called in the transaction that saves an answered turn; a new month starts the count again.
  async countAiQuestion(db: Prisma.TransactionClient, userId: number): Promise<void> {
    const month = aiMonthStart(new Date());
    await db.$executeRaw`
      UPDATE users SET
        ai_questions_used = CASE WHEN ai_questions_month = ${month} THEN ai_questions_used + 1 ELSE 1 END,
        ai_questions_month = ${month}
      WHERE id = ${userId}
    `;
  }

  private async aiQuestionsUsed(userId: number, now: Date): Promise<number> {
    const count = await this.prisma.users.findUnique({
      where: { id: userId },
      select: { ai_questions_month: true, ai_questions_used: true },
    });
    return count === null ? 0 : aiQuestionsThisMonth(count, now);
  }

  private async readAccount(userId: number): Promise<Account> {
    const user = await this.prisma.users.findUnique({
      where: { id: userId },
      select: { bike_limit: true, bike_key_id: true, pro_entitlement: true },
    });
    if (!user) throw new NotFoundException('User not found');

    return { bike_limit: user.bike_limit, bike_key_id: user.bike_key_id, entitlement: user.pro_entitlement };
  }
}

type KeyEntitlement = Omit<pro_entitlements, 'user_id'>;

function keyEntitlement(key: bike_keys, now: Date): KeyEntitlement {
  return {
    source: 'key',
    state: 'key',
    started_at: now,
    period_end: key.pro_months === null ? null : addCalendarMonths(now, key.pro_months),
    grace_end: null,
    external_id: null,
    withdraw_until: null,
  };
}

async function writeKeyEntitlement(db: Prisma.TransactionClient, userId: number, data: KeyEntitlement): Promise<void> {
  await db.pro_entitlements.upsert({ where: { user_id: userId }, create: { user_id: userId, ...data }, update: data });
}

function entitlementView(entitlement: pro_entitlements): ResponseEntitlementDto {
  const { source, state, started_at, period_end, grace_end, withdraw_until } = entitlement;
  return { source, state, started_at, period_end, grace_end, withdraw_until };
}

// The link to a deleted Key is cleared, so the entitlement it wrote also counts.
function hasUsedKey(account: Account): boolean {
  return account.bike_key_id !== null || account.entitlement?.source === 'key';
}

function isRenewingPaid(entitlement: pro_entitlements | null, now: Date): boolean {
  return entitlement?.state === 'renewing' && hasPro(entitlement, now);
}

function mayRedeemKey(account: Account, now: Date): boolean {
  return !hasUsedKey(account) && !isRenewingPaid(account.entitlement, now);
}

function refuseOverLimit(isPro: boolean, bikeLimit: number, bikeCount: number): void {
  if (!isPro && bikeCount >= bikeLimit) throw new ForbiddenException('BIKE_LIMIT_REACHED');
}

async function lockAccount(db: Prisma.TransactionClient, userId: number): Promise<Account> {
  const [account] = await db.$queryRaw<Omit<Account, 'entitlement'>[]>`
    SELECT bike_limit, bike_key_id FROM users WHERE id = ${userId} FOR UPDATE
  `;
  if (!account) throw new NotFoundException('User not found');

  const entitlement = await db.pro_entitlements.findUnique({ where: { user_id: userId } });
  return { ...account, entitlement };
}

// Locked until the redeeming transaction ends, so simultaneous requests cannot pass the cap.
async function lockKey(db: Prisma.TransactionClient, code: string): Promise<bike_keys> {
  const [key] = await db.$queryRaw<bike_keys[]>`
    SELECT * FROM bike_keys WHERE lower(btrim(code)) = lower(${code}) FOR UPDATE
  `;
  if (!key) throw new NotFoundException('KEY_NOT_VALID');

  return key;
}
