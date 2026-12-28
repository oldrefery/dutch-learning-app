"""Run 7.4.3 checks plus positive evidence for the three beginner verbs."""
import json
from pathlib import Path
import sys
import spacy

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "graded-language"))
from parse import features


def beginner(doc, forms):
    verbs = [t for t in doc if t.pos_ in ("VERB", "AUX")]
    if len(verbs) != 1:
        return False
    verb = verbs[0]
    subjects = [t for t in verb.children if t.dep_ == "nsubj"]
    return (verb.lower_ in forms and verb.dep_ == "ROOT"
            and "Fin" in verb.morph.get("VerbForm")
            and "Pres" in verb.morph.get("Tense")
            and len(subjects) == 1 and subjects[0].i < verb.i)


if __name__ == "__main__":
    nlp = spacy.load("nl_core_news_sm", exclude=["ner"])
    if (spacy.__version__, nlp.meta["version"]) != ("3.8.7", "3.8.0"):
        raise ValueError("Unexpected Dutch parser version")
    items = json.load(sys.stdin)
    output = []
    for doc, (_, forms) in zip(nlp.pipe([s for s, _ in items]), items, strict=True):
        flags = features(doc)
        if forms and not beginner(doc, forms):
            flags.append("unverified-present")
        output.append(flags)
    json.dump(output, sys.stdout)
