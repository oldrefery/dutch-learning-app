"""Recompute the first-pass counts from a completed JSONL run; no network."""
import hashlib
import json
import re
import statistics
import sys
from collections import Counter
from pathlib import Path


def known_translation_regressions(rows):
    # Independent of the frozen field scores. Only inspect the gloss list;
    # the same words could be legitimate elsewhere in an example sentence.
    row = next((r for r in rows if r["input"] == "met zijn tweetjes"), None)
    if row is None:
        return {}
    glosses = ((row["data"] or {}).get("translations") or {}).get("ru") or []
    unrelated = re.compile(r"\bв\s+(?:двух|2)\s+словах\b", re.IGNORECASE)
    matches = [gloss for gloss in glosses if unrelated.search(gloss)]
    return {"R17": {
        "status": "flagged" if matches else "not_observed" if glosses else "no_glosses",
        "matched_glosses": matches,
    }}


def summarize(run_path):
    with Path(run_path).open() as stream:
        metadata = json.loads(next(stream))
        rows = [json.loads(line) for line in stream]
    dataset = metadata.get("dataset", "original")
    filenames = {"original": "cases.json", "mixed-v1": "mixed-v1.json", "prepositions-v1": "prepositions-v1.json"}
    corpus_path = Path(__file__).with_name(filenames[dataset])
    cases = json.loads(corpus_path.read_text())
    if metadata["corpusSha256"] != hashlib.sha256(corpus_path.read_bytes()).hexdigest():
        raise ValueError("Corpus digest mismatch")
    if [row["id"] for row in rows] != [case["id"] for case in cases]:
        raise ValueError("Incomplete run or mismatched case order")
    if metadata["mode"] != "live":
        raise ValueError("A boundary run cannot be scored as provider output")

    def counts(group):
        return {
            "inputs": len(group),
            "cards": sum(row["data"] is not None for row in group),
            "correct_target": sum(row["correctTarget"] is True for row in group),
            "field_passes": sum(row["failures"] == [] for row in group),
            "outcomes": dict(Counter(row["outcome"] for row in group)),
        }

    prepositions = [r for c, r in zip(cases, rows) if "preposition" in c["fields"]]

    def prep_passes(key):
        return sum(
            isinstance(row[key], list)
            and not {"target", "preposition"}.intersection(row[key])
            for row in prepositions
        )

    calls = [call for row in rows for call in row["calls"]]
    usage = Counter()
    for call in calls:
        for key, value in (call.get("usage") or {}).items():
            if isinstance(value, int):
                usage[key] += value
    repeats = [row["repeat"] for row in rows if row["repeat"]]
    offers = [row for row in rows if row["choices"]]
    correctable = [row for case, row in zip(cases, rows) if case["action"] == "correct"]
    direct = [row for row in correctable if row["outcome"] == "direct-card"]
    return {
        "total": counts(rows),
        "prepositions": {
            "inputs": len(prepositions),
            "provider_passes": prep_passes("rawFailures"),
            "card_passes": prep_passes("failures"),
        },
        "known_translation_regressions": known_translation_regressions(rows),
        "by_kind": {k: counts([r for r in rows if r["kind"] == k]) for k in sorted({r["kind"] for r in rows})},
        "by_split": {s: counts([r for r in rows if r["split"] == s]) for s in sorted({r["split"] for r in rows})},
        "eligible_for_correction": counts(correctable),
        "automatic_corrections_on_those_inputs": counts(direct),
        "top3_intended_offers": sum(0 < (r["rank"] or 0) <= 3 for r in offers),
        "offers": len(offers),
        "same_warm_cache_cards": sum(r["source"] == "cache" and r["sameCard"] and not r["requiredProvider"] for r in repeats),
        "repeats_requiring_provider": sum(r["requiredProvider"] for r in repeats),
        "attempted_repeats": len(repeats),
        "expected_clarifications": sum(c["action"] == "clarify" for c in cases),
        "correct_clarifications": sum(c["action"] == "clarify" and r["outcome"] == "clarify" for c, r in zip(cases, rows)),
        "calls": len(calls),
        "http": dict(Counter(str(c.get("status", "transport-error")) for c in calls)),
        "model_versions": dict(Counter(c.get("model", "unknown") for c in calls)),
        "median_cold_seconds_for_delivered_cards": round(statistics.median(r["elapsedMs"] for r in rows if r["data"])/1000, 2) if repeats else None,
        "usage": dict(usage),
    }


if __name__ == "__main__":
    print(json.dumps(summarize(sys.argv[1]), indent=2))
