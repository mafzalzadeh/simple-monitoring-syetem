package com.demo.service5;

import io.micrometer.core.instrument.MeterRegistry;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

import java.time.Duration;

/**
 * Emits http_requests_total and http_request_duration_seconds with the exact
 * same label schema used by the Node.js (prom-client) and Python
 * (prometheus_client) services:
 *
 *   http_requests_total{method, route, status_code, service}
 *   http_request_duration_seconds{method, route, status_code, service}
 *
 * This means every Grafana panel that queries http_requests_total
 * automatically covers service5 alongside the other services — no dashboard
 * changes required.
 *
 * Note on Micrometer naming:
 *   counter("http_requests", …)  → Prometheus exports as  http_requests_total
 *   timer("http_request_duration", …) → Prometheus exports as
 *       http_request_duration_seconds_{bucket,count,sum}
 */
@Configuration
public class MetricsConfig implements WebMvcConfigurer {

    private final MeterRegistry registry;

    public MetricsConfig(MeterRegistry registry) {
        this.registry = registry;
    }

    @Override
    public void addInterceptors(InterceptorRegistry reg) {
        reg.addInterceptor(new HttpMetricsInterceptor(registry))
           .addPathPatterns("/**")
           .excludePathPatterns("/actuator/**", "/error");
    }

    // ── Inner interceptor ──────────────────────────────────────────────────
    static class HttpMetricsInterceptor implements HandlerInterceptor {

        private static final String START_ATTR = "reqStartNs";
        private static final String SERVICE    = "service5";

        private final MeterRegistry registry;

        HttpMetricsInterceptor(MeterRegistry registry) {
            this.registry = registry;
        }

        @Override
        public boolean preHandle(HttpServletRequest req,
                                 HttpServletResponse res, Object handler) {
            req.setAttribute(START_ATTR, System.nanoTime());
            return true;
        }

        @Override
        public void afterCompletion(HttpServletRequest req,
                                    HttpServletResponse res,
                                    Object handler, Exception ex) {
            Long startNs = (Long) req.getAttribute(START_ATTR);
            if (startNs == null) return;

            double durationSecs = (System.nanoTime() - startNs) / 1_000_000_000.0;

            // Best-matching pattern (e.g. "/api/reports") avoids high-cardinality URIs
            Object patternAttr = req.getAttribute(
                "org.springframework.web.servlet.HandlerMapping.bestMatchingPattern");
            String route  = patternAttr != null ? patternAttr.toString() : req.getRequestURI();
            String status = String.valueOf(res.getStatus());
            String method = req.getMethod();

            registry.counter("http_requests",
                "method", method, "route", route,
                "status_code", status, "service", SERVICE
            ).increment();

            registry.timer("http_request_duration",
                "method", method, "route", route,
                "status_code", status, "service", SERVICE
            ).record(Duration.ofNanos((long) (durationSecs * 1_000_000_000)));
        }
    }
}

