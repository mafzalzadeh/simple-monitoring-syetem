# 🎯 Microservices Monitoring Demo

![Prometheus](https://img.shields.io/badge/Prometheus-E6522C?style=flat&logo=prometheus&logoColor=white)
![Grafana](https://img.shields.io/badge/Grafana-F46800?style=flat&logo=grafana&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-339933?style=flat&logo=node.js&logoColor=white)
![Python](https://img.shields.io/badge/Python-3776AB?style=flat&logo=python&logoColor=white)
![Spring Boot](https://img.shields.io/badge/Spring%20Boot-6DB33F?style=flat&logo=springboot&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-2496ED?style=flat&logo=docker&logoColor=white)

> A production-style reference implementation demonstrating how **Prometheus + Grafana** cover every real-world monitoring requirement — API health checks, configurable error-rate thresholds, upstream/downstream service tracking, external service probing, and feature-level dependency trees — **across Node.js, Python, and Java (Spring Boot) services** — using standard open-source tooling with no custom infrastructure.

---

## 🏗️ Architecture

```
┌─────────────────────────────────────────────────────────────────────────┐
│                            Docker Network                               │
│                                                                         │
│  ┌───────────────────────────────────────────────────────────────────┐  │
│  │     traffic-generator  ─  auto-cycles error rates & traffic       │  │
│  └─────────────────────────────────────┬─────────────────────────────┘  │
│                                        │ HTTP                           │
│                                        ▼                                │
│  ┌───────────────────────────────────────────────────────────────────┐  │
│  │           service1  :3001  (Node.js  ·  API Gateway)              │  │
│  │      /api/orders         /api/users         /api/reports          │  │
│  └──────────┬──────────────────────┬────────────────────┬────────────┘  │
│             │                      │                    │               │
│        inv+users               pay+notif            analytics           │
│             │                      │                    │               │
│             ▼                      ▼                    ▼               │
│  ┌──────────────────┐  ┌──────────────────┐  ┌──────────────────────┐  │
│  │  service2  :3002 │  │  service3  :3003 │  │   service4  :3004    │  │
│  │  Node.js         │  │  Node.js         │  │   Python / FastAPI   │  │
│  │  INTERNAL        │  │  EXTERNAL        │  │   INTERNAL           │  │
│  │  /metrics ✓      │  │  (no /metrics)   │  │   /metrics ✓         │  │
│  └──────────────────┘  └────────┬─────────┘  └──────────┬───────────┘  │
│                                 │ HTTP probe              │ /reports    │
│                        ┌────────▼─────────┐               ▼             │
│                        │  blackbox  :9115 │    ┌──────────────────────┐ │
│                        │  HTTP exporter   │    │   service5  :3005    │ │
│                        └────────┬─────────┘    │   Spring Boot        │ │
│                                 │              │   /actuator/         │ │
│                                 │              │   prometheus ✓       │ │
│                                 │              └──────────────────────┘ │
│                                 │                                       │
│                                 ▼                                       │
│  ┌───────────────────────────────────────────────────────────────────┐  │
│  │                       Prometheus  :9090                           │  │
│  │   · scrapes /metrics              ─  service1, service2, service4 │  │
│  │   · scrapes /actuator/prometheus  ─  service5                     │  │
│  │   · HTTP probe via blackbox       ─  service3                     │  │
│  │   · evaluates alert rules  ·  scrape interval: 15 s               │  │
│  └─────────────────────────────────────┬─────────────────────────────┘  │
│                                        │                                │
│  ┌─────────────────────────────────────▼─────────────────────────────┐  │
│  │         Grafana  :3000  ·  auto-provisioned 26-panel dashboard    │  │
│  └───────────────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## 🚀 Quick Start

### Prerequisites

- [Docker](https://docs.docker.com/get-docker/) & [Docker Compose](https://docs.docker.com/compose/install/) v2+
- Ports **3000, 3001–3005, 9090, 9115** free on your machine

### Run

```bash
git clone https://github.com/your-username/test-monitoring.git
cd test-monitoring
docker compose up --build
```

Wait ~40 seconds for all services to start (Spring Boot takes a little longer), then open **http://localhost:3000**.  
No login required — or sign in as `admin / admin`.

The dashboard loads automatically. Navigate to **Dashboards → Microservices Monitoring Dashboard**.

| URL | What it is |
|-----|------------|
| http://localhost:3000 | **Grafana** — live 26-panel dashboard |
| http://localhost:9090 | **Prometheus** — raw metrics, targets, alert rules |
| http://localhost:9115 | Blackbox Exporter — probe results for service3 |
| http://localhost:3001/health | service1 (Node.js) health |
| http://localhost:3002/health | service2 (Node.js) health + current error rate |
| http://localhost:3003/health | service3 (Node.js external) health + current error rate |
| http://localhost:3004/health | service4 (Python) health + current error rate |
| http://localhost:3005/health | service5 (Spring Boot) health + current error rate |

---

## 📊 Dashboard Capabilities

### 1 — API Health Checking (any framework, any language)

| Service | Language | Monitoring method | Why |
|---------|----------|-------------------|-----|
| service1 | Node.js  | `up{job="service1"}` via `/metrics` scrape | Full prom-client instrumentation |
| service2 | Node.js  | `up{job="service2"}` via `/metrics` scrape | Full prom-client instrumentation |
| service3 | Node.js  | `probe_success` via Blackbox HTTP probe | **External** — no `/metrics`. Blackbox Exporter probes `/health` every 15 s. Works for any HTTP endpoint regardless of language. |
| service4 | **Python**   | `up{job="service4"}` via `/metrics` scrape | `prometheus_client` library |
| service5 | **Java / Spring Boot** | `up{job="service5"}` via `/actuator/prometheus` scrape | Micrometer + `micrometer-registry-prometheus` |

---

### 2 — Configurable Error-Rate Thresholds & Alerting

The traffic-generator runs **four independent error-rate cycles** with staggered offsets — services fail at different times to simulate realistic production incidents:

| Service | Language | Cycle | Offset | Peak error rate |
|---------|----------|-------|--------|-----------------|
| service2 | Node.js | 8 min | +0 min | 75 % |
| service3 | Node.js | 8 min | +3 min | 80 % |
| service4 | Python  | 8 min | +1 min | 70 % |
| service5 | Spring  | 8 min | +5 min | 80 % |

The **"🚨 Error Rate per Service"** panel uses a single `by (service)` query — it automatically covers **all services** (Node.js, Python, Spring Boot) in one graph with:
- A **yellow threshold line at 40 %** (warning)
- A **red threshold line at 60 %** (critical — "3 of 5 calls failing")

This works because **all services emit `http_requests_total` with identical label schemas**, regardless of language:
- Node.js → `prom-client` Counter
- Python → `prometheus_client` Counter
- Spring Boot → custom `MetricsConfig` interceptor wrapping Micrometer with the same label names

---

### 3 — Upstream / Downstream Service Tracking

service1 calls service2, service3, and service4 **in parallel** (`Promise.allSettled`).  
service4 (Python) calls service5 (Spring Boot), forming a **3-level deep chain**:

```
service1 (Node.js) → /api/reports → service4 (Python) → service5 (Spring Boot)
```

Each call is tracked at two levels — service level and feature level:

```
downstream_calls_total{source="service1", target="service4", status="success|error"}
downstream_calls_total{source="service4", target="service5", status="success|error"}
```

---

### 4 — Feature-Level Dependency Tree (Node Graph)

service1 has three features, each with different downstream dependencies:

```
              [service1  🔵 Node.js]
            /           |           \
  [/api/orders]   [/api/users]   [/api/reports]   ← feature nodes
   🟢/🟡/🔴        🟢/🟡/🔴      🟢/🟡/🔴       ← colour = last-15s health
    /     \          /     \           |
 [svc2] [svc3]   [svc2] [svc3]    [svc4 🐍 Python]
                                        |
                                  [svc5 ☕ Spring]  ← 3-level deep chain
```

**Node deduplication:** both service1 and service4 expose `service_graph_node{id="svc4", ...}`. Grafana uses `min by (id, title, subtitle)` — always picking the **lower** (worse) health value, which reflects the live sliding-window state from service4.

---

## 🛠️ Manual Demo Controls

```bash
# ── Trigger failures ──────────────────────────────────────────────────
curl -X POST http://localhost:3002/demo/error-rate/0.80   # service2 (Node.js) → critical
curl -X POST http://localhost:3003/demo/error-rate/1.0    # service3 (external) → down
curl -X POST http://localhost:3004/demo/error-rate/0.80   # service4 (Python)  → critical
curl -X POST http://localhost:3005/demo/error-rate/0.80   # service5 (Spring)  → critical

# ── Restore all to normal ─────────────────────────────────────────────
curl -X POST http://localhost:3002/demo/error-rate/0.05
curl -X POST http://localhost:3003/demo/error-rate/0.05
curl -X POST http://localhost:3004/demo/error-rate/0.05
curl -X POST http://localhost:3005/demo/error-rate/0.05

# ── Check health ──────────────────────────────────────────────────────
curl http://localhost:3001/health  &&  curl http://localhost:3004/health
curl http://localhost:3005/actuator/health   # Spring Boot Actuator

# ── Raw metrics per language ──────────────────────────────────────────
curl http://localhost:3001/metrics             # Node.js  (prom-client)
curl http://localhost:3004/metrics             # Python   (prometheus_client)
curl http://localhost:3005/actuator/prometheus  # Spring Boot (Micrometer)

# ── Verify topology and feature-call rates ────────────────────────────
python3 verify.py
```

---

## 📐 Dashboard Panels (26 total)

| # | Type | Title | What it shows |
|---|------|-------|---------------|
| 1 | Stat | Service 1 | UP/DOWN — `up{job="service1"}` |
| 2 | Stat | Service 2 | UP/DOWN — `up{job="service2"}` |
| 3 | Stat | Total Requests / min | Aggregate across all services |
| 4 | Stat | Overall Error Rate | Combined 5xx rate, red >60 % |
| 5 | Time series | 🚨 Error Rate per Service | All services in one `by (service)` query, **60 % threshold line** |
| 6 | Gauge | Current Error Rate | All services — same `by (service)` query |
| 7 | Time series | Request Rate (req/s) | All services — `by (service)` |
| 8 | Time series | P95 Latency (ms) | All services — `by (service, le)` |
| 9 | Text | Dependency diagram | ASCII: service1 → service2 / service3 |
| 10 | Time series | Downstream Calls s1→s2 | Stacked success/error bars |
| 11 | Gauge | Downstream s1→s2 success % | % gauge, red <60 % |
| 12 | Table | 🔔 Firing Alerts | Live `ALERTS{alertstate="firing"}` |
| 13 | **Row** | 🌐 Service Dependency Tree | — |
| 14 | Stat | service1 (API Gateway) | Centre entry point |
| 15 | Text | Connector arrows | ↙ internal  /  external ↘ |
| 16 | Stat | service2 · INTERNAL | UP/DOWN via Prometheus scrape |
| 17 | Stat | service3 · EXTERNAL | UP/DOWN via **Blackbox probe** |
| 18 | Gauge | s1→s2 downstream success % | Per-direction health |
| 19 | Gauge | s1→s3 downstream success % | Per-direction health |
| 20 | **Row** | 🔬 Feature-Level Dependency Tree | — |
| 21 | **Node Graph** | Feature Dependency Graph | Interactive: service1 → features → services → service5, colour-coded |
| 22 | Table | 📋 Feature Health Breakdown | Success % per `(feature × downstream target)` |
| 23 | **Row** | 📡 Python & Spring Boot | — |
| 24 | Stat | service4 · 🐍 Python (FastAPI) | UP/DOWN — `up{job="service4"}` |
| 25 | Stat | service5 · ☕ Spring Boot | UP/DOWN — `up{job="service5"}` via `/actuator/prometheus` |
| 26 | Gauge | service4→service5 success % | Python → Spring Boot downstream health |

---

## 🔔 Prometheus Alert Rules

| Alert | Fires when | Severity |
|-------|-----------|----------|
| `ServiceDown` | `up == 0` for 20 s | critical |
| `HighErrorRate` | error rate > 60 % for 30 s | critical |
| `ElevatedErrorRate` | error rate > 35 % for 30 s | warning |
| `DownstreamDegraded` | downstream error > 50 % for 30 s | warning |
| `ExternalServiceDown` | `probe_success == 0` for 20 s | critical |

View live at **http://localhost:9090/alerts**.

---

## 📁 Project Structure

```
test-monitoring/
├── docker-compose.yml
│
├── service1/                     # Node.js · API Gateway
│   ├── Dockerfile
│   ├── package.json
│   └── index.js                  # Features: /api/orders, /api/users, /api/reports
│                                 # Metrics: http_requests_total, downstream_calls_total,
│                                 #          feature_calls_total,
│                                 #          service_graph_node (topology + sliding-window health),
│                                 #          service_graph_edge (static topology)
│
├── service2/                     # Node.js · Internal service
│   ├── Dockerfile
│   ├── package.json
│   └── index.js                  # Endpoints: /api/inventory, /api/users
│                                 # Emits Prometheus metrics via /metrics (prom-client)
│
├── service3/                     # Node.js · Simulated EXTERNAL service
│   ├── Dockerfile
│   ├── package.json
│   └── index.js                  # Endpoints: /api/payment, /api/notifications
│                                 # ⚠️  NO /metrics — monitored via Blackbox HTTP probe
│
├── service4/                     # Python · FastAPI · Internal service
│   ├── Dockerfile                # python:3.12-slim + curl
│   ├── requirements.txt          # fastapi, uvicorn, httpx, prometheus-client
│   └── main.py                   # /api/analytics  (calls service5)
│                                 # Emits Prometheus metrics via /metrics (prometheus_client)
│                                 # Owns service_graph_node for svc4+svc5 and svc4→svc5 edge
│
├── service5/                     # Java · Spring Boot · Internal service
│   ├── Dockerfile                # Multi-stage: maven:3.9 + eclipse-temurin:21-jre-alpine
│   ├── pom.xml                   # spring-boot-starter-web + actuator + micrometer-prometheus
│   └── src/main/
│       ├── java/com/demo/service5/
│       │   ├── Service5Application.java   # @SpringBootApplication entry point
│       │   ├── ReportsController.java     # /api/reports, /health, /demo/error-rate/{rate}
│       │   └── MetricsConfig.java         # WebMVC interceptor → emits http_requests_total
│       │                                  # with same labels as Node.js/Python services
│       └── resources/application.yml      # port 3005, actuator exposure, Micrometer tags
│
├── traffic-generator/            # Automated traffic + four independent failure cycles
│   ├── Dockerfile
│   ├── package.json
│   └── index.js                  # Staggered offsets: svc2(+0), svc4(+1m), svc3(+3m), svc5(+5m)
│                                 # Calls all 3 service1 features + direct probes
│
├── prometheus/
│   ├── prometheus.yml            # 5 scrape jobs: s1, s2, blackbox-s3, s4, s5 (actuator)
│   ├── alert_rules.yml           # 5 alert rules
│   └── blackbox.yml              # http_2xx module for external service probe
│
├── grafana/
│   ├── provisioning/
│   │   ├── datasources/prometheus.yml
│   │   └── dashboards/dashboard.yml
│   └── dashboards/
│       └── microservices.json    # 26-panel dashboard (auto-provisioned)
│
└── verify.py                     # CLI health-check: nodes, edges, feature call rates
```

---

## 🔑 Key Metrics Reference

| Metric | Type | Emitted by | Labels | Purpose |
|--------|------|-----------|--------|---------|
| `http_requests_total` | Counter | service1–2 (prom-client), service4 (prometheus_client), service5 (MetricsConfig interceptor) | `service`, `route`, `method`, `status_code` | Unified HTTP traffic — powers error rate and throughput panels for all languages |
| `http_request_duration_seconds` | Histogram | service1–2, service4, service5 | same | P95 latency — `histogram_quantile(0.95, by(service,le))` |
| `downstream_calls_total` | Counter | service1 (→ s2/s3/s4), service4 (→ s5) | `source`, `target`, `status` | Service-level downstream tracking across all services |
| `feature_calls_total` | Counter | service1 | `service`, `feature`, `target`, `status` | Feature-level call tracking — powers Feature Health table |
| `service_graph_node` | Gauge | service1 (svc1–4, feat-*), service4 (svc4–5) | `id`, `title`, `subtitle` | Node Graph topology; value = health (0–1), updated every 15 s |
| `service_graph_edge` | Gauge | service1 (most edges), service4 (svc4→svc5) | `id`, `source`, `target` | Node Graph edges (static topology) |
| `up` | Gauge | Prometheus (auto) | `job`, `instance` | Scrape health for s1, s2, s4, s5 |
| `probe_success` | Gauge | Blackbox Exporter | `job`, `instance` | HTTP probe health for service3 (external) |

---

## 📄 License

This project is released under the [MIT License](LICENSE).
