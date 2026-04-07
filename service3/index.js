'use strict';

/**
 * service3 — simulates an EXTERNAL third-party service (e.g. a payment gateway).
 *
 * Key difference from service1/service2:
 *   ✗  No /metrics endpoint  — we don't own this service, we can't instrument it.
 *   ✓  Has /health           — Prometheus Blackbox Exporter probes this via HTTP.
 *
 * Monitoring strategy: Prometheus Blackbox Exporter sends an HTTP GET to /health
 * every 15 s and records probe_success{job="blackbox-service3"} = 1 (UP) or 0 (DOWN).
 */

const express = require('express');
const app     = express();
app.use(express.json());

const SERVICE_NAME = 'service3';
let errorRate = 0.15;

// ── Routes ─────────────────────────────────────────────────────────────────

// Blackbox Exporter probes this endpoint.
// When errorRate is high it returns 503 → probe_success becomes 0 → service shows as DOWN.
app.get('/health', (_req, res) => {
  // ⚠️  This endpoint intentionally returns 503 when errorRate is high —
  // the Blackbox Exporter probe checks for HTTP 200, so 503 = "DOWN" in Grafana.
  const endpointStatus = errorRate <= 0.2 ? 'UP' : errorRate <= 0.4 ? 'DEGRADED' : 'DOWN';
  const body = {
    status    : endpointStatus,
    service   : SERVICE_NAME,
    version   : '2.1.0',
    errorRate,
    monitoring: 'Blackbox Exporter HTTP probe (no /metrics endpoint)',
    endpoints : {
      '/api/payment'      : { status: endpointStatus },
      '/api/notifications': { status: endpointStatus },
    },
  };
  // Return 503 so the Blackbox Exporter registers this service as DOWN
  if (Math.random() < errorRate) {
    return res.status(503).json({ ...body, status: 'DOWN' });
  }
  res.json(body);
});

// Business endpoint called by service1
app.get('/api/payment', (_req, res) => {
  if (Math.random() < errorRate) {
    return res.status(500).json({ error: 'Payment gateway timeout', service: SERVICE_NAME });
  }
  setTimeout(() => {
    res.json({
      service      : SERVICE_NAME,
      transactionId: `TXN-${Math.floor(Math.random() * 900000) + 100000}`,
      status       : 'APPROVED',
      amount       : (Math.random() * 999 + 1).toFixed(2),
    });
  }, 100 + Math.random() * 400);
});

// Used by service1 /api/users feature (notification role)
app.get('/api/notifications', (_req, res) => {
  if (Math.random() < errorRate) {
    return res.status(500).json({ error: 'Notification gateway unavailable', service: SERVICE_NAME });
  }
  setTimeout(() => {
    res.json({
      service      : SERVICE_NAME,
      timestamp    : new Date().toISOString(),
      notifications: [
        { id: Math.floor(Math.random() * 1000), type: 'email', status: 'sent'    },
        { id: Math.floor(Math.random() * 1000), type: 'push',  status: 'pending' },
      ],
    });
  }, 80 + Math.random() * 300);
});

// Demo control — traffic-generator uses this to cycle error rate phases
app.post('/demo/error-rate/:rate', (req, res) => {
  const rate = parseFloat(req.params.rate);
  if (isNaN(rate) || rate < 0 || rate > 1) {
    return res.status(400).json({ error: 'rate must be a number in [0, 1]' });
  }
  errorRate = rate;
  console.log(`[${SERVICE_NAME}] ⚙️  Error rate → ${(errorRate * 100).toFixed(0)}%`);
  res.json({ ok: true, errorRate });
});

// ── NOTE: No /metrics endpoint ─────────────────────────────────────────────
// This service is "external" — you do not own it and cannot add instrumentation.
// Use Prometheus Blackbox Exporter to probe /health from the outside instead.

const PORT = 3003;
app.listen(PORT, () =>
  console.log(`[${SERVICE_NAME}] Listening on http://0.0.0.0:${PORT}  (no /metrics — monitored via Blackbox)`));

