# Intelligent UPI Fraud Detection for Micro-Transactions

## Research scope

This application extends the existing UPI Spending Assistant. It analyzes simulated transaction records only; it is not connected to UPI rails and cannot send, stop, or reverse payments.

The central contribution is an explainable hybrid detector for short chains of low-value payments. Each event is scored from its amount, preceding transaction frequency, elapsed time, receiver diversity and repetition, receiver familiarity, and time of day. Receiver identifiers are hashed with the signed-in user's ID before they are stored or sent to the Python service.

## Compared approaches

1. **Rule-based:** transparent behavioral thresholds produce a 0-100 score and readable reasons.
2. **Random Forest:** a supervised classifier trained on generated UPI-style patterns. Its labels are synthetic scenario labels, not confirmed fraud.
3. **Hybrid:** combines the rule score (35%), Random Forest score (45%), and an Isolation Forest anomaly score (20%). The Isolation Forest is fit on generated normal examples.

The hybrid result maps to **Low Risk** (0-34), **Medium Risk** (35-64), or **High Risk** (65-100). These are review indicators, not factual fraud labels. Feature-based reasons are displayed with each score; no SHAP dependency is required for these transparent rules.

## Feature windows

The model uses transaction counts over 1 minute, 5 minutes, 10 minutes, 1 hour, and 24 hours; unique receivers in 10 minutes and 1 hour; repeated payments to the current receiver; time since the preceding payment; new-receiver and overnight indicators; and a user-history velocity ratio. For each transaction, only its own timestamp and earlier events contribute to its features.

## Synthetic data and evaluation

`ai-model/research_fraud.py` generates deterministic synthetic sequences, including ordinary small purchases separated in time and rapid repeated small payments to one or several receivers. Generated labels describe those constructed scenarios and must not be presented as real fraud records.

The **Compare research models** action calls `POST /api/ai/research/evaluate`. The service sorts generated examples chronologically, trains on the first 80%, and evaluates the last 20%. It reports accuracy, precision, recall, F1-score, false-positive rate, and PR-AUC for all three approaches. Model results are saved to MongoDB for the signed-in user. The dashboard identifies the highest-F1 model on that synthetic holdout; this is not evidence that it is superior on real UPI traffic.

To run focused Python tests from `ai-model`:

```powershell
python -m unittest discover -s tests -v
```

The authenticated example endpoint `GET /api/ai/research/examples` returns clearly labelled generated examples. `GET /api/ai/fraud-analytics` returns user-scoped counts, risk trends, velocity summaries, receiver aliases, recent explanations, and alerts.

## Interpretation and limitations

- Synthetic scenario labels are useful for exercising the research pipeline, not for estimating real fraud-detection performance.
- There is no verified fraud ground truth or public payment dataset bundled with this project.
- Feature thresholds and the synthetic generator are research baselines; production use would require consented, representative, independently labelled data and calibration.
- Receiver statistics are scoped to one user's own history. They do not identify or accuse a person.
- Alerts can be marked **Reviewed**, **Genuine**, or **Suspicious** by the user. Those choices remain user feedback, not verified evidence.
- The project does not connect to a real UPI provider, expose receiver IDs in analytics, or initiate or block payments.
