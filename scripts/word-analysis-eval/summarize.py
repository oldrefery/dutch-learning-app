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
    translations = (row["data"] or {}).get("translations")
    ru = translations.get("ru") if isinstance(translations, dict) else None
    glosses = [g for g in ru if isinstance(g, str) and g.strip()] if isinstance(ru, list) else []
    unrelated = re.compile(r"\bв\s+(?:двух|2)\s+словах\b", re.IGNORECASE)
    matches = [gloss for gloss in glosses if unrelated.search(gloss)]
    return {"R17": {
        "status": "flagged" if matches else "not_observed" if glosses else "no_glosses",
        "matched_glosses": matches,
    }}


# Predeclared, narrow warnings. Do not treat arbitrary Russian words ending in
# -ость as nouns, or expect a word-for-word translation of a full sentence.
GLOSS_WARNINGS = {
    "schuchter": {"робость", "робокий", "робостивый", "застенчивость", "робко", "застенчиво"},
    "ongeduldig": {"нетерпение", "нетерпеливость", "нетерпеливо"},
    "nieuwsgierig": {"любопытство", "любознательность", "любопытно"},
    "jaloers": {"ревность", "зависть", "ревниво", "завистливо"},
    "dapper": {"храбрость", "смелость", "отвага", "храбро", "смело"},
    "angstig": {"беспокойство", "страх", "тревога", "тревожность"},
    "beleefd": {"вежливость", "учтивость", "вежливо"},
    "schuchterheid": {"робкий", "застенчивый"},
    "met zijn tweetjes": {"в два голоса", "в 2 голоса", "в двух словах", "в 2 словах"},
    "ik ben opgelucht": {"я с облегчением"},
    "na regen komt zonneschijn": {"после бури наступает затишье"},
}


def analysis_card(row, raw):
    if not raw:
        return row["data"]
    return next((c.get("raw") for c in reversed(row["calls"])
                 if c["kind"] == "analysis"), None)


# Review signals only. A wider range of predicates should be read by a
# reviewer than can safely be rewritten by the handler.
ALSOF_ORDER = re.compile(
    r"\balsof\s+(?:ik\s+ben|(?:je|jij)\s+bent|(?:hij|zij|ze|het)\s+is|"
    r"(?:wij|we|jullie|zij|ze)\s+zijn)\s+(?:een|de|het)\s+\w+", re.I
)


def card_warnings(rows, raw=False):
    warnings = {}
    for row in rows:
        card = analysis_card(row, raw)
        if not isinstance(card, dict):
            continue  # Expected clarifications have no analysis to inspect.
        findings = []
        translations = card.get("translations")
        if isinstance(translations, dict):
            en, ru = translations.get("en"), translations.get("ru")
            if isinstance(en, list) and isinstance(ru, list) and len(en) == len(ru):
                seen = set()
                for i, pair in enumerate(zip(en, ru), 1):
                    if not all(isinstance(s, str) and s.strip() for s in pair):
                        continue
                    key = tuple(s.strip() for s in pair)
                    if key in seen:
                        findings.append(f"duplicate_translation_pair:{i}")
                    seen.add(key)
        examples = card.get("examples")
        if isinstance(examples, list):
            for i, example in enumerate(examples, 1):
                nl = example.get("nl") if isinstance(example, dict) else None
                if isinstance(nl, str) and ALSOF_ORDER.search(nl):
                    findings.append(f"alsof_word_order:{i}")
        if findings:
            warnings[row["id"]] = findings
    return warnings


def gloss_warnings(rows, raw=False):
    warnings = {}
    for row in rows:
        word = row["input"].casefold()
        if word not in GLOSS_WARNINGS:
            continue
        card = analysis_card(row, raw)
        if not isinstance(card, dict):
            warnings[row["id"]] = ["no_analysis"]
            continue
        translations = card.get("translations")
        ru = translations.get("ru") if isinstance(translations, dict) else None
        values = [g for g in ru if isinstance(g, str) and g.strip()] if isinstance(ru, list) else []
        findings = [] if values else ["no_glosses"]
        for gloss in values:
            for part in re.split(r"[/,;]", gloss):
                normalized = " ".join(part.casefold().split()).strip(" .!?«»")
                if normalized in GLOSS_WARNINGS[word]:
                    findings.append(part.strip())
        if word == "na regen komt zonneschijn":
            examples = card.get("examples")
            if isinstance(examples, list):
                for i, example in enumerate(examples, 1):
                    if not isinstance(example, dict):
                        continue
                    match = re.search(r"после бури (?:всегда )?наступает затишье", str(example.get("ru")), re.I)
                    if match:
                        findings.append(f"example {i}: {match.group()}")
        if findings:
            warnings[row["id"]] = findings
    return warnings


