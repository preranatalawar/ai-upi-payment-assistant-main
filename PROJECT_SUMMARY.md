# Intelligent UPI Fraud Detection for Micro-Transactions

## Overview

This project extends the UPI Spending Assistant into an academic research prototype. It retains authentication, transaction management, spending summaries, expense predictions, automatic categorization, insights, and budget recommendations. It adds explainable micro-transaction behavior analysis, receiver-pattern summaries, risk indicators, reviewable alerts, and synthetic model comparisons.

The app processes user-entered/simulated transaction records only. It does not connect to UPI payment rails, initiate or block payments, or prove that a transaction or person is fraudulent.

## Architecture

- **React frontend:** existing dashboard and transaction workflows, plus a Fraud Analytics page with risk, velocity, trend, receiver, explanation, and alert-review views.
- **Express/MongoDB backend:** JWT-protected APIs; user-scoped transaction, prediction, alert, receiver-risk, and model-evaluation records.
- **Python Flask AI service:** behavior feature engineering, rule-based scoring, synthetic-data Random Forest and Isolation Forest signals, hybrid scores, and chronological evaluation.

Receiver identifiers are hashed with the signed-in user's ID before persistence or AI analysis. The UI shows aliases rather than receiver IDs. Passwords continue to use bcrypt hashing, and secrets are configured through environment variables.

## Research behavior

The detector considers transaction amount, prior activity across multiple time windows, elapsed time, receiver diversity and repetition, receiver familiarity, and timing. It returns a 0-100 Low/Medium/High risk indicator with human-readable reasons.

The research comparison evaluates rule-based, Random Forest, and hybrid approaches using accuracy, precision, recall, F1-score, false-positive rate, and PR-AUC on a chronological 80/20 split of generated synthetic UPI-style scenarios. Synthetic labels and metrics are not verified real-world UPI fraud evidence. See [RESEARCH_GUIDE.md](./RESEARCH_GUIDE.md) for methods and limitations.

## Running and testing

Follow [QUICK_START.md](./QUICK_START.md) to start MongoDB, the backend, frontend, and AI service. From the `ai-model` directory, run Python tests with:

```powershell
python -m unittest discover -s tests -v
```

See [API_DOCUMENTATION.md](./API_DOCUMENTATION.md) for protected API details and [README.md](./README.md) for the application overview.
