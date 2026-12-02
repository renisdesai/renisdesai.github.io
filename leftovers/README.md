# Leftovers

A shared fridge and freezer tracker for the household. Plain HTML, CSS and JavaScript (no build step), hosted on GitHub Pages at `/leftovers/`, with data in Supabase.

## Files

- `index.html`, `app.js`, `app.css`: the app.
- `organic.css`: the design system (colors, fonts, buttons, cards).
- `config.js`: the Supabase project address and public key.
- `supabase-client.js`: connects to Supabase (library pinned to 2.118.0).
- `supabase-setup.sql`: the database tables, security rules and photo storage.
- `manifest.webmanifest`, `icon-*.png`: let phones add the app to the home screen.

## One-time Supabase setup

1. Create a free project at supabase.com.
2. **SQL Editor → New query**: paste `supabase-setup.sql` and click **Run**.
3. In another query, add the household's emails (this keeps them out of the public repo):
   ```sql
   insert into public.allowed_users (email) values ('first@example.com'), ('second@example.com');
   ```
4. **Authentication → Users → Add user → Create new user**: create an account for each person with their email and a password, and tick **Auto Confirm User**.
5. **Authentication → Sign In / Providers**: turn off **Allow new users to sign up**, so nobody else can create an account.
6. **Project Settings → API Keys**: put the Project URL and the publishable (or anon) key in `config.js`. Never use the secret / service_role key.

No email setup is needed: the app signs in with email and password and never sends email.

### Resetting a forgotten password

In **SQL Editor**, run (with the real email and new password):
```sql
update auth.users set encrypted_password = crypt('new-password-here', gen_salt('bf'))
where email = 'person@example.com';
```

## How it works

- Sign-in is by email and password, and the session is remembered on each device; only emails in `allowed_users` can see or change anything (enforced by database rules, not the app).
- All household members share one list. Changes reach other open devices live, and the list refreshes when the app comes back to the foreground.
- "Ate it" and "Threw it out" keep the item with status `eaten` or `tossed` (with `finished_at`), so history is available later. Both offer Undo.
- Tap an item's name to edit it: name, dates, location or photo. Moving an item between the fridge and freezer suggests a new use-by date counted from today (moving it back restores the saved date). A replaced or removed photo is deleted from storage.
- On phones, "Take photo" opens the rear camera directly and "Choose photo" opens the photo library.
- The clock button opens History: everything eaten or thrown out in the last 30 days, grouped by day, with a count of eaten vs thrown out for the current month. "Put back" returns an item to the list (with Undo).
- The phone's Back button (or swipe back) closes the edit dialog, an enlarged photo or History instead of leaving the app. Back is ignored while a save is in progress.
- Photos are shrunk on the phone to at most 1280px JPEG before upload, then stored in a private `photos` bucket and shown through temporary signed links.
- Fridge items default to a use-by 4 days after storing, freezer items to 90 days.

Free Supabase projects pause after a week with no use; restore it from the Supabase dashboard if that happens.
