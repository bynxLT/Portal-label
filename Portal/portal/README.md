# Ana Hill artist portal 1.0

A simple portal for Ana Hill Music Group, Copyright Kids Group and Dead School Girls Recordings.

**Artists:** Balance (with statement and payout requests), Submit music, My releases, Profile.
**Label (you):** Artists (approve sign-ups, post earnings), Releases (review and update status), Payouts (mark paid or decline).

It replaces the old AHD portal but uses the **same Supabase project**, so existing
accounts, releases and uploaded files carry over. Friends, messages and the other
social features from the old portal are not part of this version.

## Install (about 15 minutes)

1. **Back up first.** In Netlify, note your current deploy (Deploys tab) so you can roll back if needed.
2. **Update the database.** Supabase > SQL Editor > New query. Paste all of `supabase/portal-1.0.sql` and click **Run**. Then do the same with `supabase/portal-1.1.sql` (it adds the Compilation release type and the extra release details the release maker saves).
   - It only adds things: payout fields, a statement table, a payout-requests table and a few functions.
   - Anyone's old single "earnings" number becomes an **Opening balance** line on their statement.
   - It also replaces the rules for *editing* profiles so only you (the admin) can change an artist's status. Artists edit their own name and payout details through the portal.
   - If Supabase shows an error, stop and send it to Claude before deploying.
3. **Deploy the website.** Netlify > your site (anahilldistro) > Deploys > drag this whole `portal` folder onto the upload box.
4. **Check the address.** Supabase > Authentication > URL Configuration: Site URL should be `https://anahilldistro.netlify.app` (or your own domain later). Password-reset and verification links use it.
5. Open the site and hard-refresh (Ctrl+Shift+R).

## Test before telling artists
1. Sign in with your admin account. You should land on **Artists**.
2. Open an artist, post a small "Adjustment" (e.g. 30.00), then remove it.
3. In a private window, sign in as a test artist (or create one and approve it from Artists > New sign-ups).
4. As the artist: set a payout method in Profile, submit a short single, request a $25 payout once you've posted at least $25.
5. As the label: open Releases, play the audio, set the status and leave a note. Open Payouts and mark the request paid. The artist's statement should show the payout.

## Good to know
- **Upload size:** `config.js` sets `MAX_UPLOAD_MB = 50`, matching Supabase's free plan. WAV albums often need more: upgrade Supabase, raise the bucket limit in Storage, then raise this number.
- **Install as an app:** on a phone, open the site and choose *Add to Home Screen* (iPhone: Share menu; Android: browser menu). It opens full screen with the Ana Hill icon.
- **Emails:** before launch, connect your own email sender in Supabase > Authentication > SMTP Settings (for example Resend). The built-in sender is only for testing.
- **Never** put a service_role / secret key in `config.js`.
- Royalty import from TooLost reports is planned for the next version.
