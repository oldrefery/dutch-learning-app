"""Extract only grammar flags from Dutch sentences, without network access."""

import json
import sys

import spacy


def features(doc):
    flags = set()
    joined = {"plaatsvinden", "opstaan", "opbellen", "aanbellen", "inloggen",
              "uitstappen", "aankomen", "ophalen", "meenemen", "uitgaan"}
    for token in doc:
        word = token.lower_
        if token.pos_ == "ADJ" and (token.dep_ == "amod" or "prenom" in token.tag_):
            flags.add("adjective")
        if token.pos_ == "NOUN" and "Plur" in token.morph.get("Number") and word != token.lemma_:
            flags.add("plural")
            if any(d.lower_ in ("een", "het") and d.dep_ == "det" for d in token.children):
                flags.add("agreement")
        if token.dep_ == "compound:prt":
            # The Dutch tagger sometimes attaches a preposition and its
            # object as a particle even in 'wacht op de bus'.
            if (token.head.lemma_, word) not in {
                ("wachten", "op"), ("denken", "aan"), ("houden", "van")
            }:
                flags.add("separable")
        if token.dep_ == "aux:pass":
            flags.add("passive")
        if token.dep_ == "mark" and token.pos_ == "SCONJ" and (
            token.head.pos_ in ("VERB", "AUX") or any(c.pos_ == "AUX" for c in token.head.children)
        ):
            flags.add("subordinate")
        if token.pos_ not in ("AUX", "VERB"):
            continue
        if token.lemma_ in joined or word in {"plaatsvond", "plaatsvonden", "aankwam", "aankwamen"}:
            flags.add("separable")
        if word in ("zou", "zouden", "zal", "zullen"):
            flags.add("conditional" if word.startswith("zou") else "future")
        elif "Past" in token.morph.get("Tense"):
            flags.add("past")
        if "Part" in token.morph.get("VerbForm"):
            for aux in token.children:
                if aux.dep_ == "aux" and aux.lemma_ in ("zijn", "hebben"):
                    flags.add("pluperfect" if "Past" in aux.morph.get("Tense") else "perfect")
    if any(t.lower_ == "geworden" for t in doc) and "pluperfect" not in flags:
        if any(t.lower_ in ("ben", "bent", "zijn", "is") for t in doc):
            flags.add("perfect")
    return sorted(flags)


if __name__ == "__main__":
    nlp = spacy.load("nl_core_news_sm", exclude=["ner"])
    if (spacy.__version__, nlp.meta["version"]) != ("3.8.7", "3.8.0"):
        raise ValueError("Unexpected Dutch parser version")
    json.dump([features(doc) for doc in nlp.pipe(json.load(sys.stdin), batch_size=16)], sys.stdout)
