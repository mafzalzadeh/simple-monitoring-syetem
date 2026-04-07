'use strict';

const express = require('express');
const client  = require('prom-client');
const axios   = require('axios');

const register = new client.Registry();
client.collectDefaultMetrics({ register });

// ── Standard HTTP metrics ──────────────────────────────────────────────────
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

// Downstream call counter (service level)
const downstreamCallsTotal = new client.Counter({
  name: 'downstream_calls_total',
  help: 'Calls made to downstream services',
  labelNames: ['source', 'target', 'status'],
  registers: [register],
});

// ── Feature-level call counter ─────────────────────────────────────────────
// Tracks each feature's calls to its specific downstream target.
// Powers the "Feature Health Breakdown" table in Grafana.
const featureCallsTotal = new client.Counter({
  name: 'feature_calls_total',
  help: 'Calls made by a specific service feature to its downstream target',
  labelNames: ['service', 'feature', 'target', 'status'],
  registers: [register],
});

// ── Node Graph topology metrics ────────────────────────────────────────────
// Grafana Node Graph panel reads frames with specific field names:
//   Nodes frame : has "id" column  (but NOT "source"/"target")
//   Edges frame : has "source" AND "target" columns
//
// When queried with  instant=true + format=table,  Prometheus label names
// become column names → label "id" → column "id", etc.
//
// Node value (0.0–1.0) = health ratio updated every 15 s from featureWin.
const graphNode = new client.Gauge({
  name: 'service_graph_node',
  help: 'Dependency graph node: labels become columns (id, title, subtitle); value = health 0-1',
  labelNames: ['id', 'title', 'subtitle'],
  registers: [register],
});

// Edge value is always 1 (static topology – just existence matters).
const graphEdge = new client.Gauge({
  name: 'service_graph_edge',
  help: 'Dependency graph edge: labels become columns (id, source, target); value = 1',
  labelNames: ['id', 'source', 'target'],
  registers: [register],
});

// ── Static topology registration ───────────────────────────────────────────
// Level 0 – service nodes
graphNode.set({ id: 'svc1',        title: 'service1',       subtitle: '🔵 API Gateway'           }, 1);
graphNode.set({ id: 'svc2',        title: 'service2',       subtitle: '📦 Internal'               }, 1);
graphNode.set({ id: 'svc3',        title: 'service3',       subtitle: '🌐 External (Blackbox)'    }, 1);
graphNode.set({ id: 'svc4',        title: 'service4',       subtitle: '🐍 Python (FastAPI)'       }, 1);

// Level 1 – feature nodes inside service1 (health updated dynamically below)
graphNode.set({ id: 'feat-orders',  title: '/api/orders',   subtitle: 'Orders feature'            }, 1);
graphNode.set({ id: 'feat-users',   title: '/api/users',    subtitle: 'Users feature'             }, 1);
graphNode.set({ id: 'feat-reports', title: '/api/reports',  subtitle: 'Reports feature'           }, 1);

// Edges: service1 → its features
graphEdge.set({ id: 'e-s1-orders',   source: 'svc1',          target: 'feat-orders'  }, 1);
graphEdge.set({ id: 'e-s1-users',    source: 'svc1',          target: 'feat-users'   }, 1);
graphEdge.set({ id: 'e-s1-reports',  source: 'svc1',          target: 'feat-reports' }, 1);
// Edges: features → downstream services
graphEdge.set({ id: 'e-orders-s2',   source: 'feat-orders',   target: 'svc2'         }, 1);
graphEdge.set({ id: 'e-orders-s3',   source: 'feat-orders',   target: 'svc3'         }, 1);
graphEdge.set({ id: 'e-users-s2',    source: 'feat-users',    target: 'svc2'         }, 1);
graphEdge.set({ id: 'e-users-s3',    source: 'feat-users',    target: 'svc3'         }, 1);
graphEdge.set({ id: 'e-reports-s4',  source: 'feat-reports',  target: 'svc4'         }, 1);

// ── Feature health sliding window (15 s buckets) ───────────────────────────
const featureWin = {
  orders:  { ok: 0, total: 0 },
  users:   { ok: 0, total: 0 },
  reports: { ok: 0, total: 0 },
};

