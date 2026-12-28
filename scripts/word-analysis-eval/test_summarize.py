import unittest

from summarize import card_warnings, gloss_warnings, known_translation_regressions, malformed_provider_responses


def sample(word, ru):
    return {"id": "test", "input": word, "data": {"translations": {"ru": ru}}, "calls": []}


class CardWarnings(unittest.TestCase):
    def test_duplicates_require_both_languages_and_aligned_lists(self):
        row = sample("haar", ["её", "ей"])
        row["data"]["translations"]["en"] = ["her", "her"]
        row["calls"] = [{"kind": "analysis", "raw": {
            "translations": {"en": ["her", "her "], "ru": ["её", "её"]}
        }}]
        self.assertEqual(card_warnings([row], raw=True), {"test": ["duplicate_translation_pair:2"]})
        self.assertEqual(card_warnings([row]), {})
        for en in [["her", "hers"], ["her", "her", "her"], [None, None]]:
            row["data"]["translations"] = {"en": en, "ru": ["её", "её"]}
            self.assertEqual(card_warnings([row]), {})

    def test_checks_only_dutch_examples_and_reports_positions(self):
        row = sample("example", [])
        row["data"]["examples"] = [
            {"nl": "Ik ben het zwarte schaap."},
            {"nl": "Soms voelt het alsof ik ben het zwarte schaap van de familie, maar dat deert me niet."},
            {"nl": "Alsof zij  is een kind."},
            {"nl": "Alsof ik het zwarte schaap ben.", "ru": "alsof ik ben het schaap"},
            {"nl": "Alsof ik ben vergeten wie zij is."},
            None,
        ]
        self.assertEqual(card_warnings([row]), {"test": ["alsof_word_order:2", "alsof_word_order:3"]})
        self.assertEqual(card_warnings([row], raw=True), {})
        self.assertEqual(card_warnings([{"data": None}]), {})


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
