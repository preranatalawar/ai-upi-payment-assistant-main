"""Research fraud signals for synthetic UPI-style transaction histories.

The supervised classifier is trained on generated examples. Its scores are
research/demo indicators and are not validated against real UPI fraud.
"""

from collections import defaultdict
from datetime import datetime, timedelta, timezone
from functools import lru_cache
import math
import random

import numpy as np
from sklearn.ensemble import IsolationForest, RandomForestClassifier
from sklearn.metrics import (
    accuracy_score,
    average_precision_score,
    confusion_matrix,
    f1_score,
    precision_score,
    recall_score,
)


FEATURE_NAMES = (
    "log_amount",
    "is_micro",
    "transactions_1m",
    "transactions_5m",
    "transactions_10m",
    "transactions_1h",
    "transactions_24h",
    "distinct_receivers_10m",
    "distinct_receivers_1h",
    "repeat_receiver_10m",
    "repeat_receiver_1h",
    "minutes_since_previous",
    "new_receiver",
    "off_hours",
    "historical_hourly_rate",
    "velocity_ratio",
)


def _parse_date(value):
    if isinstance(value, datetime):
        parsed = value
    elif value:
        parsed = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    else:
        parsed = datetime.now(timezone.utc)
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _receiver(transaction):
    return str(
        transaction.get("receiverHash")
        or transaction.get("receiver_hash")
        or transaction.get("receiver")
        or transaction.get("merchant")
        or "unknown"
    ).strip().lower()


def build_behavior_features(transactions):
    """Build per-transaction features using only that user's past activity."""
    indexed = []
    for original_index, transaction in enumerate(transactions):
        amount = float(transaction.get("amount", 0))
        if not math.isfinite(amount) or amount <= 0:
            raise ValueError("Transaction amounts must be finite positive numbers.")
        indexed.append(
            (
                original_index,
                transaction,
                _parse_date(transaction.get("date")),
                _receiver(transaction),
                amount,
            )
        )
    indexed.sort(key=lambda item: (item[2], item[0]))

    timestamps = [item[2].timestamp() for item in indexed]
    receiver_counts = defaultdict(int)
    output = [None] * len(indexed)
    first_timestamp = timestamps[0] if timestamps else 0
    windows = {"1m": 60, "5m": 300, "10m": 600, "1h": 3600, "24h": 86400}
    starts = {name: 0 for name in windows}
    window_receivers = {name: defaultdict(int) for name in windows}

    for sorted_index, (original_index, transaction, moment, receiver, amount) in enumerate(indexed):
        current_timestamp = timestamps[sorted_index]
        for name, seconds in windows.items():
            while (
                starts[name] < sorted_index
                and timestamps[starts[name]] < current_timestamp - seconds
            ):
                expired_receiver = indexed[starts[name]][3]
                window_receivers[name][expired_receiver] -= 1
                if window_receivers[name][expired_receiver] == 0:
                    del window_receivers[name][expired_receiver]
                starts[name] += 1
            window_receivers[name][receiver] += 1

        counts_10m = window_receivers["10m"]
        counts_1h = window_receivers["1h"]
        previous_count = sorted_index
        minutes_since_previous = (
            min(1440.0, (current_timestamp - timestamps[sorted_index - 1]) / 60)
            if sorted_index > 0
            else 1440.0
        )
        observed_hours = max((current_timestamp - first_timestamp) / 3600, 1.0)
        historical_hourly_rate = previous_count / observed_hours
        expected_hourly_count = max(historical_hourly_rate, 1 / 24)
        velocity_ratio = (sorted_index + 1 - starts["1h"]) / expected_hourly_count
        hour = moment.hour

        row = {
            "log_amount": math.log1p(amount),
            "is_micro": float(amount <= 500),
            "transactions_1m": sorted_index + 1 - starts["1m"],
            "transactions_5m": sorted_index + 1 - starts["5m"],
            "transactions_10m": sorted_index + 1 - starts["10m"],
            "transactions_1h": sorted_index + 1 - starts["1h"],
            "transactions_24h": sorted_index + 1 - starts["24h"],
            "distinct_receivers_10m": len(counts_10m),
            "distinct_receivers_1h": len(counts_1h),
            "repeat_receiver_10m": counts_10m.get(receiver, 0),
            "repeat_receiver_1h": counts_1h.get(receiver, 0),
            "minutes_since_previous": minutes_since_previous,
            "new_receiver": float(receiver_counts[receiver] == 0),
            "off_hours": float(hour < 6 or hour >= 23),
            "historical_hourly_rate": historical_hourly_rate,
            "velocity_ratio": min(100.0, velocity_ratio),
        }
        output[original_index] = {
            "transactionId": str(
                transaction.get("id")
                or transaction.get("_id")
                or original_index
            ),
            "date": moment.isoformat(),
            "receiverHash": receiver,
            "amount": amount,
            "features": row,
        }
        receiver_counts[receiver] += 1

    return output