// ── Downstream SERVICE health window (15 s buckets) ────────────────────────
const serviceWin = {
  service2: { ok: 0, total: 0 },
  service3: { ok: 0, total: 0 },
  service4: { ok: 0, total: 0 },
};
const SERVICE_NODE = {
  service2: { id: 'svc2', title: 'service2', subtitle: '📦 Internal'            },
  service3: { id: 'svc3', title: 'service3', subtitle: '🌐 External (Blackbox)' },
  service4: { id: 'svc4', title: 'service4', subtitle: '🐍 Python (FastAPI)'    },
};

// Downstream dependencies per feature (used by /health and Node Graph)
const FEATURE_META = {
  orders:  { endpoint: '/api/orders',  downstreams: ['service2', 'service3'] },
  users:   { endpoint: '/api/users',   downstreams: ['service2', 'service3'] },
  reports: { endpoint: '/api/reports', downstreams: ['service4']             },
};

// ── Health helpers ─────────────────────────────────────────────────────────
function ratioToStatus(ratio) {
  if (ratio >= 0.8) return 'UP';
  if (ratio >= 0.6) return 'DEGRADED';
  return 'DOWN';
}

// Last computed health — persisted between 15 s windows for /health endpoint
const lastHealth = {
  features: {
    orders:  { ratio: 1, status: 'UP' },
    users:   { ratio: 1, status: 'UP' },
    reports: { ratio: 1, status: 'UP' },
  },
  services: {
    service2: { ratio: 1, status: 'UP' },
    service3: { ratio: 1, status: 'UP' },
    service4: { ratio: 1, status: 'UP' },
  },
};

function recordDownstream(target, success) {
  downstreamCallsTotal.inc({ source: SERVICE_NAME, target, status: success ? 'success' : 'error' });
  if (serviceWin[target]) {
    serviceWin[target].total++;
    if (success) serviceWin[target].ok++;
  }
}

function recordFeatureCall(feature, target, success) {
  featureCallsTotal.inc({ service: SERVICE_NAME, feature, target, status: success ? 'success' : 'error' });
  const w = featureWin[feature];
  if (w) { w.total++; if (success) w.ok++; }
}

// Update ALL node health values every 15 s
setInterval(() => {
  // Feature nodes (level 1)
  for (const [feat, w] of Object.entries(featureWin)) {
    const ratio  = w.total >= 3 ? w.ok / w.total : 1;
    const status = ratioToStatus(ratio);
    lastHealth.features[feat] = { ratio, status };
    graphNode.set({ id: `feat-${feat}`, title: `/api/${feat}`,
      subtitle: `${feat.charAt(0).toUpperCase() + feat.slice(1)} feature` }, ratio);
    w.ok = 0; w.total = 0;
  }
  // Service nodes (level 0 and level 2) — as seen from service1
  for (const [svc, w] of Object.entries(serviceWin)) {
    const ratio  = w.total >= 3 ? w.ok / w.total : 1;
    const status = ratioToStatus(ratio);
    lastHealth.services[svc] = { ratio, status };
    const node = SERVICE_NODE[svc];
    if (node) graphNode.set(node, ratio);
    w.ok = 0; w.total = 0;
  }
}, 15_000);

// ── App ────────────────────────────────────────────────────────────────────
const app = express();
const SERVICE_NAME = 'service1';
const SERVICE2_URL = process.env.SERVICE2_URL || 'http://service2:3002';
const SERVICE3_URL = process.env.SERVICE3_URL || 'http://service3:3003';  // external
const SERVICE4_URL = process.env.SERVICE4_URL || 'http://service4:3004';  // Python

app.use((req, res, next) => {
  const start = process.hrtime();
  res.on('finish', () => {
    const [s, ns] = process.hrtime(start);
    const route = (req.route && req.route.path) || req.path;
    httpRequestsTotal.inc({ method: req.method, route, status_code: res.statusCode, service: SERVICE_NAME });
    httpRequestDuration.observe({ method: req.method, route, status_code: res.statusCode, service: SERVICE_NAME }, (s + ns / 1e9));
  });
  next();
});

// ── Routes ─────────────────────────────────────────────────────────────────
app.get('/health', (_req, res) => {
  // Overall status = worst of all features and downstream services
  const allStatuses = [
    ...Object.values(lastHealth.features).map(f => f.status),
    ...Object.values(lastHealth.services).map(s => s.status),
  ];
  const overall = allStatuses.includes('DOWN')      ? 'DOWN'
                : allStatuses.includes('DEGRADED')  ? 'DEGRADED'
                : 'UP';

  // Build per-feature detail including downstream health
  const features = {};
  for (const [feat, meta] of Object.entries(FEATURE_META)) {
    const fh = lastHealth.features[feat];
    features[meta.endpoint] = {
      status     : fh.status,
      successRate: `${(fh.ratio * 100).toFixed(0)}%`,
      downstreams: Object.fromEntries(
        meta.downstreams.map(dep => {
          const sh = lastHealth.services[dep];
          return [dep, { status: sh.status, successRate: `${(sh.ratio * 100).toFixed(0)}%` }];
        })
      ),
    };
  }

  res.json({ status: overall, service: SERVICE_NAME, version: '1.0.0', features });
});

