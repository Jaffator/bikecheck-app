# BikeCheck

BikeCheck tracks bikes, the components mounted on them, and the maintenance performed on those
components. Ride data synced from Strava accumulates wear per component, which lets the app tell
the owner when a part needs attention.

## Language

### Bikes and parts

**Bike**:
A single bicycle owned by a user. Carries its own odometer (`total_km`, `total_time_min`).

**Bike Weight**:
What the bike itself weighs, typed in by its owner and shown on the bike's detail. Never measured
or derived — a bike with no weight on record shows a dash rather than a zero.
_Avoid_: Weight on its own (ambiguous — see Rider Weight)

**Rider Weight**:
What the rider weighs, held on the user and fed into the wear calculation. A different number from
Bike Weight, living on a different row, and the two are never read for one another.
_Avoid_: Weight on its own

**Total Elevation**:
How much a Bike has climbed, accumulated from rides as they arrive. Joins the odometer as a reading
the Bike carries rather than one its components do. Not backfilled (ADR 0014), so a Bike ridden
before the reading existed reads lower than it has truly climbed.
_Avoid_: Elevation gain, ascent

**Unassigned Ride**:
A ride from the Ride Source that arrived without a Bike the app could recognise — its gear is
unpaired, it has none, or the source carries no gear at all (Garmin) and the owner rides more than
one Bike. Counts toward no odometer and wears no part until the owner gives it a Bike or dismisses
it. Pairing a Bike gives it that gear's Unassigned Rides on its own. Survives disconnecting the
Ride Source.
_Avoid_: Pending ride

**Manual Ride**:
A ride the owner types in (distance, moving time and, if known, how much it climbed, on a chosen
Bike) instead of one that arrives from a connected service. Having no route, the wear it puts on
each part is an estimate; it then counts and wears like any other ride.
_Avoid_: Odometer reading, manual km, custom ride

**Ride Source**:
The one connected service (Strava or Garmin) an account takes its rides from. An account has at
most one at a time, so no ride arrives twice; Manual Rides can be added alongside it.
_Avoid_: Integration, provider, sync source

