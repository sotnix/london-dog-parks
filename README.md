# London dog parks

A map of dog parks, off-lead dog areas and paid secure dog fields in and around London, with filters for fully enclosed areas, small-dog safety, agility, water and more.

**Open the map:** https://sotnix.github.io/london-dog-parks/

- Search by postcode district, borough or park name, or tap **Near me** to use your location.
- 166 places compiled from OpenStreetMap, council pages, dog-walking guides and secure-field directories. Each entry lists its sources, a trust level and when it was last checked; "Likely enclosed" means unconfirmed.
- Map drawn from OpenStreetMap data © OpenStreetMap contributors (ODbL), built into the site so no map service or API key is needed. Dog park data partly from OpenStreetMap (ODbL).

## Android app

The `android-app/` folder packages this site as an Android app (Capacitor), with the map, data and Leaflet inside so it works offline. Reports need a connection.

- Every push to `main` that touches the site or app builds a new APK in GitHub Actions and attaches it to the [Android app release](https://github.com/sotnix/london-dog-parks/releases/tag/android). Open that page on your phone, download `london-dog-parks.apk` and install it (Android asks you to allow installs from your browser once).
- Each build installs over the previous one. The APK is signed with a fixed debug key kept in the repo, which is fine for sharing the APK directly but not for Google Play; Play needs a private upload key and an `.aab` build.
- Build locally (needs Node 24, JDK 21 and the Android SDK): `cd android-app && npm ci && node prepare-www.mjs && npx cap sync android && cd android && ./gradlew assembleDebug`.

## Reports, owners and admin

- Visitors get an invisible (anonymous) Supabase account the first time they post, so they can edit or delete their own reports later on the same phone or browser. Reinstalling the app or clearing site data loses that link.
- Database setup: `setup/supabase-reports.sql`, then `setup/supabase-review-owners.sql`. In Supabase, turn on Authentication → Sign In / Providers → "Allow anonymous sign-ins".
- Admin panel: [admin.html](https://sotnix.github.io/london-dog-parks/admin.html). Sign in with an email and password account that is listed in `public.admins`; you can see every report, hide or unhide it, and delete it.
