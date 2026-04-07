"""
service4 — Python / FastAPI

Demonstrates Prometheus instrumentation in Python using prometheus_client.
Calls service5 (Spring Boot) for report data — shows a multi-language
downstream chain: service1 (Node.js) → service4 (Python) → service5 (Java).

Key points:
  ✓  Exposes /metrics  (prometheus_client)
  ✓  Same metric names / label schema as the Node.js services so all
     error-rate and latency panels work without changes.
  ✓  Owns its own section of the Node Graph topology (svc4 + svc5 nodes,
     svc4→svc5 edge).  Health is updated every 15 s via a sliding window.
"""

import os
import random
import threading
import time
from typing import Any

import httpx
from fastapi import FastAPI, HTTPException, Request, Response
from prometheus_client import (
    CONTENT_TYPE_LATEST,
    Counter,
    Gauge,
    Histogram,
    generate_latest,
)

# ── Constants ──────────────────────────────────────────────────────────────
SERVICE_NAME = "service4"
SERVICE5_URL = os.getenv("SERVICE5_URL", "http://service5:3005")

# ── Prometheus metrics ─────────────────────────────────────────────────────
http_requests_total = Counter(
    "http_requests_total",
    "Total HTTP requests received",
    ["method", "route", "status_code", "service"],
)

http_request_duration = Histogram(
    "http_request_duration_seconds",
    "HTTP request latency in seconds",
    ["method", "route", "status_code", "service"],
    buckets=[0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2],
)

downstream_calls_total = Counter(
    "downstream_calls_total",
    "Calls made to downstream services",
    ["source", "target", "status"],
)

# ── Node Graph topology metrics ────────────────────────────────────────────
# service4 owns the svc4 + svc5 nodes and the svc4→svc5 edge.
# Grafana uses format=table+instant so Prometheus label names become column
# names:  "id" → nodes frame,  "source"+"target" → edges frame.
graph_node = Gauge(
    "service_graph_node",
    "Dependency graph node — labels: id/title/subtitle; value = health (0–1)",
    ["id", "title", "subtitle"],
)
graph_edge = Gauge(
    "service_graph_edge",
    "Dependency graph edge — labels: id/source/target; value = 1 (static topology)",
    ["id", "source", "target"],
)

# Static registrations
graph_node.labels(id="svc4", title="service4", subtitle="🐍 Python (FastAPI)").set(1)
graph_node.labels(id="svc5", title="service5", subtitle="☕ Spring Boot").set(1)
graph_edge.labels(id="e-svc4-svc5", source="svc4", target="svc5").set(1)

# Pre-warm downstream counters so they show 0 before any traffic
downstream_calls_total.labels(source=SERVICE_NAME, target="service5", status="success")
downstream_calls_total.labels(source=SERVICE_NAME, target="service5", status="error")

# ── Feature health sliding window (15 s) ──────────────────────────────────
_lock = threading.Lock()
# "analytics" tracks service4's own call outcomes → drives svc4 node health.
# "service5"  tracks service4 → service5 call outcomes → drives svc5 node health.
_win: dict[str, dict[str, int]] = {
    "analytics": {"ok": 0, "total": 0},
    "service5":  {"ok": 0, "total": 0},
}

# Last computed health — persisted between windows for /health endpoint
_last_health: dict[str, dict] = {
    "analytics": {"ratio": 1.0, "status": "UP"},
    "service5":  {"ratio": 1.0, "status": "UP"},
}


def _health_to_status(ratio: float) -> str:
    if ratio >= 0.8: return "UP"
    if ratio >= 0.6: return "DEGRADED"
    return "DOWN"


def _health_updater() -> None:
    """Background daemon: recomputes svc4 and svc5 node health every 15 s."""
    while True:
        time.sleep(15)
        with _lock:
            # svc4 — service4's own health (based on analytics call outcomes)
            w4 = _win["analytics"]
            h4 = w4["ok"] / w4["total"] if w4["total"] >= 3 else 1.0
            _last_health["analytics"] = {"ratio": h4, "status": _health_to_status(h4)}
            graph_node.labels(
                id="svc4", title="service4", subtitle="🐍 Python (FastAPI)"
            ).set(h4)
            w4["ok"] = 0; w4["total"] = 0

            # svc5 — service5 health as seen from service4's downstream calls
            w5 = _win["service5"]
            h5 = w5["ok"] / w5["total"] if w5["total"] >= 3 else 1.0
            _last_health["service5"] = {"ratio": h5, "status": _health_to_status(h5)}
            graph_node.labels(
                id="svc5", title="service5", subtitle="☕ Spring Boot"
            ).set(h5)
            w5["ok"] = 0; w5["total"] = 0


