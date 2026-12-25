import json
import unittest
from pathlib import Path
from array import array
import fastplotcompute as c

root = Path(__file__).parents[1]
fixtures = json.loads((root / "spec/fixtures.json").read_text(encoding="utf-8"))
recipes = json.loads((root / "examples/sources.json").read_text(encoding="utf-8"))


class TestCore(unittest.TestCase):
    def test_vectors(self):
        items = [{"text": v[0], "values": v[2] if len(v) > 2 else {}} for v in fixtures["values"]]
        items += [{"text": v[0], "values": {"x": 1}} for v in fixtures["errors"]]
        actual = c._run({"op": "vectors", "items": items})
        for row, expected in zip(actual, fixtures["values"]):
            self.assertAlmostEqual(row["value"], expected[1], places=13)
        for row, expected in zip(actual[len(fixtures["values"]):], fixtures["errors"]):
            self.assertEqual((row["error"]["code"], row["error"]["start"]), tuple(expected[1:3]))

    def test_updates(self):
        with c.Session() as s:
            for d in recipes.values():
                self.assertEqual(s.resolve_sources(**d)["status"], "OK")
                self.assertFalse(s.resolve_sources(**d)["recomputed"])
            d = recipes["logistic"]
            s.resolve_sources(**d)
            d["sources"][0]["source"]["count"] += 4
            self.assertEqual(s.resolve_sources(**d)["evaluations"], 4)
            self.assertRaises(c.ComputationError, s.evaluate, "x", array("f", [1]))
            values = s.evaluate("x^2", array("d", [1, 2, 3]))
            self.assertTrue(s.cancel())
            self.assertRaises(c.ComputationError, s.evaluate, "x", array("d", [1]))
            self.assertEqual(s.evaluate("x", array("d", [1]))["y"][0], 1)
        self.assertEqual(values["y"].tolist(), [1, 4, 9])
        self.assertRaises(c.ComputationError, s.resolve_sources, d["sources"])