def rule_score(features):
    """Return a transparent heuristic score and its human-readable reasons."""
    score = 0
    reasons = []
    if features["is_micro"] and features["transactions_10m"] >= 4:
        score += 25
        reasons.append("A rapid chain of small-value payments was detected.")
    if features["is_micro"] and features["distinct_receivers_10m"] >= 3:
        score += 25
        reasons.append("Small payments reached several different receivers in 10 minutes.")
    if features["is_micro"] and features["repeat_receiver_10m"] >= 3:
        score += 20
        reasons.append("Repeated small payments to the same receiver occurred in 10 minutes.")
    if features["transactions_1h"] >= 8:
        score += 20
        reasons.append("Transaction frequency is unusually high within one hour.")
    if features["velocity_ratio"] >= 4 and features["transactions_1h"] >= 4:
        score += 20
        reasons.append("Recent transaction velocity is elevated over the observed baseline.")
    if features["new_receiver"]:
        score += 10
        reasons.append("This receiver has not appeared in the prior transaction history.")
    if features["off_hours"]:
        score += 10
        reasons.append("The transaction occurred during an uncommon overnight period.")
    if features["transactions_5m"] >= 5:
        score += 20
        reasons.append("Five or more transactions occurred within five minutes.")
    return min(score, 100), reasons


def risk_category(score):
    if score >= 65:
        return "High Risk"
    if score >= 35:
        return "Medium Risk"
    return "Low Risk"


def _feature_vector(features):
    return [float(features[name]) for name in FEATURE_NAMES]


def _synthetic_transactions(user_count, transactions_per_user, seed):
    rng = random.Random(seed)
    generated = []
    origin = datetime(2025, 1, 1, tzinfo=timezone.utc)
    for user_index in range(user_count):
        user_key = f"synthetic-user-{user_index:04d}"
        count = max(20, transactions_per_user)
        user_start = origin + timedelta(days=user_index * (count * 2 + 5))
        receiver_pool = [f"receiver-{user_index}-{i}" for i in range(8)]
        fraud_user = user_index % 4 == 0
        fraud_start = rng.randint(8, 24)
        fraud_length = rng.randint(4, 8)
        fraud_receiver = rng.choice(receiver_pool)

        for index in range(count):
            is_fraud = fraud_user and fraud_start <= index < fraud_start + fraud_length
            if is_fraud:
                # Synthetic chain: very small payments, close together, to
                # repeating or rapidly changing receiver identities.
                moment = user_start + timedelta(
                    days=fraud_start * 2,
                    minutes=(index - fraud_start) * rng.randint(1, 3),
                )
                receiver = (
                    rng.choice(receiver_pool)
                    if (index - fraud_start) % 2
                    else fraud_receiver
                )
                amount = round(rng.uniform(8, 95), 2)
            else:
                minute_offset = rng.randint(7 * 60, 21 * 60)
                moment = user_start + timedelta(days=index * 2, minutes=minute_offset)
                receiver = rng.choice(receiver_pool)
                amount = round(rng.uniform(60, 1800), 2)

            generated.append(
                {
                    "id": f"{user_key}-tx-{index:04d}",
                    "userKey": user_key,
                    "amount": amount,
                    "receiverHash": receiver,
                    "date": moment.isoformat(),
                    "synthetic_label": int(is_fraud),
                }
            )
    generated.sort(key=lambda item: (item["date"], item["id"]))
    return generated


