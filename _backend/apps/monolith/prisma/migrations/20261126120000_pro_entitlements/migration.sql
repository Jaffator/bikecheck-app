-- One Pro Entitlement per account, whoever gave it (ADR 0049). No Key was redeemed in production: nothing moves.
CREATE TYPE "pro_source" AS ENUM ('key', 'stripe', 'google_play');
CREATE TYPE "pro_state" AS ENUM ('renewing', 'cancelled', 'payment_failed', 'key');

CREATE TABLE "pro_entitlements" (
    "user_id" INTEGER NOT NULL,
    "source" "pro_source" NOT NULL,
    "state" "pro_state" NOT NULL,
    "started_at" TIMESTAMPTZ(6) NOT NULL,
    "period_end" TIMESTAMPTZ(6),
    "grace_end" TIMESTAMPTZ(6),
    "external_id" VARCHAR,
    "withdraw_until" TIMESTAMPTZ(6),

    CONSTRAINT "pro_entitlements_pkey" PRIMARY KEY ("user_id")
);

ALTER TABLE "pro_entitlements" ADD CONSTRAINT "pro_entitlements_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Null gives Pro with no end.
ALTER TABLE "bike_keys" ADD COLUMN "pro_months" INTEGER DEFAULT 3;

ALTER TABLE "users" DROP COLUMN "pro_since";
