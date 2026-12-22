# Background CEFR estimates

Gemini 3.6 Flash Batch estimates the level of a published Dutch dictionary meaning from its lemma, original wording, grammatical category, translations and examples. The worker sends up to 50 meanings per rolling batch. The rolling queue admits at most 50 batches in the preceding 24 hours, including retries and earlier backfill traffic. The one-hour cooldown still limits steady traffic to 24 submissions per day. Allowlisted and finite runs retain the previous limits of 25 meanings and eight batches. It alternates recent and older entries within each queue. Model responses below 0.75 confidence stay unknown. The [December diagnostic](evaluations/2026-12-14-cefr/README.md) measured throughput and agreement with word lists. The [automated evaluation](evaluations/2026-12-14-cefr/automatic/README.md) uses provisional model references and fresh paired examples for approximate estimates. No human review is needed to run it. Its results cannot confer reviewed status or qualify the separate D11 classifier.

A result becomes an `estimated` shared dictionary assessment for the current CEFR input digest. Existing dictionary delivery propagates the assessment to linked web and mobile cards. Private copies and cards with meaning overrides require a valid link with the same sense before they can inherit it. The analysis cache can continue holding analysis results independently. The batch selects published revisions eligible under the existing CEFR provenance checks. Revisions with machine-only source validation cannot publish a shared level. Eligible cards can still receive an owner-only estimate.

## CEFR-3 delivery

The worker reads live queues on each reservation. Saving a card does no provider work. Previously saved and newly saved words enter through the same query. Media and review progress are excluded from the input digest. A changed meaning no longer matches an old estimate. The dictionary head takes precedence when it applies to the actual meaning.

With both queues active in rolling mode, up to 26 shared meanings and the remaining personal cards share a 50-item reservation. The personal queue can use all 50 places when there are no shared candidates. If the private queue empties, a shared-only reservation can contain 26 items while this split stays enabled. Each submitted private request has a random key and contains only the headword, part of speech, article and bounded English and Russian gloss lists. Personal examples can veto a submission locally. The provider receives no personal examples, notes, media, word IDs or user IDs. Unsafe projections, conflicting evidence and uncertain results remain unresolved. Only provider failures have a second attempt. A later content correction creates a new input.

The v2 effective snapshot supplies both clients with the current grade. The web and mobile badges display `≈ B1` for estimates. The phone opts into owner-only word IDs on the change page and refreshes the matching local cards before advancing its SQLite cursor. Old clients retain the original envelope. Deploy the mobile changes before opening private admission to avoid old clients acknowledging a private-only cursor without refreshing their local cards.

Use [card-status.sql](../scripts/cefr-coverage/card-status.sql) as the database operator in a read-only transaction. Its active-card denominator includes entries without a usable projection, uncertain results and queued work. The report measures server-side availability. Check actual client delivery separately.

### Shared levels on legacy cards

Migration `20261215170000` links a plain legacy card to a published assessment for CEFR only. The original card keeps its content mode, text, media, collection, history and schedule. The operation never publishes a user's material. The report counts these references separately under `shared_level_only`.

The match requires one published Dutch meaning with the same lemma, part of speech, article and translations. The original wording, expression type and examples must also match. An ungraded competing meaning blocks reuse. The source and revision hashes, locked editorial decision or completed Gemini batch, and agreement of the translations in context are checked before admission. Cards with explicit content state or a reviewed personal result are excluded.

The rolling worker refreshes references before reserving work, even during the hourly cooldown. For an immediate first refresh after deployment, the operator can run `SELECT private.refresh_legacy_cefr_links()` once. The result counts changes. A repeat on unchanged data returns zero. This step consumes no provider budget.

Reads validate the current card and published head again. A mismatch falls back to the original owner-bound result if its digest is still current. Active references are excluded from both private queues. The next refresh announces additions and withdrawals on the existing owner-only change feed. Deleting the word also removes its reference.

## Deployment

1. Apply the repository migrations in order through `20261216113000_cefr_rolling_limits.sql`. Then deploy the `dictionary-cefr-batch` Edge Function with `--no-verify-jwt`. The function authenticates a dedicated `x-cefr-batch-secret` header and uses the existing `GEMINI_API_KEY` and Supabase service role internally.
2. Store a random `CEFR_BATCH_WORKER_SECRET` in the Edge Function environment. Store the same value in Vault as `cefr_batch_worker_secret` and store the linked project URL as `cefr_batch_project_url`. Install [the schedule](../scripts/shared-dictionary/schedule-card-cefr.sql) with admission disabled. Verify HTTP 401 without the dedicated secret and HTTP 200 with a disabled result through Vault.
3. Register an approved provider source with provenance locator `gemini-batch:cefr-estimate-v1` for the paid Gemini project and this estimate method. Record the owner's approval of provider/data use, the method version and the method configuration digest. This source approval enables publication as a model estimate. The separate qualified classifier remains governed by its existing calibration requirements.
4. For approximate estimates only, first check the approved prompt against the frozen automated criteria. Choose up to 25 eligible entries with provisional reference levels fixed before the run. Run `scripts/shared-dictionary/enable-cefr-batch.sql` with `cefr_source_id` set to the approved source and `cefr_pilot_entry_ids` set to the PostgreSQL UUID array of the chosen entries. The script admits one batch. A retry of the script leaves that allowance consumed if the worker has already reserved it.
5. Measure agreement and distance against the provisional references, check abstentions and verify the estimated badge on linked web and mobile cards. To open rolling admission after the pilot, set `remaining_batches` and `pilot_entry_ids` in `private.dictionary_cefr_batch_settings` to `NULL`.