// ── Feature 1: Orders ─────────────────────────────────────────────────────
// Depends on: service2 /api/inventory  +  service3 /api/payment
app.get('/api/orders', async (_req, res) => {
  const [inv, pay] = await Promise.allSettled([
    axios.get(`${SERVICE2_URL}/api/inventory`, { timeout: 5000 }),
    axios.get(`${SERVICE3_URL}/api/payment`,   { timeout: 5000 }),
  ]);
  const invOk = inv.status === 'fulfilled';
  const payOk = pay.status === 'fulfilled';

  recordDownstream('service2', invOk);
  recordDownstream('service3', payOk);
  recordFeatureCall('orders', 'service2', invOk);
  recordFeatureCall('orders', 'service3', payOk);

  if (!invOk || !payOk) {
    const errors = [];
    if (!invOk) errors.push({ dep: 'service2/inventory', err: inv.reason?.message });
    if (!payOk) errors.push({ dep: 'service3/payment',   err: pay.reason?.message });
    return res.status(503).json({ error: 'Downstream failure', feature: 'orders', errors });
  }
  res.json({
    service: SERVICE_NAME, feature: 'orders',
    orderId: Math.floor(Math.random() * 90000) + 10000,
    items: [{ sku: 'WIDGET-001', qty: Math.ceil(Math.random() * 10) }],
    inventory: inv.value.data,
    payment:   pay.value.data,
  });
});

// ── Feature 2: Users ──────────────────────────────────────────────────────
// Depends on: service2 /api/users  +  service3 /api/notifications
app.get('/api/users', async (_req, res) => {
  const [usr, notif] = await Promise.allSettled([
    axios.get(`${SERVICE2_URL}/api/users`,         { timeout: 5000 }),
    axios.get(`${SERVICE3_URL}/api/notifications`, { timeout: 5000 }),
  ]);
  const usrOk   = usr.status   === 'fulfilled';
  const notifOk = notif.status === 'fulfilled';

  recordDownstream('service2', usrOk);
  recordDownstream('service3', notifOk);
  recordFeatureCall('users', 'service2', usrOk);
  recordFeatureCall('users', 'service3', notifOk);

  if (!usrOk || !notifOk) {
    const errors = [];
    if (!usrOk)   errors.push({ dep: 'service2/users',         err: usr.reason?.message   });
    if (!notifOk) errors.push({ dep: 'service3/notifications', err: notif.reason?.message });
    return res.status(503).json({ error: 'Downstream failure', feature: 'users', errors });
  }
  res.json({
    service: SERVICE_NAME, feature: 'users',
    userId:       Math.floor(Math.random() * 90000) + 10000,
    profile:      usr.value.data,
    notification: notif.value.data,
  });
});

// ── Feature 3: Reports ────────────────────────────────────────────────────
// Depends on: service4 (Python/FastAPI) /api/analytics
// service4 in turn calls service5 (Spring Boot) — 3-level chain
app.get('/api/reports', async (_req, res) => {
  const [analytics] = await Promise.allSettled([
    axios.get(`${SERVICE4_URL}/api/analytics`, { timeout: 8000 }),
  ]);
  const analyticsOk = analytics.status === 'fulfilled';

  recordDownstream('service4', analyticsOk);
  recordFeatureCall('reports', 'service4', analyticsOk);

  if (!analyticsOk) {
    return res.status(503).json({
      error: 'Downstream failure', feature: 'reports',
      errors: [{ dep: 'service4/analytics (Python)', err: analytics.reason?.message }],
    });
  }
  res.json({
    service: SERVICE_NAME, feature: 'reports',
    reportId: `RPT-${Math.floor(Math.random() * 90000) + 10000}`,
    analytics: analytics.value.data,
  });
});

app.get('/metrics', async (_req, res) => {
  res.set('Content-Type', register.contentType);
  res.end(await register.metrics());
});

const PORT = 3001;
app.listen(PORT, () => console.log(`[${SERVICE_NAME}] Listening on http://0.0.0.0:${PORT}`));
