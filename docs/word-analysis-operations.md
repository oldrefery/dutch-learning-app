# Word analysis operations

Apply the dispatch migration before deploying gemini-handler. Previous clients keep their cache protocol. The Edge Function claims each discovery and analysis separately before consuming quota. An overlapping request for the same owner and sense gets HTTP 409 with Retry-After. A forced refresh uses the same claim. A denied quota releases immediately. Completed attempts allow a ten-second grace period for stale misses. A lost worker blocks only its key for up to three minutes. A late settlement can update its own usage only.

## Monthly check

Run this as the database operator.

```sql
select * from private.word_analysis_spend;
```

The calendar month follows Europe/Amsterdam. The estimate combines tracked interactive responses since rollout with recorded or reserved shared dictionary analysis expenses. The two component columns use nanodollars. The combined column uses USD. The estimate excludes other Gemini workloads, historical interactive requests, failed requests without usage, and responses with unknown pricing. Check the provider bill separately. The existing shared dictionary budget enforcement stays unchanged.

Check Postgres warnings for word_analysis_spend at USD 16 and USD 20 or for unpriced results. Inspect Edge logs for word_analysis_usage_unpriced, word_analysis_settlement_unconfirmed and word_analysis_rate_review_due. Compare standard input, cached input and output rates with the provider before January 2027 or any model change. Refresh estimateAnalysisCost and its test together. A missing settlement expires automatically and is included in the unpriced count after three minutes. Never replay a paid call to repair accounting.

## Mobile recovery checks

Use isolated QA installations with synthetic owners, SQLite and a loopback review endpoint. Queue a review dated fourteen days earlier. Simulate an unreachable network, kill the app and reopen it. Verify the queue survives failed refresh and an incorrect refreshed owner. Restore the original owner, acknowledge the queued event, then retry. Expect one server event, zero pending events and unchanged local progress. Repeat with a concurrent writer and verify the duplicate check finds the committed card. Test an enduring lock separately with duplicateLookup.sqlite.test and AddWordScreen.test. Production Sentry collection should stay enabled.
