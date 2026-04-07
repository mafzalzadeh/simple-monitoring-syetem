'use strict';

const express = require('express');
const client  = require('prom-client');

// ── Prometheus registry ────────────────────────────────────────────────────
const register = new client.Registry();
client.collectDefaultMetrics({ register });

const httpRequestsTotal = new client.Counter({
  name: 'http_requests_total',
  help: 'Total HTTP requests received',
  labelNames: ['method', 'route', 'status_code', 'service'],
  registers: [register],
});

const httpRequestDuration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request latency in seconds',
  labelNames: ['method', 'route', 'status_code', 'service'],
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2],
  registers: [register],
});

// ── App ────────────────────────────────────────────────────────────────────
const app = express();
app.use(express.json());

const SERVICE_NAME = 'service2';
let errorRate = 0.15;   // starts at 15 %

// Middleware: record every response
app.use((req, res, next) => {
  const start = process.hrtime();
  res.on('finish', () => {
    const [s, ns] = process.hrtime(start);
    const duration = s + ns / 1e9;
    const route    = (req.route && req.route.path) || req.path;
    httpRequestsTotal.inc({
      method: req.method, route, status_code: res.statusCode, service: SERVICE_NAME,
    });
    httpRequestDuration.observe({
      method: req.method, route, status_code: res.statusCode, service: SERVICE_NAME,
    }, duration);
  });
  next();
});

// ── Routes ─────────────────────────────────────────────────────────────────
app.get('/health', (_req, res) => {
  // Derive status from the configured error rate
  // (same thresholds as the Node Graph: ≤20% → UP, ≤40% → DEGRADED, >40% → DOWN)
  const status = errorRate <= 0.2 ? 'UP' : errorRate <= 0.4 ? 'DEGRADED' : 'DOWN';
  res.json({
    status,
    service  : SERVICE_NAME,
    version  : '1.0.0',
    errorRate,
    endpoints: {
      '/api/inventory': { status },
      '/api/users'    : { status },
    },
  });
});

app.get('/api/inventory', (req, res) => {
  if (Math.random() < errorRate) {
    const msgs = [
      'Database connection timeout',
      'Cache unavailable — inventory stale',
      'Inventory service overloaded',
    ];
    return res.status(500).json({
      error  : msgs[Math.floor(Math.random() * msgs.length)],
      service: SERVICE_NAME,
    });
  }
  // Simulate 50-300 ms variable latency
  setTimeout(() => {
    res.json({
      service  : SERVICE_NAME,
      timestamp: new Date().toISOString(),
      items    : [
        { sku: 'WIDGET-001', name: 'Widget',  stock: Math.floor(Math.random() * 100) + 1 },
        { sku: 'GADGET-002', name: 'Gadget',  stock: Math.floor(Math.random() * 50)       },
        { sku: 'DOOHICK-03', name: 'Doohickey', stock: Math.floor(Math.random() * 25)     },
      ],
    });
  }, 50 + Math.random() * 250);
});

// Used by service1 /api/users feature (user-db role)
app.get('/api/users', (_req, res) => {
  if (Math.random() < errorRate) {
    return res.status(500).json({ error: 'User database connection failed', service: SERVICE_NAME });
  }
  setTimeout(() => {
    res.json({
      service  : SERVICE_NAME,
      timestamp: new Date().toISOString(),
      users    : [
        { id: Math.floor(Math.random() * 1000), name: 'Alice', role: 'admin' },
        { id: Math.floor(Math.random() * 1000), name: 'Bob',   role: 'user'  },
      ],
    });
  }, 30 + Math.random() * 150);
});

// ── Demo control: set error rate (used by traffic-generator) ───────────────
app.post('/demo/error-rate/:rate', (req, res) => {
  const rate = parseFloat(req.params.rate);
  if (isNaN(rate) || rate < 0 || rate > 1) {
    return res.status(400).json({ error: 'rate must be a number in [0, 1]' });
  }
  errorRate = rate;
  console.log(`[${SERVICE_NAME}] ⚙️  Error rate → ${(errorRate * 100).toFixed(0)}%`);
  res.json({ ok: true, errorRate, pct: `${(errorRate * 100).toFixed(0)}%` });
});

app.get('/metrics', async (_req, res) => {
  res.set('Content-Type', register.contentType);
  res.end(await register.metrics());
});

// ── Start ──────────────────────────────────────────────────────────────────
const PORT = 3002;
app.listen(PORT, () =>
  console.log(`[${SERVICE_NAME}] Listening on http://0.0.0.0:${PORT}`));

