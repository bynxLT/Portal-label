# AHD-0.0.16 update steps

1. **Database first.** Supabase > SQL Editor > New query. Paste all of `supabase/update-0.0.16.sql` > Run.
2. **Website files.** Replace `app.js`, `styles.css`, and `index.html`. Add the new `assets` folder (it holds the TooLost logo). Keep your own `config.js`. Upload the WHOLE project folder to Netlify (Deploys tab), then refresh with Ctrl+Shift+R.
3. **Test.**
   - Top left shows your photo and name. Click it to open your own artist page.
   - Edit profile: set a display name, tick Rapper and/or Producer, and add a photo.
   - Settings > Appear offline, then check from a second account that you show as offline.
   - New release: choose TooLost or LANDR. Admin can switch it on each release.
   - Artist pages: click any artist name (in Messages, search results, or the admin Artists tab).

## Notes
- Online means active in the last 3 minutes. Pages send a quiet signal every minute while open.
- Milestone badges are worked out by the database, so they can't be faked. Rapper and Producer are chosen by the artist.
- The LANDR badge is plain text for now. Send me the LANDR logo file and I'll swap it in.