def malformed_provider_responses(rows):
    # HTTP success can still leave discovery without a usable JSON document.
    # Record only the case and stage, never the malformed text in the summary.
    failures = []
    for row in rows:
        for index, call in enumerate(row["calls"], 1):
            if call.get("status") != 200:
                continue
            raw = call.get("raw")
            stage = call["kind"]
            if stage == "choices":
                valid = isinstance(raw, dict) and isinstance(raw.get("choices"), list)
            else:
                valid = (isinstance(raw, dict) and isinstance(raw.get("dutch_lemma"), str)
                         and bool(raw["dutch_lemma"].strip()))
            if not valid:
                failures.append({"id": row["id"], "stage": stage, "call": index})
    return failures


def summarize(run_path):
    with Path(run_path).open() as stream:
        metadata = json.loads(next(stream))
        rows = [json.loads(line) for line in stream]
    dataset = metadata.get("dataset", "original")
    filenames = {"original": "cases.json", "mixed-v1": "mixed-v1.json", "prepositions-v1": "prepositions-v1.json", "gloss-v1": "gloss-v1.json"}
    corpus_path = Path(__file__).with_name(filenames[dataset])
    cases = json.loads(corpus_path.read_text())
    if metadata["corpusSha256"] != hashlib.sha256(corpus_path.read_bytes()).hexdigest():
        raise ValueError("Corpus digest mismatch")
    if [row["id"] for row in rows] != [case["id"] for case in cases]:
        raise ValueError("Incomplete run or mismatched case order")
    if any(row["input"] != case["input"] for row, case in zip(rows, cases)):
        raise ValueError("Mismatched corpus input")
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
        "gloss_warnings": {"provider": gloss_warnings(rows, raw=True), "card": gloss_warnings(rows)},
        "card_warnings": {"provider": card_warnings(rows, raw=True), "card": card_warnings(rows)},
        "by_kind": {k: counts([r for r in rows if r["kind"] == k]) for k in sorted({r["kind"] for r in rows})},
        "by_split": {s: counts([r for r in rows if r["split"] == s]) for s in sorted({r["split"] for r in rows})},
        "eligible_for_correction": counts(correctable),
        "automatic_corrections_on_those_inputs": counts(direct),
        "top3_intended_offers": sum(0 < (r["rank"] or 0) <= 3 for r in offers),
        "offers": len(offers),
        "same_warm_cache_cards": sum(r["source"] == "cache" and r["sameCard"] and not r["requiredProvider"] for r in repeats),
        "repeats_requiring_provider": sum(r["requiredProvider"] for r in repeats),
        "attempted_repeats": len(repeats),
        "cache_example_mismatches": [r["id"] for r in rows if (r["repeat"] or {}).get("sameExamples") is False],
        "cache_examples_checked": sum(isinstance(r.get("sameExamples"), bool) for r in repeats),
        "expected_clarifications": sum(c["action"] == "clarify" for c in cases),
        "correct_clarifications": sum(c["action"] == "clarify" and r["outcome"] == "clarify" for c, r in zip(cases, rows)),
        "calls": len(calls),
        "malformed_http_200": malformed_provider_responses(rows),
        "http": dict(Counter(str(c.get("status", "transport-error")) for c in calls)),
        "model_versions": dict(Counter(c.get("model", "unknown") for c in calls)),
        "median_cold_seconds_for_delivered_cards": round(statistics.median(r["elapsedMs"] for r in rows if r["data"])/1000, 2) if repeats else None,
        "usage": dict(usage),
    }


if __name__ == "__main__":
    print(json.dumps(summarize(sys.argv[1]), indent=2))
