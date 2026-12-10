# BikeCheck – Strava Developer Program resubmission

## App description (short)

BikeCheck is a bike maintenance tool. It tracks how much every part of a rider's bike has worn (chain, cassette, brake pads, tyres, fork and shock) and tells the rider when each one needs a service or a replacement. Strava is where the riding happens; BikeCheck is the workshop logbook that comes after it.

## What BikeCheck does that Strava doesn't

Strava records rides and shows a total distance per bike. It does not know what is mounted on that bike, how far each part has gone since it was fitted or last serviced, or when the next service is due. That is what BikeCheck does:

- **Part-level wear.** Each part has its own service interval, measured in the unit that fits it: drivetrain km for a chain, ride hours for fork and shock service, total km for pads and tyres. Every ride moves each part closer to its next service.
- **What needs attention.** One list across the whole garage shows the jobs that are due soon, with what is left ("Fork basic service – 2 h left", "Chain replacement – 210 km left") and a forecast date based on the rider's recent pace.
- **Service log.** The rider records a service or a part swap with its date and cost. This resets the wear on that part and builds a service history for each bike.
- **Ride check-in.** After a ride, the rider can note how the bike felt ("All good" or "Something's off": creaking, skipping gears, soft brakes). This links a fault to the ride and the parts it wore.

Without automatic ride data, a rider would have to type in every ride to keep the wear current, and nobody keeps that up. Strava is what makes the maintenance tracking accurate without any extra effort from the rider.

## How Strava data is used

- **Scopes:** `profile:read_all` to read the athlete's bikes (gear) for pairing, and `activity:read_all` so private rides also count toward wear. Private rides stay marked as private in the app.
- **Bike pairing:** the rider pairs each BikeCheck bike with a Strava gear. New rides on a paired bike are assigned automatically through the webhook. Rides with no gear or with an unknown gear wait in a "Pending" list until the rider picks the bike.
- **Shown data:** date, distance, moving time, elevation, speed and the summary route map of the rider's own rides. This data is used to compute part wear.
- **Only the owner sees it.** Strava data is never shown to other users. In a shared bike profile or an exported service report, ride figures appear only with the rider's explicit opt-in.
- **No AI over Strava data.** The app's AI features never receive Strava data.
- **Retention:** routes are fetched on demand and cached for at most 7 days. Activity titles are not stored.
- **Disconnect:** the rider can disconnect in Settings, which revokes the token. On deauthorization, all Strava-sourced data is deleted.
- **Attribution:** every ride links back to the activity with "View on Strava", and the connect button follows Strava's brand guidelines.

## Why we need more athlete capacity

[Fill in: current user count, growth, launch channels (App Store / Google Play / web).]
BikeCheck only adds value once a rider's rides flow in automatically. With a single-athlete limit, no new rider can connect Strava, and the maintenance tracking falls back to manual entry.

## Screenshots

| # | File | What it shows |
|---|------|---------------|
| 1 | 15-home-connect.png | Connect with Strava button (Home, not connected) |
| 2 | 09-gear-pairing.png | Pairing BikeCheck bikes with Strava gear |
| 3 | 01-home.png | Home: Strava sync status, rides to assign, monthly figures |
| 4 | 02-home-wear.png | Home: distance per bike, service forecast |
| 5 | 03-rides.png | Ride list with route thumbnails and View on Strava |
| 6 | 04-ride-detail.png | Ride detail: map, figures, wear this ride put on each part |
| 7 | 06-pending.png | Pending rides waiting for a bike |
| 8 | 07-pending-assign.png | Assigning a pending ride to a bike |
| 9 | 10-bike.png, 11-bike-service.png | Bike detail: Strava pairing, service tracking per part |
| 10 | 12-service.png | Service: needs attention, service log |
| 11 | 13-settings-connected.png | Settings: connected athlete, Disconnect |
| 12 | 16-desktop-home.png, 17-desktop-rides.png | Web app: Home and ride table |
