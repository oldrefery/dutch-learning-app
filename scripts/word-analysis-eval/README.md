# Interactive Dutch analysis evaluation

Run from the root of the repository. The 40 labeled inputs in `cases.json` cover eight historical cases and two sets of sixteen. Each set of sixteen contains four typos, four typed approximations of a sound, four valid words and four contextual items. The sound spellings are authored approximations, not recordings or observed learner data. The reference sense and the simulated learner's intended choice are never sent to discovery or analysis. Suggestions are selected from the actual first three visible candidates using the reference lemma, part of speech and article.

The runner invokes the repository's Edge handler locally with variant resolution enabled and CEFR disabled. Supabase auth, quota and the two cache tables use an in-memory adapter, reset between cases. No production service role or dictionary data is needed. The only external service in live mode is the configured Google Gemini endpoint. It receives ordinary production prompts for these synthetic inputs. Image downloads and native builds are unnecessary. The harness stops at 100 provider requests or on provider configuration/quota errors. Each output file must be new.

```sh
export EVAL_SOURCE_COMMIT="$(git rev-parse HEAD)"
deno=node_modules/.bin/deno
config=supabase/functions/gemini-handler/deno.json
evaldir=scripts/word-analysis-eval

# Offline: where does each input reach the provider boundary?
"$deno" run --config "$config" --allow-env --allow-read="$evaldir" --allow-write=/tmp \
  "$evaldir/run.ts" boundary /tmp/woordenaar-boundary.jsonl

# Live: set GEMINI_API_KEY in an ignored .env.local or in the environment.
"$deno" run --config "$config" --env-file=.env.local --allow-env \
  --allow-read="$evaldir" --allow-write=/tmp --allow-net=generativelanguage.googleapis.com \
  "$evaldir/run.ts" live /tmp/woordenaar-live.jsonl

"$deno" test --config "$config" "$evaldir/assess_test.ts"
```

The first JSON line is run metadata including the corpus digest. Later lines retain raw provider output, observed model and usage per call, cold handler output, choice rank, elapsed time, scoring failures and the result of repeating delivered requests against the warm local cache. Warm reads cannot make another paid request. For selected cards the repeat uses the same selected variant. Status 500 in boundary mode when the provider is intercepted is an intentional stop, not an observed production failure.

Scores have distinct meanings. `correctTarget` checks lemma and any annotated part of speech/article. Empty `failures` means the checked grammar and structure passed; naturalness and sense require reading the answers. API failures, open-ended clarification, manual re-entry and returning a usable card after a user's choice are distinct outcomes. Do not equate rejecting Cyrillic as invalid input with asking a meaningful clarifying question. Once the holdout outputs have been inspected, use fresh unseen families for final confirmation of fixes tuned to those outputs.

Recompute the counts offline with `python3 scripts/word-analysis-eval/summarize.py /tmp/woordenaar-live.jsonl`. The summarizer checks the corpus checksum and case order and refuses to score an incomplete or boundary-only run.

To isolate handler changes from model variation, replay successful responses from a saved live run. This mode verifies the corpus, input order and provider call sequence. It needs no API key or network permissions. Use it when the two versions have the same provider prompts. Durations in replay mode measure local execution only.

```sh
EVAL_SOURCE_COMMIT="$(git rev-parse HEAD)" node_modules/.bin/deno run \
  --config supabase/functions/gemini-handler/deno.json --allow-env \
  --allow-read=scripts/word-analysis-eval,docs/evaluations --allow-write=/tmp \
  scripts/word-analysis-eval/run.ts replay /tmp/woordenaar-replay.jsonl \
  docs/evaluations/2026-12-11-word-analysis/baseline.jsonl
```

## Recurring prompt evaluation

Read `card_warnings.provider` and `card_warnings.card` separately. The weekly summary flags repeated aligned English/Russian pairs and suspicious finite forms of `zijn` followed by an article after `alsof` and a subject pronoun. The number after each warning is the one-based translation or example position. The signals do not affect the frozen field score. A missing analysis or expected clarification has no card to inspect. Check the outcomes and malformed responses separately.

The original 40 inputs stay frozen for comparison with the first three runs. Set `EVAL_CORPUS=mixed-v1` to evaluate the versioned set of 20 observed cache inputs and 20 regression controls. Use the same CLI and permissions shown above, with a new output file on every run. The summarizer automatically uses the recorded dataset and checks its SHA-256. Each new provider call also records a SHA-256 of the request body, including the actual prompt and generation settings. It excludes the authentication header.