**Ride Origin**:
Where a single ride came from: Strava, Garmin, or a Manual Ride. Decides what the AI may read of
it — never a Strava ride.
_Avoid_: Ride source (that is the account's connection), ride type

**Strava Waitlist**:
Riders who asked to connect Strava while every athlete place Strava allows the app was taken, to be
told when one opens. Doubles as the demand BikeCheck shows Strava when asking for more places.
_Avoid_: Queue, Strava backlog

**Archived Bike**:
A Bike its owner has taken out of use. It leaves the garage, the dashboard and every list and
total, keeps its whole history, and is reached only through the archive. Reversible, and nothing
expires it. Read-only while archived, and unpaired from Strava (ADR 0024).
_Avoid_: Deleted bike, retired bike, bin

**Pro**:
Any number of Bikes in use and AI chat with no monthly limit. An account has it either paid for or
from a Key, as long as its Entitlement runs. Belongs to the account, not the device.
_Avoid_: Premium, subscription

**Entitlement**:
The account's one record of Pro: where it came from (a Key, Stripe or Google Play), its state
(renewing, cancelled, payment failed, key) and its dates. Has Pro while it has no end, its period has
not ended, or a 7-day grace after a failed payment still runs. Ended is read from the dates, never
stored; an account that never had an Entitlement has not ended Pro. Kept after it ends (ADR 0049).
_Avoid_: Subscription, licence

**Free**:
What an account without Pro is on: one Bike and 100 AI questions a month. Every Bike it has counts,
archived ones included; only Deleting a Bike frees its place. At the limit nothing but adding a Bike
is refused: restoring an Archived Bike always works, and an account over the limit keeps them all.
_Avoid_: Trial, basic plan

**Key**:
A code the owner sends privately to early users, which gives an account Pro for free for the Key's
own number of calendar months, three by default, from the day it is entered (ADR 0049). One Key is
shared by many accounts, up to its own cap; an account uses one ever, and a deleted account gives its
use back. It replaces paid Pro that is cancelled, unpaid or ended, never paid Pro that still renews.
Changing, switching off or deleting a Key never takes back what it gave.
_Avoid_: Promo code, voucher, coupon

**Locked Bike**:
A Bike beyond the free ones on an account without Pro: the free ones are the first added, as many as
the account's bike limit, one unless raised by hand. It stays in the garage, greyed out, and does
nothing until unlocked: no wear, no notifications, no place in lists or totals. Rides on it while
locked wait as Unassigned Rides and land on it once it is unlocked. Unlike an Archived Bike, it is
not the owner's act. An Archived first Bike keeps its free place; only deleting it frees that place,
for the oldest remaining Bike. Only an account whose Pro has Ended has them, paid or from a Key; an
account that never had Pro locks nothing, even over the limit.
_Avoid_: Inactive bike, disabled bike

**Deleting a Bike**:
Destroying a Bike and everything belonging to it — its Rides, Services, parts and setups. Reachable
only from the archive and only after the owner types the bike's name, so the irreversible act is
always preceded by the reversible one. Frozen Reports are not destroyed with it (ADR 0024).
_Avoid_: Hard delete, purge, permanent archive

**Deleting an Account**:
Destroying the rider and everything that was theirs — every Bike with all of it, their Rides, their
own Component Types and Actions, their Reports and their chat Conversations. Unlike Deleting a Bike it has no
reversible act before it: an account is never archived, because an archived account would mean the
personal data of someone who asked to be deleted is still in the database (ADR 0028). The ceremony
is the same one — the owner types their email back — and the sheet counts what goes before asking.
Share Links die with it, so a link already handed to a buyer stops answering.
_Avoid_: Deactivate, close the account, anonymise

**Component Type**:
A kind of part that can be mounted on a bike — Chain, Fork, Brake Caliper. A catalogue entry,
not a physical object. One an owner names themselves is theirs, outlives every part that used it,
and leaves their catalogue only when they remove it (ADR 0021).
_Avoid_: Part type

**Component Category**:
The grouping a component type belongs to — Drivetrain, Brakes, Suspension. The first thing a user
picks when recording a service.
_Avoid_: Group, component group

**Mounted Component**:
One physical part on one bike, with its own wear accumulators. Replacing a part ends one mounted
component and begins another, even when the new part is identical. Named by its Component Type while
work is being recorded — the user is looking for the fork — and in full, type and description
together, when a Service is read back.
_Avoid_: Component (ambiguous — could mean the type)

**Unserviced Component**:
A Mounted Component no Service has yet recorded work against. Its readings may still be corrected
and the row deleted outright, because nothing has frozen a Wear Baseline against it. The first
Service to touch it settles it (ADR 0016): from then on the part can only be dismounted, never
deleted or rewritten.
_Avoid_: Draft component (Draft already means the wizard's Draft Block), new component

**Slot**:
A place on a bike a part occupies — the bike, the Component Type and the position together. At most
one active Mounted Component holds a slot (ADR 0020), so a bike cannot carry two chains, while a
type that sits on both ends carries one part per side. A part recorded with no position holds the
slot for no position, leaving front and rear open.
_Avoid_: Position on its own (that is only the side, one third of the key), mount point

**Dismount**:
Taking a part off a bike while keeping everything it did. The Mounted Component stops accumulating
and leaves the build, and its wear history stays readable against the bike it served. What a
Replacement does to the old part (ADR 0003), and what an owner does by hand when a part comes off
with nothing fitted in its place. Frees the Slot, which is what separates it from a Replacement:
Dismount leaves the slot empty, a Replacement changes what fills it. Distinct from deleting a
Mounted Component, which is only offered while it is still Unserviced. The schema calls the moment
`removed_at`.
_Avoid_: Remove (that is deleting a row that should never have existed), retire (a dismounted part
may be fitted to another bike)

### Maintenance

**Service**:
One maintenance occasion on one bike — a workshop visit or an evening in the garage. Carries the
date it happened, a note, a total cost and any attachments. The unit a user thinks in: one visit,
one receipt.
_Avoid_: Event, bike event, service event. The database calls the parent row `events_bikes` and its
line items `event_actions_done`, so "event" in conversation means the opposite of what it means in
the schema.

**Action**:
One item of work within a service — Chain Replacement, Bleed, Fork Full Service. Drawn from a
catalogue that knows which component types each action applies to.
_Avoid_: Task, job, event

**Action Tag**:
A sub-item describing what an action includes — "Dust seals replacement", "Piston Lube". Describes
the action itself, so it is catalogue data and is never stored per service (ADR 0004). In the wizard
each tag is a chip the user takes or gives back; what is taken joins the Custom Note to make the
Action Note when the Service is saved (ADR 0007). Most tags are seeded, but a user can add tags of
their own to any action, which only they are offered and only they can delete (ADR 0008).

**Custom Note**:
What the user typed against one Action, and only that — nothing is written here on their behalf.
Lives in the wizard alone: it is never stored, because saving composes it into the Action Note.

**Action Note**:
What was done on one occasion, against one Action — the Custom Note followed by the tags taken,
joined into one piece of prose when the Service is saved. Once stored, what a tag contributed is
indistinguishable from what was typed. Distinct from the Service's own note, which covers the whole
occasion.

**Replacement**:
An action that swaps a part out. Ends the old mounted component and begins a new one; it is not an
edit of the existing part. Every Component Type has exactly one, named after the part it replaces
(ADR 0022) — `Fork Replacement`, `Rim Replacement` — so choosing the action is choosing the part.
An action that swaps a sub-part the app does not track, such as a hose, a bearing or an AXS cell, is
ordinary work rather than a Replacement: it would otherwise end the part it sits on.
_Avoid_: Swap (that is a sub-part job, which is not a Replacement)

**Service Date**:
When the work actually happened, which may be earlier than when it was recorded.
_Avoid_: Created at (that is when the record was written)

**Place**:
Where a Service was done: **Home**, or **Shop** with an optional shop name the owner typed.
Belongs to the occasion, like the Service Date (ADR 0002). A shop is a name on the Service, not an
entry in a list (ADR 0037). A Service recorded before the Place existed has none, which is not Home.
_Avoid_: Location (rides have one), workshop, venue

**Category Block**:
The Actions recorded against one Component Category within one Service. A wizard-only grouping —
nothing in the schema represents it, and every block's actions land in the same Service (ADR 0002).
_Avoid_: Sub-service, service part

**Draft Block**:
The Category Block being worked on, which reaches the Service only when the user confirms it. Either
a category being added or one the Summary sent the user back to correct (ADR 0006). Phone only: on
desktop a ticked Action is in the Service at once (ADR 0035).

**Summary**:
The step where a Service is assembled and saved — its date, note, total cost, attachments and the
list of Category Blocks. The wizard's hub: the only way on, and the place another Action is added
from (ADR 0006). On desktop it is a panel beside the actions rather than a step (ADR 0035).
_Avoid_: Review (it is where work is added, not only checked)

**Month Group**:
The Services sharing a calendar month of their Service Date — the division the full history
reads in. A view-only grouping; nothing in the schema represents it, and a Service with no
Service Date belongs to no month.
_Avoid_: Period, section

**History Totals**:
What the service history currently on screen adds up to — total spend, how many Services, and
how many Replacements. Always read under the filter the list itself runs on: one bike or all of
them, one Period or all time.
_Avoid_: Summary (that is the wizard's hub step), Overview

**Period**:
The span of days a reading is taken over — the service history and its History Totals, and Home's
figures and charts. A Service belongs to its Service Date's day, a ride to the UTC day it started
on; a ride with no start belongs to no Period. Either end may be left open; both open is all time,
which is the only Period that counts a Service carrying no Service Date — such a Service falls in
no bounded Period. Home offers this month, the year and all time, which for rides begins on the
day of the garage's earliest ride, or a custom Period: any span of days the rider picks.
_Avoid_: Range, timeframe

**Equivalent**:
A Period's distance or climb read against one fixed yardstick known the world over — the
Earth's circumference for distance, Everest for climb — the same for every rider wherever they ride. Read as a share until the yardstick is reached, then
as how many whole times it has been covered.
_Avoid_: Benchmark, comparison (that is the previous Period's reading)

**Comparison**:
A Period's reading set against the previous Period of the same kind, counted up to the same day —
the 1st to the 3rd of November against the 1st to the 3rd of October. A custom Period is read
whole: a calendar month against the month before, a calendar year against the year before, any
other days against the same number of days right before. All time has no previous Period and so no
Comparison; a previous Period with nothing in it gives no share either.
_Avoid_: Delta, trend, growth

**Wear Baseline**:
A component's accumulators frozen at the moment of a service, so "how far since this was last
done" can be measured per action. Accumulators keep growing; the baseline is what they are
measured against.

**Service Interval**:
How much wear may pass before an action is due again — expressed in kilometres, minutes or health
index, depending on the action. The bike's own plan is seeded when the bike is created and never
edited; a reading measures against that plan unless its Tracked Action carries an Interval Override.

### Service Tracking

**Service Tracking**:
Reading each Tracked Action as a percentage of the way to being due, and telling the owner when it
matters. Everything it reports is derived at the moment of the read; nothing about a reading is
stored (ADR 0026).
_Avoid_: Maintenance tracking, wear tracking (that is the accumulators, which Service Tracking reads)

**Tracked Action**:
One mounted part paired with one action the bike keeps a Service Interval for — the unit Service
Tracking measures. A part and an action, never an action on a bike, so two tyres are two Tracked
Actions (ADR 0027). A pairing the bike keeps no Service Interval for is not one at all.
_Avoid_: Due item, maintenance item, service item

**Attention Level**:
How much attention one Tracked Action is asking for, from its percentage: very good below 60, good
60–74, warning 75–89, critical 90–99, overdue at 100 and above. One step per stop of the colour
ramp, so the word and the colour never tell two different stories (ADR 0034). The app speaks from
warning up; the two below it are a colour and nothing more.
_Avoid_: Health level, severity, status

**Band**:
The step of the percentage a Tracked Action has already announced — 0, 75, 90, then 100 and every
ten above it. Not the same as the Attention Level, at either end: very good and good share band 0
because neither announces, and past 100 one level spreads over every band above it, so 110% and
240% are both overdue and announce separately (ADR 0034). Moves up or down with the reading; moving
down re-arms the next crossing.
_Avoid_: Threshold, step, tier

**Interval Override**:
A Service Interval the owner set on one Tracked Action, standing in for the bike's plan on that part
alone — the number only, never the axis. Carried to the new part by a Replacement, so it outlives
the part it was set on (ADR 0033). Cleared, the bike's plan applies again.
_Avoid_: Custom interval, per-part interval

**Muted**:
A Tracked Action whose announcements the owner turned off. Only the announcement stops — the
reading, its colour and its place on the dashboard all stand, and the band already announced keeps
moving silently, so unmuting is quiet rather than a backlog. Carried to the new part by a
Replacement, like an Interval Override.
_Avoid_: Snoozed, disabled, ignored, untracked

**Plan**:
The day an owner means to do one Tracked Action — a day and nothing more. It puts nothing off: the
reading, its colour, its band and its announcements stand as they are, and a planned Tracked Action
stays on every list with its day beside it. Cycle state, like the announced band: a Service that
records the Action after the plan was set ends it, and a Replacement never carries it to the new
part. A day that has passed stays until the Action is recorded, the plan moves or it is removed
(ADR 0038).
_Avoid_: Schedule (reads as recurring), appointment, reminder (nothing reminds), postpone

**Descent Time**:
The minutes a ride spent moving downhill — the same downhill splits the brake pad wear index counts.
Paced against that index over the bike's latest rides, it says how much descent a pad has left
(ADR 0040). Rides imported before it was kept have none and are left out.
_Avoid_: Downhill time, descent metres (the index is not metres)

### Setup

**Setup**:
The numbers a Bike is ridden at — tyre pressures, suspension pressures, tokens, clicks and sag.
Belongs to the Bike, not to the parts it is dialled into: replacing a fork leaves the Setup as it
was, and which sections it has — tyres, fork, shock — follows the bike's own suspension rather than
what is mounted (ADR 0029). Read through Setup Profiles, never on its own.
_Avoid_: Settings (that is the app's), tune, configuration

**Setup Profile**:
One named Setup a Bike keeps alongside others — Trail, Race, Park. Named by the owner, and a bike
begins with one so nothing has to be named before it is written down. Holds a single state and
one note: changing it rewrites it, and there is no history behind it — an owner who wants to keep
what a profile was makes another profile, usually as a copy of it. Any profile can be deleted, the
last one included; the bike then starts over with one.
_Avoid_: Preset, mode, variant, setup version

**Tyre Pressure Unit**:
The unit — bar or psi — an owner reads and types tyre pressures in, chosen once for the whole
account rather than per bike or per field. Suspension pressure is not subject to it: a fork or
shock is always read in psi, because that is what every shock pump shows.
_Avoid_: Unit system, metric/imperial (nothing else in the app switches with it)

**Clicks**:
Where a damper adjuster stands — rebound, low-speed or high-speed compression — counted from fully
closed: the dial turned to its stop, then each click back out. One convention for every adjuster,
so 8 clicks means the same thing on every fork and shock in the app.
_Avoid_: Clicks from open, turns, position

### Sharing

**Report**:
A frozen document made from what the owner selected, shared outside the app. Its contents never
change after it is made — the Services it was built from may be edited or deleted afterwards, and
the Report still reads as it did the day it was made. A new one is a Service Report or a Bike Report;
Period Reports and BikeChecks already made stay as they are, but no new ones are written.
_Avoid_: Export (that is the act, not the thing), snapshot, share

**Service Report**:
A Report covering one Service — the doc a workshop or a warranty claim asks for.

**Bike Report**:
A Report describing one Bike: always its photo and details, and at the owner's choice its mounted
components and its Services within one Period, with their History Totals. The app calls it Report
kola. An empty history is no reason to refuse one, as the bike alone is a document. It replaced the
Period Report and the BikeCheck.

**Period Report**:
An older kind of Report, no longer made: the Services of one Bike within one Period, with their
History Totals, and at the owner's choice the bike's mounted components with their wear and last
service. One already made keeps its link and its frozen heading, but the app calls it Report kola,
and link previews and the chat call it a Bike Report.
_Avoid_: History report, multiple report

**BikeCheck**:
An older kind of Report, no longer made: a Bike and everything mounted on it. One already made is
treated as a Period Report is: same link, same frozen heading, and Report kola in the app. Everywhere
else BikeCheck is the app's name, never a document's.

**Export**:
The act of making a Report: choosing what it covers, reading it back and creating it. What the
owner does; a Report is what results.

**Share Link**:
The public address a Report is read at. A Report has one from birth, but it stays closed until the
owner publishes it, and the owner can revoke it afterwards — a revoked link is gone for good, and a
new one means a new Report. Downloading a Report as a PDF does not open its Share Link.
_Avoid_: Public URL, share url, token

**Public Profile**:
The live page of one account's garage at `/u/<handle>` — what is there now, read when opened. The
opposite of a Report: nothing is frozen, and switching it off takes effect on the next request.
Every account may keep exactly one.
_Avoid_: Live report, public page, published profile

**Handle**:
The name in a Public Profile's address, chosen by the owner: 3–30 characters, letters, digits, dash
and underscore, starting with a letter or digit, stored lowercase and matched whatever the case it
is typed in. Brand words and the app's own routes are reserved. Renaming is free and immediate — the
old Handle stops answering and may be taken by anyone.
_Avoid_: Username (that is the Strava field), nickname, slug, alias

**Visibility**:
Who may open a Public Profile: **Off** (nobody, not even a Follower — the settings and the Handle
stay), **Followers only** (approved Followers, inside the app; the web address answers to no one) or
**Public** (anyone at the address). One switch, set only in the share drawer.
_Avoid_: Private (Off is a Visibility, not a privacy setting), privacy, status

**Figures Consent**:
The owner's yes to letting readers see the km and time that come from Strava rides: on a Public
Profile (any reader but the owner) and on a Report's Share Link (page and PDF). Without it the
figures are left out and the rest goes out as usual. Offered ticked where the owner goes Public or
publishes a link, kept with that profile or that Report, and the owner's own view and file always
carry the figures.
_Avoid_: Strava consent, data consent

**Shared Bike**:
A bike the owner lets out on their Public Profile — every bike is one until its switch is turned
off. An archived bike is never shown whatever its switch says, and comes back as it was set when
un-archived.
_Avoid_: Public bike, visible bike, published bike

**Last Updated**:
When a Public Profile last changed, as read on its page: the newest of the profile's own settings,
its Shared Bikes, their mounted components and their Services. Reading the page does not move it.
_Avoid_: Modified, last activity, last seen

**Follower**:
An account whose Follow Request the owner accepted, or one that followed a Public profile — there
it takes at once. May open a Followers-only profile inside the app, for as long as the owner keeps
it: the owner may remove a Follower at any time, and the Follower is told nothing.
_Avoid_: Friend, subscriber, contact

**Follow Request**:
One account asking to become a Follower of another; pending until the owner accepts or refuses it.
A Public profile needs none — following it is immediate, and a profile turning Public accepts every
request still waiting.
_Avoid_: Friend request, invitation, subscription

**Discoverable**:
A Public Profile that answers inside the app — Followers only or Public. An Off profile is not, and
neither is a Handle nobody holds: the two are indistinguishable to anyone but the owner.
_Avoid_: Listed, searchable, indexed

### Account

**Verified Email**:
An address that has been shown to belong to the person behind the account — either they opened the
link sent to it, or Google vouched for it at sign-in. One rule for every way in — there is no
account that is usable and unverified, so anyone signed in can be written to. The only address the app will ever write to.
_Avoid_: Confirmed email, activated account

**Unverified Account**:
An account whose email is not yet verified. Cannot sign in and holds nothing, so it is a placeholder
rather than a locked account: whatever next arrives on that address with proof of ownership — a
Google sign-in with an address Google vouches for, a fresh registration — replaces it outright.
Born from a registration by name and password, or from the rare Google sign-in whose address
Google does not vouch for; every other Google sign-in is verified from birth.
_Avoid_: Pending account, inactive user (`is_active` means nothing here)

**Verification Email**:
The one email an Unverified Account receives — the link that verifies the address, and nothing else.
_Avoid_: Confirmation email, activation email

**Welcome Email**:
The email an account receives the moment it becomes usable: at creation when it is born verified,
on verification otherwise. Never sent to an Unverified Account.
_Avoid_: Onboarding email, signup email

**Welcome**:
The slides explaining what the App is for, shown once.
_Avoid_: Walkthrough, tutorial, tour

**Hint**:
A one-time bubble explaining one thing on one screen.
_Avoid_: Tooltip, coach mark

**Notification Email**:
A notification carried to the inbox as well as to the lock screen and the bell — the same words,
sent the moment the notification is written, one email per notification. Only some kinds of
notification travel this way, and only while the owner keeps it switched on; a Verification Email
or a Welcome Email is not one, because neither is a notification.
_Avoid_: Email alert, digest (nothing is batched), mail notification

### Product

**Marketing Website**:
The public site that introduces BikeCheck to people without an account and leads them into the App.
Holds no sign-in and no rider's data.
_Avoid_: Landing page (that is the first screen after login), homepage, web

**App**:
Where a rider signs in and works with their bikes — in the browser or as the Android app.
_Avoid_: Web app, dashboard (that is one screen of it)

**Manual**:
A manufacturer's document about a part (owner's guide, service manual, spec sheet), which the AI
chat searches and cites by name and page. It belongs to one brand and, when known, a range of model
years; one with no years counts for every year.
_Avoid_: Docs, guide, RAG data, knowledge base

### AI chat

**Agent**:
One specialist of the AI chat that takes a question, or a part of one, and works it through with its
own Tools. Always shown named, as text: Agent Mechanik (garage, the owner's bikes, parts and
services), Agent Diagnostik (what is wrong), Agent Kompatibilita (what fits the bike), Agent Nákupčí
(where to buy), Agent Hledač · `<source>` (one bazaar or shop, under the Nákupčí), and Agent
Rozcestník (the router that hands the question on; admins only). No icons (ADR 0051).
_Avoid_: Bot, assistant, worker, Garáž (now Mechanik), Hledání (now Hledač), orchestrator in the UI

**Tool** (cs **Nástroj**):
One thing an Agent can do to the app or the web — read the garage, list parts, search the web. A
regular user sees each call as one sentence in the right tense, never its name; admins see the name,
arguments and result.
_Avoid_: Function, action (that is Maintenance)

**Run Timeline**:
The tree above an answer of which Agents worked and which Tools they called, each with its start
and end (and, for admins, its result), opened by "Rozumím: …". Grows live while the answer is
made, collapses to one line when done, and is rebuilt the same from the saved answer after a reload
(ADR 0051).
_Avoid_: Progress line, "How I got there", trace (that is the stored data behind it), log

**Conversation** (cs **Konverzace**):
One topic of an owner's AI chat: its questions and answers, titled by the router on the first
question and renameable. An owner has any number; the model sees only the history of the one it
answers in, and a pause belongs to its Conversation. At most one answer is made per owner at a time,
whichever Conversation it is in. Deleted hard, one or all (ADR 0053).
_Avoid_: Thread, chat (that is the whole feature), session, history (that is the list of them)

**Card** (cs **Karta**):
A small block of data under an answer: wear bars (`wear`), what was verified and what is missing
(`checklist`), or 2-4 replies to send with one click (`choices`). The Agent picks the Card and what
goes in it; the server fills every number. Each Agent offers only its own types (ADR 0054).
_Avoid_: Widget, attachment, tile, quick reply (that is one `choices` Card)
