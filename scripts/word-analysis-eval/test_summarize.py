import unittest

from summarize import gloss_warnings, known_translation_regressions, malformed_provider_responses


def sample(word, ru):
    return {"id": "test", "input": word, "data": {"translations": {"ru": ru}}, "calls": []}


class GlossWarnings(unittest.TestCase):
    def test_scopes_nouns_and_typo_to_the_adjective(self):
        for bad in ["робость", "робокий", "робостивый", "застенчивость"]:
            self.assertEqual(gloss_warnings([sample("schuchter", ["робкий / " + bad])]), {"test": [bad]})
        for word, good in [("schuchterheid", "робость"), ("schuchter", "застенчивый"),
                           ("schuchter", "робость проявляющий, робкий")]:
            self.assertEqual(gloss_warnings([sample(word, [good])]), {})

    def test_separates_provider_from_card_and_examples(self):
        row = sample("schuchter", ["робкий"])
        row["data"]["examples"] = [{"ru": "Он проявил робость."}]
        row["calls"] = [{"kind": "analysis", "raw": {"translations": {"ru": ["Робость"]}}}]
        self.assertEqual(gloss_warnings([row], raw=True), {"test": ["Робость"]})
        self.assertEqual(gloss_warnings([row]), {})

    def test_retains_frozen_indicator_and_adds_separate_warnings(self):
        row = sample("met zijn tweetjes", ["в два голоса / вдвоём"])
        self.assertEqual(known_translation_regressions([row])["R17"]["status"], "not_observed")
        self.assertEqual(gloss_warnings([row]), {"test": ["в два голоса"]})
        row = sample("met zijn tweetjes", ["вдвоём / в двух словах"])
        self.assertEqual(known_translation_regressions([row])["R17"]["status"], "flagged")
        self.assertTrue(gloss_warnings([sample("Ik ben opgelucht", ["Я с облегчением."])]))
        self.assertEqual(gloss_warnings([sample("Ik ben opgelucht", ["Я с облегчением вздохнул."])]), {})

    def test_distinguishes_invalid_json_from_empty_choices_or_http_failure(self):
        row = sample("schuchterheid", [])
        row["calls"] = [
            {"kind": "choices", "status": 200, "raw": {"content": "truncated"}},
            {"kind": "choices", "status": 200, "raw": {"choices": []}},
            {"kind": "choices", "status": 503},
            {"kind": "analysis", "status": 200, "raw": {"dutch_lemma": "huis"}},
            {"kind": "analysis", "status": 200, "raw": None},
        ]
        self.assertEqual(malformed_provider_responses([row]), [
            {"id": "test", "stage": "choices", "call": 1},
            {"id": "test", "stage": "analysis", "call": 5},
        ])

    def test_proverb_and_unavailable_data(self):
        row = sample("na regen komt zonneschijn", ["после дождя выглянет солнце"])
        row["data"]["examples"] = [{"ru": "Бабушка говорила «После бури наступает затишье»."}]
        self.assertIn("example 1", gloss_warnings([row])["test"][0])
        self.assertEqual(gloss_warnings([row], raw=True), {"test": ["no_analysis"]})
        for value in [None, [], [None, " "], "робость"]:
            self.assertEqual(gloss_warnings([sample("schuchter", value)]), {"test": ["no_glosses"]})


if __name__ == "__main__":
    unittest.main()