The weekly summary also reports `known_translation_regressions.R17`. For `met zijn tweetjes`, this flags the unrelated Russian gloss «в двух словах», including inside slash-separated alternatives. Report this signal alongside the frozen field score. A missing Russian gloss list is recorded separately. Read the other translations and examples to assess meaning.

Keep full runs under `docs/evaluations/` with unique dated filenames. Record the source commit, model, corpus digest, per-case results, provider failures, calls, and split-level counts. Keep incomplete runs identified separately. Compare the same corpus digest across releases and report the two splits independently. Treat each new set of labels or inputs as a new version. [Corpus provenance and reference checks](references.md) · [Evaluation history](../../docs/evaluations/README.md)

### Fixed prepositions

Set `EVAL_CORPUS=prepositions-v1` for the live command above and choose a new JSONL output path. Run `python3 scripts/word-analysis-eval/summarize.py <path>`. The 12 cases cover four bare reflexive constructions, two already complete lemmas and six controls for optional complements, several senses and separable particles. Keep the two older corpora frozen. Compare `prepositions.provider_passes` with `prepositions.card_passes` and check `same_warm_cache_cards` separately. A missing target fails even when the expected preposition is null. The handler also guards four reviewed headwords, so a good card score alone cannot establish prompt quality.

The initial live run scored 8/12 for both provider and card. All four bare reflexives lacked the complement. A subsequent prompt-only run scored 11/12 and missed _zich bekommeren om_. These cases test specific regressions, not general Dutch proficiency.

Use `scripts/shared-dictionary/audit-fixed-prepositions.sql` read-only to find candidates. The December 18 scan covered 3,128 published entries, 3,463 cache rows and 6,489 active cards. The screen looks for 23 standalone tokens in every nonempty Dutch example (minimum two). It misses pronominal adverbs and examples with omitted complements. Of 30 distinct verb/token pairs, only two were approved for repair. See [Onze Taal on ontfermen](https://onzetaal.nl/taalloket/ontferm-u-onzer) and [the ANW example with kenmerkt zich door](https://anw.ivdnt.org/article/algemeen). Particles such as _op_ in _opbloeien_ and ambiguous patterns such as _zich verheugen_ must not be filled in mechanically.

The one-off operator script `scripts/shared-dictionary/repair-fixed-prepositions.sql` requires migration 20261218182000. It expects exactly one legacy card, two following cards, two unlinked cache rows and a specific prior published revision. Rehearse in a single transaction with ROLLBACK and review any failed precondition before applying. Do not schedule it. Pinned revisions stay pinned.

### Cache regression check

For every delivered card the harness repeats the request against the same in-memory tables. Provider calls are blocked on the repeat. Check `repeats_requiring_provider` separately from `same_warm_cache_cards`, which also requires a case-sensitive headword, the same translations, preposition and irregularity flag. Clarifications have no card to cache.

In the 40-input recording from 74c8127, the old handler reproduced 30/38 cards exactly. Four typos (sjofeur, fakansie, waarschijnljik, kadoow) attempted another provider call and four phrases lost capitalization. Replaying the same provider responses with automatic lookups and phrase display casing reproduced 38/38 with zero provider calls on repeat. This checks cache behavior independently of provider variation.

### Translation diagnostics

The weekly summary includes `gloss_warnings.provider` and `gloss_warnings.card` alongside the original field score and the original R17 signal. The warnings check reviewed Russian alternatives for specific inputs, including alternatives separated by slashes, commas or semicolons. The proverb check also looks for one previously observed substitution in translated examples. Missing analyses and missing Russian glosses are separate outcomes. An empty warning list cannot establish fluency. Run `python3 -B scripts/word-analysis-eval/test_summarize.py` to check the diagnostic.

The summary lists HTTP 200 responses missing a choices array or analysis lemma in `malformed_http_200`. Empty choices are valid for typos. An entry can also be counted as a handler error, so count unique affected inputs when reporting failures.

For a separate focused comparison, run the live command with `EVAL_CORPUS=gloss-v1` once per revision. This corpus has three previously observed regressions, six additional adjectives and a related noun. It caps each run at 20 provider calls. Keep the two JSONL files separate from the weekly mixed-v1 series. Compare the raw and delivered glosses, inspect all examples, and report selection changes alongside scores. Only compare runs with matching corpus digests and model versions. No reviewed answers are included in the provider request.
