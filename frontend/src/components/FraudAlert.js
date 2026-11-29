// Fraud Alert Component
import React from 'react';
import './FraudAlert.css';

const FraudAlert = ({ alert, onStatusChange, loading }) => {
  const getSeverityColor = (severity) => {
    const colors = {
      Low: '#27ae60',
      Medium: '#f39c12',
      High: '#e74c3c',
      Critical: '#c0392b',
    };
    return colors[severity] || '#95a5a6';
  };

  const formatDate = (date) => {
    return new Date(date).toLocaleDateString('en-IN', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const rawRiskScore = Number(alert.riskScore) || 0;
  const riskPercentage = Math.round(rawRiskScore <= 1 ? rawRiskScore * 100 : rawRiskScore);
  const transactionId = typeof alert.transactionId === 'object'
    ? alert.transactionId?._id
    : alert.transactionId;

  return (
    <div className="fraud-alert-container">
      <div className="alert-header">
        <div className="alert-icon" style={{ backgroundColor: getSeverityColor(alert.severity) }}>
          🚨
        </div>
        <div className="alert-info">
          <h4>{alert.alertMessage}</h4>
          <p className="alert-time">{formatDate(alert.detectedAt)}</p>
        </div>
      </div>

      <div className="alert-details">
        <div className="detail-item">
          <label>Transaction:</label>
          <span>{transactionId ? String(transactionId).slice(-8) : 'Unavailable'}</span>
        </div>
        <div className="detail-item">
          <label>Amount:</label>
          <span className="amount-badge">₹{Number(alert.amount || 0).toFixed(2)}</span>
        </div>
        <div className="detail-item">
          <label>Risk Score:</label>
          <div className="risk-score-bar">
            <div
              className="risk-fill"
              style={{
                width: `${riskPercentage}%`,
                backgroundColor: getSeverityColor(alert.severity),
              }}
            />
          </div>
          <span className="risk-percentage">{riskPercentage}%</span>
        </div>
        <div className="detail-item">
          <label>Severity:</label>
          <span
            className="severity-badge"
            style={{ backgroundColor: getSeverityColor(alert.severity) }}
          >
            {alert.severity}
          </span>
        </div>
        <div className="detail-item">
          <label>Why it was flagged:</label>
          <span>{Array.isArray(alert.reasons) && alert.reasons.length ? alert.reasons.join(' ') : alert.reason || 'Behavioral risk indicator'}</span>
        </div>
      </div>

      <p className="alert-status">Review status: {alert.status}</p>
      <div className="alert-actions" aria-label="Update alert review status">
        {['Reviewed', 'Genuine', 'Suspicious'].map((status) => (
          <button
            key={status}
            className={`review-btn ${alert.status === status ? 'selected' : ''}`}
            onClick={() => onStatusChange(alert._id, status)}
            disabled={loading || alert.status === status}
          >
            {alert.status === status ? `${status} (selected)` : `Mark ${status}`}
          </button>
        ))}
      </div>
      <p className="alert-disclaimer">Risk indicators support review; they do not prove fraud.</p>
    </div>
  );
};

export default FraudAlert;
