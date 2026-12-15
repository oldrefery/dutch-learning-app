# Adopt saved cards into the Dutch dictionary

The migration `20261215183000` installs private receipts and delivery support. It does not migrate cards or enable imports. The operator script runs only in its current database session. No card text is published or sent to a provider.

## Matching policy

Only active, unlinked cards in a collection owned by the learner qualify. Exclude prior managed operations, explicit content state or content commands, pending work, reviewed grades and ambiguous or conflicting senses. Require one published meaning matching the lemma, grammar and first English and Russian translations. Require an approved source, a verified content hash, matching expression and verb properties and a published delivery record.

- For identical translation lists require identical nonempty examples or two distinct matching Dutch examples with their translations.
- For different translation lists require containment of one complete bilingual set in the other and at least two such matching examples.
- Follow the head only for an already screened shared level with identical content and media. An unspecified register may inherit the neutral default.
- Otherwise pin the immutable revision with field overrides preserving the original values including nulls. The same seven CEFR input fields must remain unchanged to retain a previously screened shared grade. A different original form or other CEFR input retains the existing owner-bound result.

## Operator procedure

1. Inspect the migration history and select a fixed cutoff and shard count. Use a single database connection per transaction. Start a fresh repeatable-read transaction, include `adopt-legacy.sql`, then populate `pg_temp.excluded_words` from applicable protected migration and recovery records. Never include a pilot project.
2. Call `SELECT pg_temp.adopt_legacy_cards(cutoff, shard, shards)` for a zero-based shard. Keep the aggregate and plan digest private. Roll back. Split any shard over 500 before starting. Check the owner placements, original grade coverage and active batch status.
3. Repeat with the same exclusions, cutoff, shard and shard count. Supply the returned digest as the fourth argument. Rehearse with rollback before committing. A stale digest, busy row, in-flight assessment or failed invariant aborts the transaction. Reinspect the plan before retrying. Never disable a guard to allow a write.
4. Commit successful shards one at a time. Verify receipts against the raw legacy projections, effective content, collections, progress and review history. Compare CEFR coverage and check the owner-only delivery cursor. Client refresh uses the existing metadata and v2 protocols.

The original lexical fields remain on the same row. The receipts store checksums and references only and cascade on erasure. If an issue occurs, stop subsequent shards. Before commit use rollback. After commit preserve new learning and edits, verify the receipt, original hash, override hash, version and published head, and use managed recovery for a return from following mode. A database-only mode reversal can strand offline clients.
