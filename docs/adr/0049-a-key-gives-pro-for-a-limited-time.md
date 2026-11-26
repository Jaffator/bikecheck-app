# A Key gives Pro for a limited time

ADR 0048 gave Pro from a Key with no end. Paid Pro now needs an end, a renewal and a grace after a
failed payment, and a Key forever gives away more than early users need to try Pro.

**A Key gives Pro for its own number of months, three by default, from the day it is entered.** Each
Key carries `pro_months`; null keeps a Key with no end for exceptions. Calendar months: a day the end
month lacks falls on its last day. An account uses one Key ever; after its Pro ends, only paid Pro is left.

**Pro is one Entitlement per account** (`pro_entitlements`): its source (key, stripe, google_play), its
state and its dates, written by whoever gave it. Has Pro is read from the dates alone, in one function:
no end, before `period_end`, or before `grace_end`. Ended is computed, never stored. The grace after a
failed payment is 7 days for both stores; a Key has none. `users.pro_since` is gone; no Key was
redeemed in production, so nothing moved.

A Key replaces paid Pro that is cancelled, unpaid or ended. Paid Pro that still renews refuses it
(`ALREADY_PRO`), so a rider never pays for months a Key covers.

The app reads the plan from one endpoint, `GET /billing/me`, which redeem also answers with.

## Considered options

- **Pro with no end from a Key** (ADR 0048): superseded here. Nobody had redeemed one in production, so
  no rider loses what they were shown.
- **A state column for Ended**: one more thing to keep in step with the dates; a missed write would
  leave a rider with Pro, or without it, on the wrong day.
- **A Key extending paid Pro**: two sources running at once and an end nobody could tell.

## Consequences

- Pro from a Key ends, so its Bikes beyond the free one become Locked Bikes, and the rider has to hear
  before it happens.
- Changing, switching off or deleting a Key still never takes back Pro already given; its months were
  fixed when it was entered.
- Stripe and Google Play write the same row; they add no rule of their own on who has Pro.
