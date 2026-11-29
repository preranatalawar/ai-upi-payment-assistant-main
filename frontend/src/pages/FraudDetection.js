import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import Navigation from '../components/Navigation';
import FraudAlertComponent from '../components/FraudAlert';
import { aiAPI } from '../services/api';

const riskColors = {
  'Low Risk': '#34d399',
  'Medium Risk': '#fbbf24',
  'High Risk': '#fb7185',
};

const metricNames = [
  ['accuracy', 'Accuracy'],
  ['precision', 'Precision'],
  ['recall', 'Recall'],
  ['f1', 'F1-score'],
  ['falsePositiveRate', 'False positive rate'],
  ['prAuc', 'PR-AUC'],
];

const FraudDetection = () => {
  const [analytics, setAnalytics] = useState(null);
  const [alerts, setAlerts] = useState([]);
  const [examples, setExamples] = useState(null);
  const [loading, setLoading] = useState(true);
  const [analysisRunning, setAnalysisRunning] = useState(false);
  const [evaluationRunning, setEvaluationRunning] = useState(false);
  const [updatingAlert, setUpdatingAlert] = useState(null);
  const [filter, setFilter] = useState('Active');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [evaluation, setEvaluation] = useState(null);

  const loadAnalytics = useCallback(async () => {
    const [analyticsResponse, alertResponse] = await Promise.all([
      aiAPI.getFraudAnalytics(),
      aiAPI.getFraudAlerts(),
    ]);
    setAnalytics(analyticsResponse.data.analytics);
    setAlerts(alertResponse.data.alerts || []);
    setEvaluation(
      analyticsResponse.data.analytics.latestEvaluation || null
    );
  }, []);

  useEffect(() => {
    let active = true;
    const loadPage = async () => {
      try {
        const [analyticsResponse, alertResponse] = await Promise.all([
          aiAPI.getFraudAnalytics(),
          aiAPI.getFraudAlerts(),
        ]);
        if (!active) return;
        setAnalytics(analyticsResponse.data.analytics);
        setAlerts(alertResponse.data.alerts || []);
        setEvaluation(analyticsResponse.data.analytics.latestEvaluation || null);
      } catch (requestError) {
        if (active) {
          setError(
            requestError.response?.data?.message ||
              'Could not load fraud analytics. Check that the backend and MongoDB are running.'
          );
        }
      } finally {
        if (active) setLoading(false);
      }

      try {
        const examplesResponse = await aiAPI.getSyntheticExamples();
        if (active) setExamples(examplesResponse.data);
      } catch (requestError) {
        if (active) {
          setError((current) =>
            current ||
            requestError.response?.data?.message ||
            'Synthetic research examples are unavailable; start the Python AI service.'
          );
        }
      }
    };
    loadPage();
    return () => {
      active = false;
    };
  }, []);

  const handleAnalyze = async () => {
    setAnalysisRunning(true);
    setError('');
    setNotice('');
    try {
      const response = await aiAPI.detectFraud();
      setNotice(response.data.message || 'Transaction history analysis completed.');
      await loadAnalytics();
    } catch (requestError) {
      setError(
        requestError.response?.data?.message ||
          'Could not analyze transactions. Confirm the Python service is running.'
      );
    } finally {
      setAnalysisRunning(false);
    }
  };

  const handleEvaluate = async () => {
    setEvaluationRunning(true);
    setError('');
    setNotice('');
    try {
      const response = await aiAPI.evaluateFraudModels();
      setEvaluation(response.data.evaluation);
      setNotice('Synthetic time-based model comparison completed and saved.');
      await loadAnalytics();
    } catch (requestError) {
      setError(
        requestError.response?.data?.message ||
          'Could not evaluate research models. Confirm the Python service is running.'
      );
    } finally {
      setEvaluationRunning(false);
    }
  };

  const handleAlertStatus = async (alertId, status) => {
    setUpdatingAlert(alertId);
    setError('');
    try {
      const response = await aiAPI.updateFraudAlertStatus(alertId, status);
      setAlerts((current) =>
        current.map((alert) => (alert._id === alertId ? response.data.alert : alert))
      );
      await loadAnalytics();
    } catch (requestError) {
      setError(
        requestError.response?.data?.message ||
          'Could not update this alert. Please retry.'
      );
    } finally {
      setUpdatingAlert(null);
    }
  };

  const filteredAlerts = useMemo(
    () => (filter === 'All' ? alerts : alerts.filter((alert) => alert.status === filter)),
    [alerts, filter]
  );
  const riskDistribution = useMemo(
    () =>
      Object.entries(analytics?.riskDistribution || {}).map(([name, value]) => ({
        name,
        value,
        color: riskColors[name],
      })),
    [analytics]
  );

  if (loading) {
    return (
      <div className="grid min-h-screen place-items-center bg-slate-950 text-slate-100">
        <p role="status" className="text-slate-300">Loading fraud analytics…</p>
      </div>
    );
  }

  const summary = analytics || {};
  const models = evaluation?.models || {};
  const bestModel = Object.entries(models).sort(
    (left, right) =>
      Number(right[1].f1 || 0) - Number(left[1].f1 || 0) ||
      Number(right[1].prAuc || 0) - Number(left[1].prAuc || 0)
  )[0];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <Navigation />
      <main className="mx-auto max-w-7xl space-y-8 px-4 py-8 sm:px-6 lg:px-8">
        <header className="flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="text-sm uppercase tracking-[0.3em] text-cyan-300/80">Research analytics</p>
            <h1 className="mt-2 text-3xl font-semibold text-white sm:text-4xl">Intelligent UPI Fraud Detection</h1>
            <p className="mt-3 max-w-3xl text-slate-400">
              Explore micro-payment sequences, user-specific transaction velocity, receiver patterns, and explainable risk indicators.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={handleAnalyze}
              disabled={analysisRunning}
              className="rounded-2xl bg-cyan-400 px-5 py-3 font-semibold text-slate-950 transition hover:bg-cyan-300 disabled:cursor-wait disabled:opacity-60"
            >
              {analysisRunning ? 'Analyzing…' : 'Analyze transactions'}
            </button>
            <button
              type="button"
              onClick={handleEvaluate}
              disabled={evaluationRunning}
              className="rounded-2xl border border-white/15 bg-slate-900 px-5 py-3 font-semibold text-slate-100 transition hover:bg-slate-800 disabled:cursor-wait disabled:opacity-60"
            >
              {evaluationRunning ? 'Evaluating…' : 'Compare research models'}
            </button>
          </div>
        </header>

        <aside className="rounded-2xl border border-amber-400/20 bg-amber-400/5 p-4 text-sm leading-6 text-amber-100">
          Scores are risk indicators for review, not proof of fraud. The supervised model and evaluation labels use synthetic UPI-style examples; they do not represent real-world UPI performance. No real payment network is connected.
        </aside>

        {error && (
          <div role="alert" className="rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4 text-rose-200">
            {error}
          </div>
        )}
        {notice && (
          <div role="status" className="rounded-2xl border border-emerald-400/20 bg-emerald-400/5 p-4 text-emerald-200">
            {notice}
          </div>
        )}

        <section aria-label="Fraud analytics summary" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
          {[
            ['Transactions analyzed', summary.transactionCount || 0],
            ['Risk indicators', summary.suspiciousCount || 0],
            ['High risk', summary.highRiskCount || 0],
            ['Micro-payment chains', summary.sequenceCount || 0],
            ['Open alerts', summary.openAlertCount || 0],
          ].map(([label, value]) => (
            <article key={label} className="glass-card p-5">
              <p className="text-xs uppercase tracking-[0.18em] text-slate-400">{label}</p>
              <p className="mt-3 text-3xl font-semibold text-white">{value}</p>
            </article>
          ))}
        </section>

        <section id="micro-chain" className="grid gap-6 xl:grid-cols-2">
          <article className="glass-card p-6">
            <h2 className="text-xl font-semibold text-white">Risk distribution</h2>
            <p className="mt-1 text-sm text-slate-400">Current per-transaction hybrid risk categories</p>
            {summary.transactionCount ? (
              <div className="mt-4 h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={riskDistribution} dataKey="value" nameKey="name" innerRadius={65} outerRadius={100} paddingAngle={4}>
                      {riskDistribution.map((entry) => <Cell key={entry.name} fill={entry.color} />)}
                    </Pie>
                    <Tooltip contentStyle={{ backgroundColor: '#0f172a', border: '1px solid #334155', color: '#fff' }} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <p className="mt-8 rounded-xl border border-white/10 bg-slate-900/70 p-5 text-sm text-slate-400">
                No analyzed transactions yet. Add transactions, then run analysis.
              </p>
            )}
            <div className="flex flex-wrap gap-4 text-sm text-slate-300">
              {riskDistribution.map((item) => (
                <span key={item.name} className="inline-flex items-center gap-2">
                  <i className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: item.color }} />
                  {item.name}: {item.value}
                </span>
              ))}
            </div>
          </article>

          <article id="velocity" className="glass-card p-6">
            <h2 className="text-xl font-semibold text-white">Transaction velocity</h2>
            <p className="mt-1 text-sm text-slate-400">Peak transactions per hour by transaction date (last 30 days)</p>
            {summary.velocityTrend?.length ? (
              <div className="mt-4 h-80">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={summary.velocityTrend}>
                    <defs>
                      <linearGradient id="velocityFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#22d3ee" stopOpacity={0.45} />
                        <stop offset="100%" stopColor="#22d3ee" stopOpacity={0.03} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid stroke="rgba(148, 163, 184, 0.15)" vertical={false} />
                    <XAxis dataKey="date" tick={{ fill: '#94a3b8', fontSize: 11 }} />
                    <YAxis allowDecimals={false} tick={{ fill: '#94a3b8' }} />
                    <Tooltip contentStyle={{ backgroundColor: '#0f172a', border: '1px solid #334155', color: '#fff' }} />
                    <Area type="monotone" dataKey="peakTransactionsPerHour" name="Peak per hour" stroke="#22d3ee" fill="url(#velocityFill)" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <p className="mt-8 rounded-xl border border-white/10 bg-slate-900/70 p-5 text-sm text-slate-400">Velocity data appears after transaction analysis.</p>
            )}
            <p className="mt-3 text-xs text-slate-500">Average hybrid risk across analyzed transactions: {summary.averageRiskScore || 0}/100</p>
          </article>
        </section>

        <section className="grid gap-6 xl:grid-cols-2">
          <article className="glass-card p-6">
            <h2 className="text-xl font-semibold text-white">Fraud risk trend</h2>
            <p className="mt-1 text-sm text-slate-400">Analyzed transactions by date and risk category</p>
            {summary.trend?.length ? (
              <div className="mt-4 h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={summary.trend}>
                    <CartesianGrid stroke="rgba(148, 163, 184, 0.15)" vertical={false} />
                    <XAxis dataKey="date" tick={{ fill: '#94a3b8', fontSize: 11 }} />
                    <YAxis allowDecimals={false} tick={{ fill: '#94a3b8' }} />
                    <Tooltip contentStyle={{ backgroundColor: '#0f172a', border: '1px solid #334155', color: '#fff' }} />
                    <Bar dataKey="highRisk" name="High risk" fill={riskColors['High Risk']} radius={[4, 4, 0, 0]} />
                    <Bar dataKey="mediumRisk" name="Medium risk" fill={riskColors['Medium Risk']} radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <p className="mt-8 rounded-xl border border-white/10 bg-slate-900/70 p-5 text-sm text-slate-400">No risk trend is available yet.</p>
            )}
          </article>

          <article id="receiver-risk" className="glass-card p-6">
            <h2 className="text-xl font-semibold text-white">Receiver activity</h2>
            <p className="mt-1 text-sm text-slate-400">Aliases are user-specific; the submitted receiver ID is not stored in raw form.</p>
            {summary.receiverRisks?.length ? (
              <div className="mt-5 overflow-x-auto">
                <table className="w-full min-w-[35rem] text-left text-sm">
                  <thead className="text-xs uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="pb-3">Receiver alias</th>
                      <th className="pb-3">Payments</th>
                      <th className="pb-3">Risk indicators</th>
                      <th className="pb-3">Peak risk</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {summary.receiverRisks.map((receiver) => (
                      <tr key={receiver._id}>
                        <td className="py-3 font-medium text-slate-200">{receiver.receiverAlias}</td>
                        <td className="py-3 text-slate-300">{receiver.transactionCount}</td>
                        <td className="py-3 text-slate-300">{receiver.suspiciousTransactionCount}</td>
                        <td className="py-3 text-slate-300">{Math.round(receiver.peakRiskScore)}/100</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="mt-8 rounded-xl border border-white/10 bg-slate-900/70 p-5 text-sm text-slate-400">Receiver activity appears after transactions are analyzed.</p>
            )}
          </article>
        </section>

        <section id="explainable-risk" className="glass-card p-6">
          <h2 className="text-xl font-semibold text-white">Recent explainable risk scores</h2>
          <p className="mt-1 text-sm text-slate-400">Feature-based reasons describe the behavior that raised a risk indicator.</p>
          {summary.recentPredictions?.length ? (
            <div className="mt-5 space-y-3">
              {summary.recentPredictions.map((prediction) => (
                <article key={prediction._id} className="rounded-2xl border border-white/10 bg-slate-900/70 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="font-semibold text-white">
                        {prediction.transactionId?.merchant || 'Transaction'}
                        {' · '}₹{Number(prediction.transactionId?.amount || 0).toFixed(2)}
                      </h3>
                      <p className="mt-1 text-xs text-slate-500">ID: {prediction.transactionId?._id || prediction.transactionId}</p>
                    </div>
                    <span className="rounded-full px-3 py-1 text-xs font-semibold" style={{ color: riskColors[prediction.riskCategory], backgroundColor: `${riskColors[prediction.riskCategory]}1a` }}>
                      {prediction.riskCategory}: {Math.round(prediction.riskScore)}/100
                    </span>
                  </div>
                  <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-slate-300">
                    {(prediction.reasons || []).map((reason) => <li key={reason}>{reason}</li>)}
                  </ul>
                  <p className="mt-3 text-xs text-slate-500">
                    Rule {Math.round(prediction.modelScores?.ruleBased || 0)} · Random Forest {Math.round(prediction.modelScores?.randomForest || 0)} · Hybrid {Math.round(prediction.modelScores?.hybrid || 0)}
                  </p>
                </article>
              ))}
            </div>
          ) : (
            <p className="mt-5 text-sm text-slate-400">Per-transaction explanations will appear after analysis.</p>
          )}
        </section>

        <section id="model-evaluation" className="glass-card p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-xl font-semibold text-white">Research model comparison</h2>
              <p className="mt-1 text-sm text-slate-400">Rule-based vs synthetic-trained Random Forest vs hybrid behavior scoring</p>
            </div>
            {evaluation?.dataset && (
              <p className="text-xs text-slate-500">
                Chronological 80/20 split · {evaluation.dataset.trainingTransactions} train / {evaluation.dataset.testingTransactions} test
              </p>
            )}
          </div>
          {Object.keys(models).length ? (
            <>
              <div className="mt-5 grid gap-4 lg:grid-cols-3">
                {Object.entries(models).map(([name, metrics]) => (
                  <article key={name} className="rounded-2xl border border-white/10 bg-slate-900/70 p-4">
                    <h3 className="font-semibold capitalize text-white">{name.replace(/([A-Z])/g, ' $1')}</h3>
                    <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
                      {metricNames.map(([key, label]) => (
                        <div key={key}>
                          <dt className="text-xs text-slate-500">{label}</dt>
                          <dd className="mt-1 font-semibold text-slate-200">{Number(metrics[key] || 0).toFixed(3)}</dd>
                        </div>
                      ))}
                    </dl>
                  </article>
                ))}
              </div>
              {bestModel && (
                <p className="mt-4 rounded-xl border border-cyan-400/20 bg-cyan-400/5 p-4 text-sm leading-6 text-cyan-100">
                  On this synthetic chronological holdout, <strong className="capitalize">{bestModel[0].replace(/([A-Z])/g, ' $1')}</strong> has the highest F1-score ({Number(bestModel[1].f1).toFixed(3)}); F1 balances precision and recall. PR-AUC is used to break F1 ties. This comparison does not establish real-world UPI performance.
                </p>
              )}
            </>
          ) : (
            <p className="mt-5 text-sm text-slate-400">Run the comparison to generate saved evaluation results.</p>
          )}
          {evaluation?.note && <p className="mt-4 text-xs leading-5 text-amber-200/80">{evaluation.note}</p>}
        </section>

        <section className="glass-card p-6">
          <h2 className="text-xl font-semibold text-white">Synthetic research examples</h2>
          <p className="mt-1 text-sm text-slate-400">{examples?.dataType || 'Examples are generated, not real payment records.'}</p>
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            {(examples?.examples || []).map((example) => (
              <article key={example.scenario} className="rounded-2xl border border-white/10 bg-slate-900/70 p-4">
                <h3 className="font-semibold text-slate-100">{example.scenario.replaceAll('_', ' ')}</h3>
                <p className="mt-2 text-sm text-slate-400">{example.transactions.length} sample transactions · {example.transactions.map((transaction) => `₹${transaction.amount}`).join(', ')}</p>
              </article>
            ))}
          </div>
        </section>

        <section id="alerts" className="glass-card p-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-xl font-semibold text-white">Fraud alert history</h2>
              <p className="mt-1 text-sm text-slate-400">Review, mark genuine, or mark suspicious. These are user review statuses, not verified labels.</p>
            </div>
            <label className="text-sm text-slate-300">
              Show
              <select
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                className="ml-2 rounded-xl border border-white/10 bg-slate-900 px-3 py-2 text-slate-100"
              >
                {['Active', 'Reviewed', 'Genuine', 'Suspicious', 'All'].map((status) => <option key={status}>{status}</option>)}
              </select>
            </label>
          </div>
          <div className="mt-5">
            {filteredAlerts.length ? (
              filteredAlerts.map((alert) => (
                <FraudAlertComponent
                  key={alert._id}
                  alert={alert}
                  onStatusChange={handleAlertStatus}
                  loading={updatingAlert === alert._id}
                />
              ))
            ) : (
              <p className="rounded-xl border border-white/10 bg-slate-900/70 p-5 text-sm text-slate-400">
                No alerts match this filter. Run analysis after adding transaction history to check for risk indicators.
              </p>
            )}
          </div>
        </section>
      </main>
    </div>
  );
};

export default FraudDetection;
