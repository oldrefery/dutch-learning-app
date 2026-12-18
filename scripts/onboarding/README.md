# First lesson and activation

Run [funnel.sql](./funnel.sql) read-only as a database operator on the main project.
The query returns only aggregates by registration week (Europe/Amsterdam).
For a release comparison, replace the rolling 90-day cutoff with the rollout
timestamp and use the same follow-up window on both sides.

- Use the **all** row for overall conversion. The platform is where the lesson
  was saved, falling back to where it was shown. It does not identify the device
  used to register or review. Unobserved includes earlier clients and other paths.
- Registered includes unconfirmed accounts. Anonymous, deleted, tagged demo/test
  accounts and common fixture email patterns are excluded. Check internal accounts
  separately before interpreting small samples.
- Shown, start tapped, question shown and ever failed are best-effort client
  signals. Each is stored once per account with a server timestamp and platform.
  Offline devices can miss a signal. A failure can precede a successful retry.
- Lesson saved is a server receipt. Lesson reviewed and finished count assessments
  of one or all three distinct lesson cards, including later sessions. Any first
  review includes other learning paths and uses the earliest saved review event
  after registration. Offline sync can update previous cohorts. Deleting learning
  history may remove evidence of past reviews.
- Same day uses Amsterdam dates. Conversion within 24 hours uses registrations
  at least 24 hours old. Median time includes only users who reviewed.
- No new metrics store submitted words, translations, answers, tokens or emails.
  The private import receipt retains card and pack identifiers for safe retries.
  Account deletion cascades to both private tables.