For private admission the approved source must additionally cover personal linguistic fields. Record that scope as the boolean `license_metadata.private_glosses`. Set `card_method_sha256` to that source's approved digest only after verifying the scope, the one-batch result and mobile delivery. Leaving it null keeps private admissions off. The digest for this revision is `af51093ab4cbf7b641afba1de688d13a58d17bcf0bd9af29e22f4f3adb3396c8`. Reproduce it from the repository root before enabling the method.

```sh
cat supabase/functions/dictionary-cefr-batch/worker.ts \
  supabase/migrations/20261214190000_schedule_card_cefr.sql \
  supabase/migrations/20261214193000_bound_cefr_glosses.sql | shasum -a 256
```

The scheduler wakes every 15 minutes. The database limits paid submissions to at most one per hour, with one active batch at a time. If the receipt is lost, the worker looks for the original display name before proceeding. An unresolved receipt stays pending for operator reconciliation by batch ID. To pause the scheduler, set `private.dictionary_cefr_batch_settings.enabled` to false. Completed results remain available. A recorded in-flight batch can resume after re-enabling the same source.

## One-time second pass

Migration `20261215140000` adds a dormant private reservation step. It changes no client contract and adds no endpoint, cron job or provider credentials. Keep the existing worker, method digest, settlement and the 0.75 confidence floor. The original source, method and personal-gloss approval must still be active. A limited or allowlisted run cannot activate a recheck.

The existing batch lock and receipt reconciliation run first. A regular batch always wins. The second pass starts only after the shared selector found no work and every current private input has a matching, nonpending first-pass job. This extra check covers a page of locally rejected inputs. A new word can interrupt the second pass. Reservations count against both the existing window and the second-pass allowance, including failed attempts. A later empty scan closes the run. Expiration blocks new rechecks even if the temporary schedule has been removed. No existing level is replaced.

- Shared entries require a previous unknown result, the current input hash, an eligible publication and no previous recheck for that input.
- For personal cards, only the matching unresolved snapshot can be superseded. The first job and receipt remain auditable. A new recheck keeps the same owner-bound digest. An edit, deletion or late result cannot apply a stale level. There is one attempt. A failed recheck returns to needs_review.
- Personal examples stay in the database. The second pass reports whether literal gloss matches are in different sentences. Lists retain every alternative in order. Only explicitly recognized part-of-speech combinations and abbreviations can be expanded before running the original safety checks. Unsafe inputs stay unresolved.
- The optional frequency fallback is a low-confidence reading hint. Gemini receives only a coarse elementary/intermediate description on prior abstentions. The exact weak band is operator-only. A missing match, unresolved conflict, refusal or low-confidence response never manufactures a grade. The client continues to display accepted estimates with ≈.

### Operator notes

Generate the hint insert with `node scripts/cefr-coverage/recheck-hints.mjs reports/vocabulary-organization/sources/NT2Lex-CGN-v01.tsv` in a private directory. Use the resulting SQL only in the approved non-commercial project. It stores opaque keys for current vocabulary and a derived weak band. Keep generated files and the original corpus outside version control. The input is [NT2Lex-CGN-v01](https://cental.uclouvain.be/cefrlex/nt2lex/download/), Tack, François, Desmet and Fairon (2018), [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/). The transformation requires a unique exact word and part of speech, at least five occurrences in A1–B2, and two occurrences with normalized frequency at least 60% of the peak for the earliest selected band. Early attestations block a later-only suggestion.

The operator arms a single row in private.cefr_recheck_run with the approved source and method, the original start and expiry, and both item caps. The December catch-up permits at most 580 rechecks and 6,750 requests across both passes together. Read [recheck-status.sql](../scripts/cefr-coverage/recheck-status.sql) and [card-status.sql](../scripts/cefr-coverage/card-status.sql) in read-only transactions. Set paused=true on the singleton to stop additional rechecks while allowing receipt settlement and ordinary first-pass work.

On 15 December, a synthetic Gemini Batch probe with 12 inputs abstained on all four contradictory cases and one compatible chair translation. A second probe described separate example matches neutrally. It returned estimates for all 12 compatible examples and abstained on all five contradictions, including an incompatible pair with an elementary frequency signal. This small check tests selection and abstention, without measuring population-level accuracy.

## Older pinned cards

The v2 reader can display a provisional level when a published pin has no assessment for its own input. It checks the current published revision of the same Dutch entry. Lemma, grammatical markers, primary English and Russian glosses must agree and all previous translations must still be present. Any personal override other than media prevents reuse. Explicit unknown assessments remain unknown.

The provisional value is always estimated, with no inherited confidence. It is calculated at read time. A matching owner assessment or an exact revision assessment takes precedence. The background queue remains responsible for exact assessments. The existing change feed refreshes cards for changes to the entry or its assessment. Neither the pin nor learning data is updated.
