package com.demo.service5;

import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.Instant;
import java.util.*;

/**
 * service5 — Spring Boot report-generation endpoint.
 *
 * Called by service4 (Python/FastAPI).
 * Prometheus metrics are exposed automatically at /actuator/prometheus
 * via Micrometer + micrometer-registry-prometheus.
 *
 * Additionally, a WebMVC interceptor (MetricsConfig) emits
 * http_requests_total / http_request_duration_seconds with the same label
 * schema used by the Node.js and Python services, so all existing Grafana
 * panels (error rate, latency, etc.) cover service5 without changes.
 */
@RestController
public class ReportsController {

    private volatile double errorRate = 0.15;

    @GetMapping("/health")
    public Map<String, Object> health() {
        String status = errorRateToStatus(errorRate);
        return Map.of(
            "status",    status,
            "service",   "service5",
            "version",   "1.0.0",
            "errorRate", errorRate,
            "endpoints", Map.of(
                "/api/reports", Map.of("status", status)
            )
        );
    }

    private String errorRateToStatus(double rate) {
        if (rate <= 0.2) return "UP";
        if (rate <= 0.4) return "DEGRADED";
        return "DOWN";
    }

    @GetMapping("/api/reports")
    public ResponseEntity<Object> getReports() throws InterruptedException {
        if (Math.random() < errorRate) {
            return ResponseEntity.status(500).body(Map.of(
                "error",   "Report generation failed",
                "service", "service5"
            ));
        }
        // Simulate variable processing latency (100–400 ms)
        Thread.sleep((long) (100 + Math.random() * 300));

        return ResponseEntity.ok(Map.of(
            "service",     "service5",
            "reportId",    UUID.randomUUID().toString(),
            "generatedAt", Instant.now().toString(),
            "totalRows",   (long) (Math.random() * 10_000),
            "format",      "JSON"
        ));
    }

    /** Demo control — traffic-generator and manual curl use this. */
    @PostMapping("/demo/error-rate/{rate}")
    public Map<String, Object> setErrorRate(@PathVariable double rate) {
        this.errorRate = rate;
        System.out.printf("[service5] ⚙️  Error rate → %.0f%%%n", rate * 100);
        return Map.of("ok", true, "errorRate", errorRate);
    }
}