def build_synthetic_dataset(user_count=80, transactions_per_user=60, seed=42):
    """Return deterministic, explicitly synthetic transactions with labels."""
    return _synthetic_transactions(user_count, transactions_per_user, seed)


def synthetic_examples():
    base = datetime(2026, 1, 10, 12, 0, tzinfo=timezone.utc)
    return {
        "dataType": "synthetic examples, not real payment records",
        "examples": [
            {
                "scenario": "genuine_micro_payments",
                "transactions": [
                    {"amount": 28.5, "receiverHash": "cafe-a", "date": base.isoformat()},
                    {"amount": 42, "receiverHash": "bus-a", "date": (base + timedelta(hours=5)).isoformat()},
                    {"amount": 19, "receiverHash": "tea-a", "date": (base + timedelta(days=1)).isoformat()},
                ],
            },
            {
                "scenario": "rapid_repeated_micro_payment_chain",
                "transactions": [
                    {
                        "amount": 25 + index * 2,
                        "receiverHash": f"receiver-{index % 3}",
                        "date": (base + timedelta(minutes=index)).isoformat(),
                    }
                    for index in range(6)
                ],
            },
        ],
    }


def _training_rows(transactions):
    by_user = defaultdict(list)
    for transaction in transactions:
        by_user[transaction["userKey"]].append(transaction)

    rows = []
    for user_transactions in by_user.values():
        features = build_behavior_features(user_transactions)
        rows.extend(
            (feature, int(transaction["synthetic_label"]), transaction["date"])
            for feature, transaction in zip(features, user_transactions)
        )
    rows.sort(key=lambda item: item[2])
    return rows


def _fit_models(train_rows):
    vectors = np.asarray([_feature_vector(row[0]["features"]) for row in train_rows])
    labels = np.asarray([row[1] for row in train_rows], dtype=int)
    if len(set(labels)) < 2:
        raise ValueError("Synthetic training data must contain both classes.")
    classifier = RandomForestClassifier(
        n_estimators=120,
        max_depth=9,
        min_samples_leaf=2,
        class_weight="balanced",
        random_state=42,
        n_jobs=-1,
    )
    classifier.fit(vectors, labels)
    normal_vectors = vectors[labels == 0]
    anomaly_model = IsolationForest(
        n_estimators=120,
        contamination=0.08,
        random_state=42,
        n_jobs=-1,
    ).fit(normal_vectors)
    normal_scores = anomaly_model.score_samples(normal_vectors)
    return classifier, anomaly_model, float(np.quantile(normal_scores, 0.05)), float(
        np.quantile(normal_scores, 0.95)
    )


@lru_cache(maxsize=1)
def _demo_models():
    synthetic = build_synthetic_dataset(user_count=48, transactions_per_user=48, seed=17)
    return _fit_models(_training_rows(synthetic))


def _anomaly_risk(model, lower_score, upper_score, features):
    sample_score = float(model.score_samples(np.asarray([_feature_vector(features)]))[0])
    spread = max(upper_score - lower_score, 1e-6)
    return float(np.clip((upper_score - sample_score) / spread * 100, 0, 100))


