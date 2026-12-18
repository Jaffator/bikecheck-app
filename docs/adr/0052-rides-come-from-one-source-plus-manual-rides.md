# Rides come from one Ride Source, plus Manual Rides

Strava caps the app at 10 connected athletes and keeps answering the capacity request with a generic
rejection, so Strava alone cannot carry riders beyond the tenth.

**An account takes rides from at most one Ride Source, Strava or Garmin, and the owner can add Manual
Rides alongside it.** Connecting the second service means choosing which one feeds rides; the other is
disconnected. A ride arriving twice is ruled out by the setup rather than detected.

**A Manual Ride carries distance, moving time and, optionally, the climb.** With no route, the
per-part wear is estimated: drivetrain grows by the whole distance, suspension by a fixed share of
the moving time, brake pads from the climb taken as the descent. Without a climb the pads do not move.

**A Garmin ride carries no gear**, so it goes to the owner's only active Bike, or arrives as an
Unassigned Ride when there are more.

**Every ride keeps its Ride Origin** (Strava, Garmin, manual). The AI may read Manual Rides; Garmin
rides only once Garmin's licence is read and allows it; Strava rides never (ADR 0047). A Bike's totals
mix origins, so they stay out of the AI.

When every Strava place is taken, the app replaces the Connect button with the Strava Waitlist, which
also serves as the demand shown to Strava in the next request.

## Considered options

- **Both services connected, duplicates detected** (same start ±2 min, distance ±5 %): handier for a
  rider with a Garmin that forwards to Strava, but split or trimmed activities slip through and wear
  is counted twice. Can be added later.
- **Odometer reading instead of Manual Rides**: less typing, but no time, so suspension and brake
  intervals would stand still. May come back as a shortcut that writes one Manual Ride from the gap.
- **Manual Ride wears only distance and time**: chains, forks and pads would never raise attention.
- **Pairing Garmin rides by device, or a default Bike**: one head unit often serves several Bikes, and
  a default Bike quietly puts kilometres on the wrong one.
- **Apple Health / Health Connect, paid aggregators**: the first needs the native apps, the second
  costs more than an app with no riders can carry.
