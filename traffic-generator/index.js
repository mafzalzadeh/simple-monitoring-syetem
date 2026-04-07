'use strict';

const axios = require('axios');

const SERVICE1_URL = process.env.SERVICE1_URL || 'http://service1:3001';
const SERVICE2_URL = process.env.SERVICE2_URL || 'http://service2:3002';
const SERVICE3_URL = process.env.SERVICE3_URL || 'http://service3:3003';
const SERVICE4_URL = process.env.SERVICE4_URL || 'http://service4:3004';
const SERVICE5_URL = process.env.SERVICE5_URL || 'http://service5:3005';

// ── Phase definitions ──────────────────────────────────────────────────────
// Each service has an independent error-rate cycle so they fail at different
// times — makes the Node Graph and Feature Health table more interesting.

const PHASES_SVC2 = [                              // Node.js  — 8 min loop
  { label: '✅  SVC2-NORMAL    ', rate: 0.10, duration: 3 * 60 * 1000 },
  { label: '⚠️   SVC2-DEGRADED  ', rate: 0.40, duration: 1 * 60 * 1000 },
  { label: '🚨  SVC2-CRITICAL  ', rate: 0.75, duration: 2 * 60 * 1000 },
  { label: '🔧  SVC2-RECOVERY  ', rate: 0.05, duration: 2 * 60 * 1000 },
];

const PHASES_SVC3 = [                              // Node.js  — 8 min loop, offset +3 min
  { label: '✅  SVC3-NORMAL    ', rate: 0.10, duration: 4 * 60 * 1000 },
  { label: '🚨  SVC3-CRITICAL  ', rate: 0.80, duration: 2 * 60 * 1000 },
  { label: '🔧  SVC3-RECOVERY  ', rate: 0.05, duration: 2 * 60 * 1000 },
];

const PHASES_SVC4 = [                              // Python   — 8 min loop, offset +1 min
  { label: '✅  SVC4-NORMAL    ', rate: 0.10, duration: 4 * 60 * 1000 },
  { label: '🚨  SVC4-CRITICAL  ', rate: 0.70, duration: 2 * 60 * 1000 },
  { label: '🔧  SVC4-RECOVERY  ', rate: 0.05, duration: 2 * 60 * 1000 },
];

const PHASES_SVC5 = [                              // Spring   — 8 min loop, offset +5 min
  { label: '✅  SVC5-NORMAL    ', rate: 0.10, duration: 5 * 60 * 1000 },
  { label: '🚨  SVC5-CRITICAL  ', rate: 0.80, duration: 1 * 60 * 1000 },
  { label: '🔧  SVC5-RECOVERY  ', rate: 0.05, duration: 2 * 60 * 1000 },
];

// ── Helpers ────────────────────────────────────────────────────────────────
async function setRate(url, rate) {
  try {
    await axios.post(`${url}/demo/error-rate/${rate}`, {}, { timeout: 3000 });
  } catch (e) {
    console.warn(`[traffic-gen] Could not set rate on ${url}: ${e.message}`);
  }
}

async function runPhases(name, phases, url, offsetMs = 0) {
  if (offsetMs > 0) await new Promise(r => setTimeout(r, offsetMs));
  let i = 0;
  while (true) {
    const p = phases[i % phases.length];
    console.log(`\n[traffic-gen] ${p.label}| ${name} error=${(p.rate * 100).toFixed(0)}% | ${p.duration / 1000}s`);
    await setRate(url, p.rate);
    await new Promise(r => setTimeout(r, p.duration));
    i++;
  }
}

// ── Continuous traffic ─────────────────────────────────────────────────────
async function runTraffic() {
  while (true) {
    // Three service1 features — each exercises a different downstream chain
    axios.get(`${SERVICE1_URL}/api/orders`,  { timeout: 5000 }).catch(() => {}); // → svc2 + svc3
    axios.get(`${SERVICE1_URL}/api/users`,   { timeout: 5000 }).catch(() => {}); // → svc2 + svc3
    axios.get(`${SERVICE1_URL}/api/reports`, { timeout: 8000 }).catch(() => {}); // → svc4 (Python) → svc5 (Spring)

    // Direct probes so individual service panels also see traffic
    axios.get(`${SERVICE2_URL}/api/inventory`,     { timeout: 5000 }).catch(() => {});
    axios.get(`${SERVICE3_URL}/api/payment`,        { timeout: 5000 }).catch(() => {});
    axios.get(`${SERVICE4_URL}/api/analytics`,      { timeout: 5000 }).catch(() => {});
    axios.get(`${SERVICE5_URL}/api/reports`,        { timeout: 5000 }).catch(() => {});

    await new Promise(r => setTimeout(r, 400 + Math.random() * 200));
  }
}

// ── Bootstrap ──────────────────────────────────────────────────────────────
async function main() {
  // Spring Boot (service5) needs extra time to start — wait 20 s before sending traffic
  console.log('[traffic-gen] Waiting 20 s for all services (incl. Spring Boot) to start …');
  await new Promise(r => setTimeout(r, 20_000));
  console.log('[traffic-gen] Starting traffic + independent phase cycles …');

  // All four cycles run concurrently with staggered offsets
  runPhases('svc2', PHASES_SVC2, SERVICE2_URL, 0          ).catch(console.error);
  runPhases('svc3', PHASES_SVC3, SERVICE3_URL, 3 * 60_000 ).catch(console.error); // +3 min
  runPhases('svc4', PHASES_SVC4, SERVICE4_URL, 1 * 60_000 ).catch(console.error); // +1 min
  runPhases('svc5', PHASES_SVC5, SERVICE5_URL, 5 * 60_000 ).catch(console.error); // +5 min
  runTraffic().catch(console.error);
}

main();
