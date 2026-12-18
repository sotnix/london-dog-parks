# London dog parks

A map of dog parks, off-lead dog areas and paid secure dog fields in and around London, with filters for fully enclosed areas, small-dog safety, agility, water and more.

**Open the map:** https://sotnix.github.io/london-dog-parks/

- Search by postcode district, borough or park name, or tap **Near me** to use your location.
- 166 places compiled from OpenStreetMap, council pages, dog-walking guides and secure-field directories. Each entry lists its sources, a trust level and the date of its newest evidence (review or council page, OpenStreetMap edit, or website check); "Likely enclosed" means unconfirmed.
- Map drawn from OpenStreetMap data © OpenStreetMap contributors (ODbL), built into the site so no map service or API key is needed. Dog park data partly from OpenStreetMap (ODbL).

## Android app

The `android-app/` folder packages this site as an Android app (Capacitor), with the map, data and Leaflet inside so it works offline. Reports need a connection.

- Every push to `main` that touches the site or app builds a new APK in GitHub Actions and attaches it to the [Android app release](https://github.com/sotnix/london-dog-parks/releases/tag/android). Open that page on your phone, download `london-dog-parks.apk` and install it (Android asks you to allow installs from your browser once).
- Each build installs over the previous one. The APK is signed with a fixed debug key kept in the repo, which is fine for sharing the APK directly but not for Google Play; Play needs a private upload key and an `.aab` build.
- Build locally (needs Node 24, JDK 21 and the Android SDK): `cd android-app && npm ci && node prepare-www.mjs && npx cap sync android && cd android && ./gradlew assembleDebug`.

## Reports, owners and admin

- Anyone can read the map, comments and approved photos without an account. Posting a comment or report, adding photos or adding a place needs sign-in: "Continue with Google", or an email code (no password) as a backup. The Google button appears by itself once Google is switched on in Supabase. The same account works on the website and in the app, so people can edit or delete their own posts from any device.
- Database setup: `setup/supabase-reports.sql`, then `setup/supabase-review-owners.sql`, then `setup/supabase-community.sql`, then `setup/supabase-require-sign-in.sql`.
- Google sign-in setup (once):
  1. In [Google Cloud](https://console.cloud.google.com/), create a project, then open Google Auth Platform → Get started: app name "London Dog Parks", your email as support and contact email, audience External.
  2. Google Auth Platform → Audience → Publish app, so anyone with a Google account can sign in (only the basic email and profile are asked for, so Google doesn't need to review it).
  3. Google Auth Platform → Clients → Create client → Web application. Authorized JavaScript origins: `https://sotnix.github.io`. Authorized redirect URIs: `https://reduhdwzvyqahqyborzd.supabase.co/auth/v1/callback`. Copy the Client ID and Client secret.
  4. Supabase → Authentication → Sign In / Providers → Google: turn on, paste the Client ID and secret, save.
  5. Supabase → Authentication → URL Configuration: Site URL `https://sotnix.github.io/london-dog-parks/`, and Redirect URLs must include `https://sotnix.github.io/london-dog-parks/**` and `io.github.sotnix.londondogparks://auth` (the app comes back through this link; it opens Google in a browser tab because Google blocks sign-in inside app web views).
- Email-code setup:
  - Authentication → Emails → SMTP Settings: set up custom SMTP (for example Resend, Brevo or Postmark). Supabase's built-in sender only emails members of your Supabase team and only a few emails an hour, so visitors can't sign in without it.
  - Authentication → Emails → Templates → Magic Link: include the code, for example `<p>Your sign-in code: <b>{{ .Token }}</b></p>` (the app has no link handling, so it needs the code; on the website the link also works).
  - Authentication → URL Configuration: Site URL `https://sotnix.github.io/london-dog-parks/`.
  - Authentication → Sign In / Providers: Email on. "Allow anonymous sign-ins" can be turned off; the site no longer uses it.
- Admin panel: [admin.html](https://sotnix.github.io/london-dog-parks/admin.html). Sign in with an email and password account that is listed in `public.admins`; you can see every report, hide or unhide it, and delete it. The New places and Photos tabs list what visitors added; approve, hide or delete them there.

## Visitor places and photos

- "Add a place" on the map: visitors move the map so the pin sits on the spot, then give a name, type, fence, off-lead, features, description and up to 6 photos. Places get ids like `U12` and show with an "Added by a visitor" tag and their own trust filter.
- Any signed-in visitor can add photos to any place. Photos are shrunk on the device (1280 px main, 360 px thumbnail, location data removed) and stored in the public Supabase Storage bucket `photos`.
- New places and photos wait for admin approval; the poster sees their own straight away and can edit or delete them. An owner's edit to an approved place sends it back for approval. To publish without approval, change `community_auto_approve()` in `setup/supabase-community.sql` to return true.
- Comments: a report no longer needs a status, so visitors can leave a plain comment.