def analyze_transactions(transactions, use_demo_model=True):
    if not isinstance(transactions, list) or not transactions:
        raise ValueError("Provide at least one transaction to analyze.")
    if len(transactions) > 5000:
        raise ValueError("A maximum of 5000 transactions can be analyzed at once.")

    feature_rows = build_behavior_features(transactions)
    classifier, anomaly_model, lower_score, upper_score = (
        _demo_models() if use_demo_model else (None, None, 0, 0)
    )
    results = []
    for feature_row in feature_rows:
        features = feature_row["features"]
        rule_risk, reasons = rule_score(features)
        if classifier is not None:
            vector = np.asarray([_feature_vector(features)])
            class_index = list(classifier.classes_).index(1)
            ml_risk = float(classifier.predict_proba(vector)[0][class_index] * 100)
            anomaly_risk = _anomaly_risk(
                anomaly_model, lower_score, upper_score, features
            )
            hybrid_risk = round(
                0.35 * rule_risk + 0.45 * ml_risk + 0.20 * anomaly_risk, 2
            )
        else:
            ml_risk = float(rule_risk)
            anomaly_risk = float(rule_risk)
            hybrid_risk = float(rule_risk)

        if not reasons and hybrid_risk >= 35:
            if features["new_receiver"]:
                reasons.append("The receiver is unfamiliar in this history.")
            if features["transactions_1h"] > 1:
                reasons.append("The transaction sequence differs from the synthetic model baseline.")
        if not reasons:
            reasons.append("No strong behavioral warning signal was found in the available history.")

        results.append(
            {
                **feature_row,
                "modelScores": {
                    "ruleBased": round(float(rule_risk), 2),
                    "randomForest": round(ml_risk, 2),
                    "isolationForest": round(anomaly_risk, 2),
                    "hybrid": hybrid_risk,
                },
                "riskScore": hybrid_risk,
                "riskCategory": risk_category(hybrid_risk),
                "reasons": reasons,
                "sequenceDetected": bool(
                    features["is_micro"]
                    and (
                        (
                            features["transactions_10m"] >= 4
                            and features["distinct_receivers_10m"] >= 2
                        )
                        or features["repeat_receiver_10m"] >= 4
                    )
                ),
                "explanationMethod": "behavioral feature rules",
                "trainingData": "synthetic UPI-style examples",
            }
        )

    sequences = [result for result in results if result["sequenceDetected"]]
    return {
        "predictions": results,
        "sequenceCount": len(sequences),
        "dataType": "user transaction history; model trained on synthetic examples",
        "modelVersion": "hybrid-research-v1",
    }


def _metrics(labels, scores, threshold):
    predictions = np.asarray(scores) >= threshold
    tn, fp, fn, tp = confusion_matrix(labels, predictions, labels=[0, 1]).ravel()
    return {
        "accuracy": round(float(accuracy_score(labels, predictions)), 4),
        "precision": round(float(precision_score(labels, predictions, zero_division=0)), 4),
        "recall": round(float(recall_score(labels, predictions, zero_division=0)), 4),
        "f1": round(float(f1_score(labels, predictions, zero_division=0)), 4),
        "falsePositiveRate": round(float(fp / max(fp + tn, 1)), 4),
        "prAuc": round(float(average_precision_score(labels, scores)), 4),
        "confusionMatrix": {"trueNegative": int(tn), "falsePositive": int(fp), "falseNegative": int(fn), "truePositive": int(tp)},
    }


def evaluate_synthetic_models(seed=2026):
    dataset = build_synthetic_dataset(user_count=64, transactions_per_user=48, seed=seed)
    rows = _training_rows(dataset)
    if len(rows) < 20:
        raise ValueError("Not enough generated data for a time-based evaluation.")
    split_index = max(1, min(len(rows) - 1, int(len(rows) * 0.8)))
    train_rows, test_rows = rows[:split_index], rows[split_index:]
    classifier, anomaly_model, lower_score, upper_score = _fit_models(train_rows)

    labels = np.asarray([row[1] for row in test_rows], dtype=int)
    rule_scores = np.asarray([rule_score(row[0]["features"])[0] for row in test_rows], dtype=float)
    vectors = np.asarray([_feature_vector(row[0]["features"]) for row in test_rows])
    class_index = list(classifier.classes_).index(1)
    ml_scores = classifier.predict_proba(vectors)[:, class_index] * 100
    anomaly_scores = np.asarray(
        [_anomaly_risk(anomaly_model, lower_score, upper_score, row[0]["features"]) for row in test_rows]
    )
    hybrid_scores = 0.35 * rule_scores + 0.45 * ml_scores + 0.20 * anomaly_scores

    return {
        "dataset": {
            "type": "synthetic",
            "labelMeaning": "generated behavior pattern, not a verified fraud record",
            "transactions": len(dataset),
            "trainingTransactions": len(train_rows),
            "testingTransactions": len(test_rows),
            "positiveTestingExamples": int(labels.sum()),
            "split": "chronological 80/20; features use only the transaction's prior history",
            "cutoff": train_rows[-1][2],
        },
        "models": {
            "ruleBased": _metrics(labels, rule_scores, 35),
            "randomForest": _metrics(labels, ml_scores, 50),
            "hybrid": _metrics(labels, hybrid_scores, 50),
        },
        "note": "Metrics describe this generated dataset only and must not be interpreted as real UPI fraud performance.",
    }
