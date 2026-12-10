**What BikeCheck is**

BikeCheck is a digital service book for bicycles. Riders log services and part swaps with their date and cost, keep track of the parts mounted on each bike, and share the service history as a report (for a warranty claim, a workshop visit or when selling the bike). A mode for bike shops to log services on a customer's bike is planned.

We use Strava only for mileage tracking. Each part has a service interval (km for a chain, ride hours for a fork service). The rider pairs each bike with a Strava gear, and new rides add their distance, moving time and elevation to that bike's parts. This tells the rider when the next service is due (e.g. "chain: 210 km left") without typing in every ride. The service book works without Strava.

**How Strava data is used**

- Scopes: profile:read_all (to list the athlete's gear for pairing) and activity:read_all (so private rides also count toward wear).
- Strava data is shown only to the athlete who owns it, never to other users or shops. It is never used for AI or model training, and never sold or shared.
- New rides arrive via webhook and each activity is fetched once. No polling, no history re-downloads.
- Route maps are cached for at most 7 days. Activity titles are not stored.
- Disconnecting revokes the token, and all Strava data is deleted on deauthorization.
- Rides link back with "View on Strava", and the Connect button follows the Strava brand guidelines.
