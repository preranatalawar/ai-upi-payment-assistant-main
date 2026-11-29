"""
Flask API Server for AI Models
Provides endpoints for prediction, fraud detection, and categorization
"""

from flask import Flask, request, jsonify
from flask_cors import CORS
import json
from prediction import predict_next_month
from fraud_detection import detect_anomalies
from categorization import categorize_transaction, batch_categorize
from research_fraud import analyze_transactions, evaluate_synthetic_models, synthetic_examples

app = Flask(__name__)
CORS(app)

# Health check endpoint
@app.route('/health', methods=['GET'])
def health():
    return jsonify({
        'status': 'healthy',
        'service': 'UPI fraud research AI service',
        'fraud_model': 'hybrid-research-v1',
        'training_data': 'synthetic UPI-style examples'
    })

# Research fraud analysis endpoint
@app.route('/fraud/analyze', methods=['POST'])
def analyze_fraud():
    data = request.get_json(silent=True) or {}
    transactions = data.get('transactions')
    if not isinstance(transactions, list) or not transactions:
        return jsonify({'error': 'transactions must be a non-empty array'}), 400
    try:
        return jsonify(analyze_transactions(transactions)), 200
    except (TypeError, ValueError) as error:
        return jsonify({'error': str(error)}), 400
    except Exception as error:
        app.logger.exception('Fraud analysis failed')
        return jsonify({'error': 'Fraud analysis could not be completed'}), 500

@app.route('/fraud/evaluate', methods=['POST'])
def evaluate_fraud_models():
    data = request.get_json(silent=True) or {}
    seed = data.get('seed', 2026)
    if not isinstance(seed, int):
        return jsonify({'error': 'seed must be an integer'}), 400
    try:
        return jsonify(evaluate_synthetic_models(seed=seed)), 200
    except Exception as error:
        app.logger.exception('Synthetic model evaluation failed')
        return jsonify({'error': 'Model evaluation could not be completed'}), 500

@app.route('/fraud/synthetic-examples', methods=['GET'])
def get_synthetic_examples():
    return jsonify(synthetic_examples()), 200

# Prediction endpoint
@app.route('/predict', methods=['POST'])
def predict():
    """
    Predict next month's expenses
    Expected JSON: { "transactions": [...] }
    """
    try:
        data = request.get_json()
        transactions = data.get('transactions', [])
        
        if not transactions:
            return jsonify({
                'error': 'No transactions provided'
            }), 400
        
        prediction_result = predict_next_month(transactions)
        
        return jsonify(prediction_result), 200
    
    except Exception as e:
        return jsonify({
            'error': str(e)
        }), 500

# Fraud detection endpoint
@app.route('/detect-fraud', methods=['POST'])
def detect_fraud():
    """
    Detect fraudulent transactions
    Expected JSON: { "transactions": [...] }
    """
    try:
        data = request.get_json()
        transactions = data.get('transactions', [])
        
        if not transactions:
            return jsonify({
                'error': 'No transactions provided'
            }), 400
        
        analysis = analyze_transactions(transactions)
        flagged = [
            {
                'id': prediction['transactionId'],
                'merchant': transactions[index].get('merchant', 'Unknown'),
                'amount': prediction['amount'],
                'risk_score': prediction['riskScore'] / 100,
                'risk_score_100': prediction['riskScore'],
                'risk_level': prediction['riskCategory'],
                'reason': ' '.join(prediction['reasons']),
            }
            for index, prediction in enumerate(analysis['predictions'])
            if prediction['riskScore'] >= 35
        ]
        return jsonify({
            'fraud_transactions': flagged,
            'alerts': len(flagged),
            'data_type': analysis['dataType'],
        }), 200
    
    except (TypeError, ValueError) as e:
        return jsonify({'error': str(e)}), 400
    except Exception as e:
        app.logger.exception('Legacy fraud detection failed')
        return jsonify({
            'error': 'Fraud detection could not be completed'
        }), 500

# Categorization endpoint
@app.route('/categorize', methods=['POST'])
def categorize():
    """
    Categorize transactions
    Expected JSON: { "transactions": [...] } or { "merchant": "..." }
    """
    try:
        data = request.get_json()
        
        # Single merchant
        if 'merchant' in data:
            category = categorize_transaction(data['merchant'])
            return jsonify({
                'merchant': data['merchant'],
                'category': category
            }), 200
        
        # Multiple transactions
        if 'transactions' in data:
            transactions = data['transactions']
            categorized = batch_categorize(transactions)
            return jsonify({
                'transactions': categorized
            }), 200
        
        return jsonify({
            'error': 'Invalid request format'
        }), 400
    
    except Exception as e:
        return jsonify({
            'error': str(e)
        }), 500

# Batch prediction and analysis endpoint
@app.route('/analyze', methods=['POST'])
def analyze():
    """
    Complete analysis including prediction, fraud detection, and categorization
    """
    try:
        data = request.get_json()
        transactions = data.get('transactions', [])
        
        if not transactions:
            return jsonify({
                'error': 'No transactions provided'
            }), 400
        
        # Categorize transactions
        categorized_txs = batch_categorize(transactions)
        
        # Predict future expenses
        prediction = predict_next_month(categorized_txs)
        
        # Detect fraud
        fraud_detection = detect_anomalies(categorized_txs)
        
        return jsonify({
            'transactions': categorized_txs,
            'prediction': prediction,
            'fraud_detection': fraud_detection
        }), 200
    
    except Exception as e:
        return jsonify({
            'error': str(e)
        }), 500

if __name__ == '__main__':
    print("Starting AI Model Server on http://localhost:5000")
    app.run(debug=False, port=5000, host='127.0.0.1')
