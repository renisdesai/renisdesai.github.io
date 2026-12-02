# Leftovers: enhancement list

From a code review on 2 December 2026. Grouped by priority, most useful first.
Items 1 to 3 and 5 were built on 2 December 2026; the rest are not built yet.

## High priority

1. ✅ **Take a photo with the camera.** *(Requested.)* Give the add dialog two buttons, "Take photo" and "Choose from library". The first opens the rear camera directly (`capture="environment"`). Today the single photo button opens the phone's own picker. On iPhone that picker usually includes "Take Photo", and on Android it often does, but it takes an extra tap and isn't obvious. Desktop browsers ignore `capture`, so the button should only show on phones. Small change, all in `app.js`.
2. ✅ **Edit an item.** You can't change the name, dates, location or photo after saving. The only fix today is "Threw it out" and adding it again, which records a false "tossed" in the history. Tap a card to open the same dialog, filled in.
3. ✅ **Move between fridge and freezer.** This is a common real-world action. When an item moves to the freezer, offer a new use-by date (default 90 days from today) instead of keeping the fridge date.
4. **Portions.** Leftovers are usually eaten a bit at a time. Add an optional portion count ("3 portions") where "Ate one" counts down and the item only finishes at zero. Needs a new `portions` column.

## Medium priority

5. ✅ **History view.** Eaten and tossed items are already saved with `finished_at` but you can't see them. A "History" tab could list the last 30 days, with an option to put an item back, plus a simple "eaten vs thrown out this month" count.
6. **Expiry reminders.** A daily "use these today" notification. This is the hardest item: it needs web push (works on iPhone only for apps added to the home screen, iOS 16.4+) plus a scheduled Supabase function to send it. A simpler first step: a badge count on the app icon, or a daily email digest (but that means setting up email).
7. **Show who added it.** `created_by` is saved but never shown. Showing a name needs a small `profiles` table, because the app can't read other members' emails.
8. **Works offline for viewing.** There's no service worker, so the app won't open without a connection. Caching the last list would let you check the fridge in a store basement. Saving changes offline and syncing later is a bigger job.

## Smaller fixes and polish

9. **Use-by can be set before the stored date.** Add a minimum date to the use-by field.
10. **Smarter default use-by days.** One 4-day default for every fridge item. USDA guidance for leftovers is 3 to 4 days, so 4 is the outer limit. Consider 3 days, or a quick type choice (cooked meat, soup, rice, raw) with its own default.
11. **Clean up old photos.** Photos of finished items stay in storage forever. The free plan's storage is generous, but a cleanup (for example, photos of items finished more than 90 days ago) keeps it bounded.
12. **"Spoiled" label.** Being past the use-by date doesn't mean the food is definitely spoiled. "Past use-by" is more accurate.
13. **Keyboard focus in the add dialog.** Tab can leave the dialog and reach the page behind it. Keep focus inside the dialog while it's open.
