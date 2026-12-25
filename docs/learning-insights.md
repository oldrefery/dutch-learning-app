# Learning progress in Insights

The web and mobile reports use the same domain calculation. The default report includes today and the six previous local dates. The longer window includes today and the previous 29 dates. Both compare with the immediately preceding window of the same length. The 30-day chart groups five dates per bar. No streak or lost points are recorded.

## Active study and Grammar

The 7 and 30 day reports sum active time for local dates using the [daily goal rules](daily-review-goals.md). No minutes are inferred from old review counts. A task is identified by session and step. Disputes cancel the task. Skips, unchecked responses and a first valid paraphrase missing the target construction carry no score. Rewriting that paraphrase does not count as correcting an error. A missing first event stays unscored until it arrives. Help after a miss counts as support, while the initial miss stays in the denominator. See the [audit](learning-audit.md). The first typed gap or writing attempt without help counts independently of a later correction. A new-context check requires a reserved transfer. A dash means no eligible attempts. Help and corrections use all graded tasks. Skill details require independent answers in at least two different edition and phase combinations and are hidden on incomplete histories. Grammar mistakes leave the card schedule intact.

## What the numbers mean

- A review counts once per card per calendar day, as in the daily goal. New cards are those reviewed for the first time in recorded history. Import alone earns no credit. Each day uses its last saved preference. Dates before the first recorded change use the prior card preference. Older edits cannot be reconstructed. A day with only vocabulary exercises counts as active.
- Delayed recall uses the latest eligible check per card within the selected period. It requires a gap of at least seven calendar days since the previous review and either meaning recall or Dutch production. Good and Easy count as successes after corrections. Recognition and immediate retries do not prove delayed recall. The fraction describes self-assessed recall on tested cards. A dash means there was no qualifying test.
- Each question contributes one result per practice day. A miss or hint takes precedence over a later success on the same day. Accuracy includes the sample size. An unattempted skill has no percentage. Card-specific exercise history excludes cards outside the loaded collection set.
- Cleared mistakes follow the existing personal practice schedule on days 1, 3 and 7 or later. A subsequent miss reopens the item. The report counts currently cleared items whose last recovery falls in the period.
- CEFR shows all current cards with review evidence, including cards whose repetition count reset. Unknown levels stay visible. This distribution describes vocabulary difficulty and does not certify a learner's proficiency.
- The next action prioritizes due personal questions, then the least accurate skill with at least three results and one miss, then due reviews or optional practice. Incomplete practice sync suppresses skill ranking. No LLM is used.

## Data flow

Apply `20261222173000_learning_insights.sql` before publishing clients. The read-only function checks the authenticated owner, excludes guests and bounds the requested calendar date. It returns up to 60 daily totals and the current target. Delayed recall is computed only for the latest 30 dates. It returns no words, answers or card IDs. Practice uses the existing owner-specific sync queues. Offline or pending mobile reviews use the local effective events view with a device-only notice. A failed report leaves the original forecast and difficult words accessible.

No reminder, native module, or account migration is required. Roll back clients first if necessary. Older clients ignore the additive function.
