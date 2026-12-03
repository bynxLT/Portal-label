ANA HILL DISTRIBUTION — AHD-0.0.21
The Experience Update: default ambient music, artist directory, animated earnings, and PS5-inspired dashboard particles.

WHAT'S NEW
- Ambient background music is enabled by default on upgrade and for new users. Artists can still turn it off or adjust volume in Settings.
- Browser autoplay restrictions still apply: some browsers will only allow sound to begin after the user's first click, tap, or key press. AHD resumes the ambient soundtrack after that interaction.
- Added a People page to the artist navigation. Approved artists can browse the approved artist community, search by artist/display name, see online/offline and last-active status, open public profiles, and send/accept friend requests.
- The directory returns community profile fields only. It does not expose email addresses, earnings, or private account status.
- Artist earnings now have an animated cash-stack display. The exact currency amount remains visible. Flex Mode continues to be clearly labeled as simulated and never changes real earnings.
- Added a lightweight PlayStation 5-inspired floating particle effect to the artist dashboard profile hero.
- Existing AHD-0.0.20 GIF profile pictures/banners, Social, parties, DMs, releases, calendar, Flex Mode, and Performance Mode are retained.

INSTALLATION
1. Back up your current AHD website folder.
2. Open Supabase Dashboard > SQL Editor.
3. Run AHD-0.0.21-PEOPLE-DIRECTORY-MIGRATION.sql once. This expects the AHD-0.0.19/0.0.20 profile and presence schema to exist.
4. Replace app.js, styles.css, and index.html with the files in this folder.
5. Keep your existing config.js unchanged. Never put a service_role key in the browser.
6. Deploy to Netlify and hard-refresh with Ctrl+Shift+R.

PEOPLE DIRECTORY NOTES
- The migration adds public.get_artist_directory(text), a SECURITY DEFINER RPC that returns only approved, non-admin artist community fields.
- It uses existing public.app_can_use(), public.profiles, last_active, and appear_offline fields.
- Search is performed through the RPC. The directory is limited to 200 artists per result.
- No existing profiles, releases, messages, friends, earnings, or storage objects are deleted.

MUSIC NOTES
- The first AHD-0.0.21 visit enables ambient music once, including on existing installs. After that, the user's Settings toggle is respected.
- AudioContext playback may be blocked until a user gesture. AHD attempts playback on load and retries on pointer, touch, or keyboard interaction.

TEST WITH TWO APPROVED ARTIST ACCOUNTS
1. Confirm ambient music begins where autoplay is permitted, and otherwise starts after the first interaction.
2. Confirm Settings can turn music off and back on and adjust volume.
3. Sign in as an artist and confirm the People page appears in navigation.
4. Search for another artist, open their profile, and check online/offline status.
5. Send and accept a friend request from the People page.
6. Check that email, earnings, and private account status are not displayed in People.
7. Check that the dashboard earnings match the exact balance and that Flex Mode is still labeled simulated.
8. Check the animated cash stacks and dashboard particles on desktop and mobile.
9. Verify AHD-0.0.20 GIF avatars/banners, Social, parties, DMs, releases, calendar, Flex Mode, Performance Mode, and admin tools.

IMPORTANT
- JavaScript syntax and ZIP integrity have been checked. This package has not been tested against your live Supabase project or Netlify deployment.
- Run the SQL migration first. If Supabase reports an error, stop and share the full error before deploying the front-end files.
- Browser autoplay policies cannot be bypassed by a website; the first user interaction may be required before sound is audible.
