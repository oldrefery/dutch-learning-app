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

## Release checks

Use a fresh disposable account per client. Keep these out of the learner
cohort with the test address filter or the test cohort tag. Never include a
confirmation link, credentials or session data in a test report.

1. Submit mismatched passwords, then simulate a registration error. Check that
   the form remains editable. Correct the data and submit once.
2. With email confirmation enabled, check the instructions and the fallback
   sign-in action. Follow the newest link. Check both the original browser and
   another browser without its session cookie. On mobile, check that the link
   leaves the waiting screen. A generated Auth link can exercise verification
   without SMTP, but cannot demonstrate inbox delivery or the web PKCE exchange.
3. On Collections, confirm one invitation. Start once. Verify three imported
   words and the first question. Revealing an answer alone must not count.
4. Save the first rating and then finish all three. Check the next review day
   against the earliest saved date. On mobile, finishing or explicitly ending
   a partially answered first lesson requests sync. An offline device still
   needs to reconnect before server metrics can include its ratings.
5. For a read-only QA check, use a copy of the funnel query with the cohort
   restricted to the exact disposable user IDs in place of the learner filters.
   Check the platform, shown, started, saved and question columns. One saved
   lesson rating counts as a first review and zero completions. Three distinct
   ratings count as one completion. Check raw event counts for duplicates.
   Remove only the test fixtures, then verify the regular cohort is unchanged.
