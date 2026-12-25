# Daily review goals

Signed-in learners can choose 5, 10 or 20 cards per day from Collections or
the review summary. The default is 5. The seven-day view counts a card once
per local review day, including unsuccessful recall. Repeated attempts, sync
retries and overlap between devices do not inflate the count. Changing the
goal leaves the review history and spaced repetition schedule intact.
Mobile merges local review events with the account history and can display
device progress offline. Saving a new goal requires a connection.

## Active minutes

Apply `20261225020000_daily_minutes.sql` before updating clients. Learners can explicitly switch to 5, 10, 15 or 30 minutes. The last card preference remains readable by older clients. Editing either unit updates the current day and subsequent dates until another edit. Goal progress uses one unit at a time.

Reviews and exercises submit batches of start, end and UTC offset in minutes through `track_study_v1`. Grammar uses the same ranges on attempts. The client pauses while hidden or waiting and caps an idle gap at 60 seconds. A change of offset discards the uncertain gap. No keys or answer text are recorded in these ranges. Pending time is stored per owner for retry. The server unions overlapping absolute intervals before splitting them at local midnight. The earlier start owns an overlap. Time without a successful sync may be missing on other devices.

## Reminders

Reminders start off and are enabled independently on each device. Only the
goal syncs. Signing out attempts to remove that device's reminder.

- iOS and Android require 2.6.4 (99) or a compatible later binary. The OS
  schedules a daily local reminder at the selected time. A completed goal seen
  on this device before that time switches the alarm to the next 28 local dates.
  Reopening the plan on an unfinished day restores daily repetition. Reopen
  within four weeks to keep reminders going after a skip. Another offline
  device can still deliver a scheduled reminder. No remote device token is
  sent to the server. Delivery time depends on system notification settings.
- Browsers require Web Push and notification permission. The service worker
  under /review-reminders/ uses fixed text and opens /app/review. Change or
  save the time again after moving to a new time zone. The server skips a day
  when the selected card or minute target has synced by dispatch time.

## Production operation

Apply migration 20261222103000 and deploy daily-review-push with JWT verification
disabled at the gateway. The function checks its own worker secret before any
service-role call. Keep REVIEW_WORKER_SECRET (32 random bytes encoded in hex)
in Edge secrets and the matching review_worker_secret in Vault. Store
REVIEW_VAPID_PRIVATE and REVIEW_VAPID_PUBLIC in Edge secrets. Only the public
application server key is used by the browser. Rotating that key pair requires
replacing browser subscriptions. Never log endpoints or private credentials.

Run scripts/schedule-review-reminders.sql in production only. The minute job
wakes the worker only for due subscriptions. An atomic lease prevents concurrent
workers from sending the same batch. Expired endpoints are removed. Check
cron.job_run_details, aggregate delivery counts and expired leases without
reading subscription endpoints. To pause delivery, deactivate the
woordenaar-daily-review job in Cron. Local notifications are independent.