threading.Thread(target=_health_updater, daemon=True).start()

# ── App ────────────────────────────────────────────────────────────────────
app = FastAPI(title=SERVICE_NAME, version="1.0.0")
_error_rate: float = 0.15


@app.middleware("http")
async def _metrics_middleware(request: Request, call_next: Any) -> Any:
    start = time.perf_counter()
    response = await call_next(request)
    duration = time.perf_counter() - start
    route = request.url.path
    status = str(response.status_code)
    http_requests_total.labels(
        method=request.method, route=route, status_code=status, service=SERVICE_NAME
    ).inc()
    http_request_duration.labels(
        method=request.method, route=route, status_code=status, service=SERVICE_NAME
    ).observe(duration)
    return response


# ── Routes ─────────────────────────────────────────────────────────────────
@app.get("/health")
def health() -> dict:
    with _lock:
        ah  = dict(_last_health["analytics"])
        s5h = dict(_last_health["service5"])
    return {
        "status"   : ah["status"],
        "service"  : SERVICE_NAME,
        "version"  : "1.0.0",
        "errorRate": _error_rate,
        "features" : {
            "/api/analytics": {
                "status"     : ah["status"],
                "successRate": f"{ah['ratio'] * 100:.0f}%",
                "downstreams": {
                    "service5": {
                        "status"     : s5h["status"],
                        "successRate": f"{s5h['ratio'] * 100:.0f}%",
                    }
                },
            }
        },
    }


@app.get("/api/analytics")
async def analytics() -> dict:
    global _error_rate
    if random.random() < _error_rate:
        # service4 internal failure — service5 was never called
        with _lock:
            _win["analytics"]["total"] += 1
        raise HTTPException(
            status_code=500,
            detail={"error": "Analytics processing failed", "service": SERVICE_NAME},
        )
    # Call service5 (Spring Boot) for underlying report data
    try:
        resp = httpx.get(f"{SERVICE5_URL}/api/reports", timeout=5.0)
        resp.raise_for_status()
        downstream_calls_total.labels(
            source=SERVICE_NAME, target="service5", status="success"
        ).inc()
        with _lock:
            _win["analytics"]["ok"] += 1
            _win["analytics"]["total"] += 1
            _win["service5"]["ok"] += 1      # service5 responded OK
            _win["service5"]["total"] += 1
        return {
            "service": SERVICE_NAME,
            "analyticsId": f"ANL-{random.randint(10_000, 99_999)}",
            "metrics": {
                "pageViews": random.randint(1_000, 50_000),
                "sessions": random.randint(100, 5_000),
                "bounceRate": round(random.uniform(0.2, 0.8), 2),
            },
            "reports": resp.json(),
        }
    except Exception as exc:
        downstream_calls_total.labels(
            source=SERVICE_NAME, target="service5", status="error"
        ).inc()
        with _lock:
            _win["analytics"]["total"] += 1
            _win["service5"]["total"] += 1    # service5 call failed
        raise HTTPException(
            status_code=503,
            detail={
                "error": "service5 (Spring Boot) unavailable",
                "service": SERVICE_NAME,
                "detail": str(exc),
            },
        ) from exc


@app.post("/demo/error-rate/{rate}")
def set_error_rate(rate: float) -> dict:
    global _error_rate
    if not 0.0 <= rate <= 1.0:
        raise HTTPException(status_code=400, detail="rate must be in [0, 1]")
    _error_rate = rate
    print(f"[{SERVICE_NAME}] ⚙️  Error rate → {rate * 100:.0f}%", flush=True)
    return {"ok": True, "errorRate": _error_rate}


@app.get("/metrics")
def metrics() -> Response:
    return Response(generate_latest(), media_type=CONTENT_TYPE_LATEST)

