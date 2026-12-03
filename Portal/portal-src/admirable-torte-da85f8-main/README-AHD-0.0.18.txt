ANA HILL DISTRIBUTION — AHD-0.0.18
Performance + Flex Mode restoration

WHAT CHANGED
- Restored artist-only Flex Mode in Settings.
- Flex Mode simulates $1,000–$9,999 and is clearly labeled as simulated.
- The real earnings amount remains visible alongside the simulated display.
- Flex Mode is stored locally per signed-in artist/device. It does not write to Supabase.
- Added Performance Mode (enabled by default) to reduce blur, shadows, animation, and background effects.
- Reduced glass blur from 22px to 10px in the standard visual mode.
- Added short in-memory caching for repeated Supabase reads and signed Storage URLs.
- Reduced unnecessary signed URL generation for dashboard and calendar views.
- Kept the previous dark glass sidebar layout and existing release calendar/profile/admin screens.
- Added protection against overlapping async page renders replacing a newer page.
- Weather refresh now pauses while the browser tab is hidden.

INSTALL
1. Back up your current site folder first.
2. Replace app.js, styles.css, and index.html with the files in this folder.
3. Keep your existing config.js unchanged.
4. Deploy the site to Netlify.
5. Hard-refresh the website: Ctrl+Shift+R on Windows.

DATABASE
This performance/Flex restoration does not require a new SQL migration.
If you have not yet applied the AHD-0.0.17 profile migration required by your existing 0.0.17 installation, that previous migration may still be required. Do not rerun SQL blindly; check your Supabase project first.

FLEX MODE
Artist dashboard > Settings > Flex mode > Turn on.
Use Reroll to generate another simulated amount. Turning it off returns the dashboard to the actual earnings figure. Each artist's setting is isolated by their Supabase user ID in that browser's local storage.

PERFORMANCE MODE
Settings > Performance > On/Off.
On is the default and disables the heaviest visual effects. Turn it off if you prefer the full glass effects.

IMPORTANT TESTS
- Sign in as an artist and verify Flex Mode on/off, reroll, and actual earnings display.
- Sign in as an admin and verify Flex Mode is not shown.
- Check dashboard, artists, releases, calendar, messages, and release detail pages.
- Test cover/track playback and admin downloads.
- Check the browser console for errors and test with your normal artist account before relying on the live site.

This package has passed a JavaScript syntax check. It has not been tested against your live Supabase project or Netlify deployment.
