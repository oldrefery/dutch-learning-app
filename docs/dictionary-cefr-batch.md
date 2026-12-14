# Background CEFR estimates

Gemini 3.6 Flash Batch estimates the level of a published Dutch dictionary meaning from its lemma, original wording, grammatical category, translations and examples. The worker sends compact batches of up to 25 meanings and reserves at most eight batches per rolling day, including retries. It alternates recent and older entries within each queue. Model responses below 0.75 confidence stay unknown. The [December diagnostic](evaluations/2026-12-14-cefr/README.md) measured throughput and agreement with word lists. The [automated evaluation](evaluations/2026-12-14-cefr/automatic/README.md) uses provisional model references and fresh paired examples for approximate estimates. No human review is needed to run it. Its results cannot confer reviewed status or qualify the separate D11 classifier.

A result becomes an `estimated` shared dictionary assessment for the current CEFR input digest. Existing dictionary delivery propagates the assessment to linked web and mobile cards. Private copies and cards with meaning overrides require a valid link with the same sense before they can inherit it. The analysis cache can continue holding analysis results independently. The batch selects published revisions eligible under the existing CEFR provenance checks. Revisions with machine-only source validation cannot publish a shared level. Eligible cards can still receive an owner-only estimate.

## CEFR-3 delivery

The worker reads live queues on each reservation. Saving a card does no provider work. Previously saved and newly saved words enter through the same query. Media and review progress are excluded from the input digest. A changed meaning no longer matches an old estimate. The dictionary head takes precedence when it applies to the actual meaning.

With both queues active, up to 13 shared meanings and the remaining places for personal cards share a single 25-item reservation. If the private queue empties, a shared-only reservation can contain 13 items while this split stays enabled. Each submitted private request has a random key and contains only the headword, part of speech, article and bounded English and Russian gloss lists. Personal examples can veto a submission locally. The provider receives no personal examples, notes, media, word IDs or user IDs. Unsafe projections, conflicting evidence and uncertain results remain unresolved. Only provider failures have a second attempt. A later content correction creates a new input.

The v2 effective snapshot supplies both clients with the current grade. The web and mobile badges display `≈ B1` for estimates. The phone opts into owner-only word IDs on the change page and refreshes the matching local cards before advancing its SQLite cursor. Old clients retain the original envelope. Deploy the mobile changes before opening private admission to avoid old clients acknowledging a private-only cursor without refreshing their local cards.

Use [card-status.sql](../scripts/cefr-coverage/card-status.sql) as the database operator in a read-only transaction. Its active-card denominator includes entries without a usable projection, uncertain results and queued work. The report measures server-side availability. Check actual client delivery separately.

## Deployment

1. Apply the batch migration `20261126180000` and the three card migrations `20261214103000`, `20261214190000`, `20261214193000` in order. Then deploy the `dictionary-cefr-batch` Edge Function with `--no-verify-jwt`. The function authenticates a dedicated `x-cefr-batch-secret` header and uses the existing `GEMINI_API_KEY` and Supabase service role internally.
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
