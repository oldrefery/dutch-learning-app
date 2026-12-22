# Daily review goals

Signed-in learners can choose 5, 10 or 20 cards per day from Collections or
the review summary. The default is 5. The seven-day view counts a card once
per local review day, including unsuccessful recall. Repeated attempts, sync
retries and overlap between devices do not inflate the count. Changing the
goal leaves the review history and spaced repetition schedule intact.
Mobile merges local review events with the account history and can display
device progress offline. Saving a new goal requires a connection.

## Reminders

Reminders start off and are enabled independently on each device. Only the
goal syncs. Signing out attempts to remove that device's reminder.

- iOS and Android require 2.6.4 (99) or a compatible later binary. The OS
  schedules a daily local reminder at the selected time, including on days
  when the learner has already reached the goal. No remote device token is
  sent to the server. Delivery time depends on system notification settings.
- Browsers require Web Push and notification permission. The service worker
  under /review-reminders/ uses fixed text and opens /app/review. Change or
  save the time again after moving to a new time zone. The server skips a day
  when enough distinct cards have already synced by dispatch time.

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
