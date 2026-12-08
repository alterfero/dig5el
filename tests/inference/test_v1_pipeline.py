"""Run with .venv-inference/bin/python -m unittest discover -s tests/inference -v."""
import contextlib
import hashlib
import importlib
import io
import json
import math
import os
from pathlib import Path
import sys
import tempfile
import unittest
import zipfile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "inference"))
import worker


class V1InferenceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.cwd = os.getcwd()
        cls.directory = tempfile.TemporaryDirectory(prefix="dig4el-inference-test-")
        with zipfile.ZipFile(ROOT / "inference/v1/assets.zip") as archive:
            archive.extractall(cls.directory.name)
        os.chdir(cls.directory.name)
        from libs import general_agents, ga_param_selection_utils, wals_utils, stats
        cls.ga, cls.psu, cls.wu, cls.stats = general_agents, ga_param_selection_utils, wals_utils, stats

    @classmethod
    def tearDownClass(cls):
        os.chdir(cls.cwd)
        cls.directory.cleanup()

    def test_numerical_engine_and_observers_are_the_unmodified_v1_source(self):
        manifest = json.loads((ROOT / "inference/v1/manifest.json").read_text())
        for name in ["general_agents", "cq_observers", "wals_utils", "grambank_utils", "grambank_wals_utils", "ga_param_selection_utils"]:
            relative = f"libs/{name}.py"
            self.assertEqual(hashlib.sha256((ROOT / "inference/v1" / relative).read_bytes()).hexdigest(), manifest["files"][relative])

    def test_observation_update_matches_analytic_multinomial_posterior(self):
        parameter = self.ga.LanguageParameter("Order of Subject and Verb")
        parameter.beliefs = {"390": .6, "391": .3, "392": .1}
        parameter.observations_inbox = [{"390": 3, "391": 1, "392": 0}]
        parameter.update_beliefs_from_observations()
        scores = [.6 * .9 ** 3 * .05, .3 * .9 * .05 ** 3, .1 * .05 ** 4]
        for probability, score in zip(parameter.beliefs.values(), scores):
            self.assertAlmostEqual(probability, score / sum(scores), places=12)
        self.assertTrue(parameter.locked)
        self.assertAlmostEqual(parameter.entropy, -sum(p * math.log(p) for p in parameter.beliefs.values()) / math.log(3))
        parameter.inject_peak_belief("391", 1, locked=True)
        parameter.observations_inbox = [{"390": 1000, "391": 0, "392": 0}]
        parameter.update_beliefs_from_observations()
        self.assertEqual(parameter.beliefs, {"390": 0, "391": 1, "392": 0})

    def test_sparse_frontier_obeys_depth_and_probability_thresholds(self):
        import networkx as nx
        graph = nx.DiGraph()
        graph.add_weighted_edges_from([("a", "b", .9), ("a", "c", .79), ("b", "d", .95), ("d", "e", .99)])
        belief = self.psu.BeliefState({"a": 1, "b": .9, "c": .01, "d": .1, "e": .01})
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(self.psu.expand_frontier(graph, {"a"}, .8, 2), {"b", "d"})
            self.assertEqual(self.psu.suggest_parameters(graph, belief, θ_CP=.8, θ_belief=.95, d=2, θ_score=.85, K=1), [("b", .9)])

    def test_real_dcq_observation_discovery_propagation_and_caretaker_override(self):
        from libs import cq_observers as obs, grambank_wals_utils as gwu
        template = json.loads((ROOT / "data/contribute/questionnaires/cq_A family album_1716852912.json").read_text())
        row_id, sentence = next((key, value) for key, value in template["dialog"].items() if value["text"] == "They died before I was born.")
        entry = {"sentence_data": sentence, "recording_data": {"translation": "ils meurent", "concept_words": {"Ref_2_people": "ils", "dying": "meurent"}, "comment": ""},
                 "speaker_gender": "male", "speaker_age": "adult", "listener_gender": "male", "listener_age": "adult", "language": "Test language",
                 "provenance": {"sourceId": "fixture-dcq", "rowId": row_id}}
        baseline_observation = obs.observer_order_of_subject_and_verb({0: entry}, "Test language", [" "], canonical=True)
        self.assertEqual(baseline_observation["agent-ready observation"], {"390": 1, "391": 0, "392": 0})
        payload = {"language": "Test language", "seed": 17, "corrections": {}, "kg": {"0": entry}, "tokensByTranslation": {"ils meurent": ["ils", "meurent"]}}
        wire = io.StringIO()
        with contextlib.redirect_stdout(io.StringIO()):
            worker.WIRE = wire
            result = worker.compute(payload)
        events = [json.loads(line) for line in wire.getvalue().splitlines()]
        self.assertEqual([(event["cycle"], event["iteration"]) for event in events if event["stage"] == "propagation"], [(cycle, iteration) for cycle in range(1, 4) for iteration in range(1, 4)])
        observed = next(item for item in result["observations"] if item["parameter"] == "Order of Subject and Verb")
        self.assertEqual(observed["counts"], baseline_observation["agent-ready observation"])
        self.assertEqual(observed["evidence"][0]["examples"][0]["sourceId"], "fixture-dcq")
        self.assertGreater(len(result["parameters"]), 1)
        sv = next(item for item in result["parameters"] if item["name"] == "Order of Subject and Verb")
        self.assertEqual(sv["winner"], "390")
        self.assertEqual(len(sv["history"]), 10)
        self.assertEqual(result["sentences"][0]["target_raw"], "ils meurent")
        self.assertIn("Ref_2_people", result["sentences"][0]["alterlingua"])
        # A correction is a discovery seed and wins over contradictory DCQ evidence.
        importlib.reload(self.stats)
        payload["corrections"] = {"Order of Subject and Verb": "391"}
        with contextlib.redirect_stdout(io.StringIO()):
            corrected = worker.compute(payload)
        sv = next(item for item in corrected["parameters"] if item["name"] == "Order of Subject and Verb")
        self.assertEqual((sv["winner"], sv["knownFrom"], sv["confidence"], sv["locked"]), ("391", "Caretaker", 100, True))
        self.assertTrue(all(snapshot["391"] == 1 for snapshot in sv["history"]))
        self.assertEqual(sv["values"][1]["name"], gwu.get_pvalue_name_from_value_code("391"))
        self.assertEqual(corrected["discovery"]["corrected"], 1)
        for item in corrected["parameters"]:
            self.assertAlmostEqual(sum(value["probability"] for value in item["values"]), 1)
            self.assertTrue(all(math.isfinite(value["probability"]) for value in item["values"]))


if __name__ == "__main__":
    unittest.main()
