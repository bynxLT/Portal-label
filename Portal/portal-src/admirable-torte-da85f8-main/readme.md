# Ana Hill Distribution: artist portal

Artists sign up and verify their email. You approve them. Approved artists submit releases (audio, cover art, credits, ISRCs). You manage the queue.

## Set up (about 30 minutes)

1. **Create a Supabase project** at supabase.com (free plan to start).
2. **Run the database setup.** Supabase > SQL Editor > New query. Paste all of `supabase/schema.sql` and click Run.
3. **Check email verification.** Supabase > Authentication > Providers > Email: keep "Confirm email" on.
4. **Add your keys.** Supabase > Project Settings > API. Copy the Project URL and the anon key into `config.js`.
5. **Deploy the folder.** Drag this folder into Netlify (app.netlify.com/drop) or import it into Vercel. You get a live web address.
6. **Tell Supabase your address.** Authentication > URL Configuration: set Site URL to your live address (verification links need it).
7. **Make yourself the admin.** Open your live site and create an account with your own email, verify it, then run this in the SQL Editor (use your email):

   update profiles set is_admin = true, status = 'approved' where email = 'you@yourlabel.com';

8. **Send emails from your own domain** (before launch). Authentication > SMTP Settings: connect a sender such as Resend. The built-in sender is limited and only for testing.

## Test before launch
Create a second account, verify, approve it as admin, submit a release, and confirm you can play the audio in the Releases tab.

## Notes
- The free Supabase plan limits upload size per file (around 50 MB). WAV files are often larger, so check the current limits and plan before launch.
- Files are private. Artists can only see their own; only the admin sees everything.
- Not included yet: calendar, waveforms, notifications by email, messages, earnings, and the water background. This connects the core flow to real accounts and storage.
- Have a developer review the security setup before real artists upload unreleased music.
