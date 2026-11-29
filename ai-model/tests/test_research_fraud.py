import unittest
from datetime import datetime, timedelta, timezone

from research_fraud import (
    analyze_transactions,
    build_behavior_features,
    evaluate_synthetic_models,
    synthetic_examples,
)


class FraudFeatureTests(unittest.TestCase):
    def test_micro_payment_chain_uses_recent_receivers_and_time_windows(self):
        start = datetime(2026, 1, 10, 12, 0, tzinfo=timezone.utc)
        transactions = [
            {
                "id": f"tx-{index}",
                "amount": 25 + index,
                "receiverHash": f"receiver-{index % 3}",
                "date": (start + timedelta(minutes=index)).isoformat(),
            }
            for index in range(5)
        ]

        result = analyze_transactions(transactions)
        last = result["predictions"][-1]

        self.assertTrue(last["sequenceDetected"])
        self.assertEqual(last["features"]["transactions_10m"], 5)
        self.assertEqual(last["features"]["distinct_receivers_10m"], 3)
        self.assertGreaterEqual(last["riskScore"], 0)
        self.assertLessEqual(last["riskScore"], 100)
        self.assertTrue(last["reasons"])

    def test_feature_history_does_not_count_future_transactions(self):
        start = datetime(2026, 1, 10, 12, 0, tzinfo=timezone.utc)
        first = {
            "id": "first",
            "amount": 100,
            "receiverHash": "receiver-a",
            "date": start.isoformat(),
        }
        later = {
            "id": "later",
            "amount": 20,
            "receiverHash": "receiver-b",
            "date": (start + timedelta(minutes=1)).isoformat(),
        }

        before = build_behavior_features([first])[0]
        after = build_behavior_features([first, later])[0]

        self.assertEqual(before["features"], after["features"])
        self.assertEqual(before["features"]["transactions_1h"], 1)

    def test_evaluation_reports_metrics_on_temporal_synthetic_holdout(self):
        result = evaluate_synthetic_models(seed=4)
        required_metrics = {
            "accuracy",
            "precision",
            "recall",
            "f1",
            "falsePositiveRate",
            "prAuc",
        }

        self.assertEqual(result["dataset"]["type"], "synthetic")
        self.assertIn("chronological 80/20", result["dataset"]["split"])
        self.assertGreater(result["dataset"]["positiveTestingExamples"], 0)
        self.assertGreater(
            result["dataset"]["testingTransactions"],
            result["dataset"]["positiveTestingExamples"],
        )
        self.assertEqual(set(result["models"]), {"ruleBased", "randomForest", "hybrid"})
        for metrics in result["models"].values():
            self.assertTrue(required_metrics.issubset(metrics))
            for metric in required_metrics:
                self.assertGreaterEqual(metrics[metric], 0)
                self.assertLessEqual(metrics[metric], 1)

    def test_synthetic_examples_are_disclosed_as_generated(self):
        examples = synthetic_examples()
        self.assertIn("synthetic", examples["dataType"])
        self.assertEqual(len(examples["examples"]), 2)


if __name__ == "__main__":
    unittest.main()
