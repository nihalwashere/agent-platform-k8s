/**
 * Prometheus metrics endpoint and custom metrics for autoscaling.
 */

import { Registry, Gauge, Histogram, Counter, collectDefaultMetrics } from 'prom-client';
import type { Request, Response, NextFunction } from 'express';

export const register = new Registry();

collectDefaultMetrics({ register });

// --- Custom metrics for agent workloads ---

/** Active in-flight requests — this is what HPA scales on */
export const activeRequests = new Gauge({
  name: 'agentic_search_active_requests',
  help: 'Number of currently active search requests',
  registers: [register],
});

/** Request duration histogram */
export const requestDuration = new Histogram({
  name: 'agentic_search_request_duration_seconds',
  help: 'Search request duration in seconds',
  buckets: [1, 2, 5, 10, 15, 20, 30, 45, 60, 90],
  registers: [register],
});

/** Search iterations per request */
export const searchIterations = new Histogram({
  name: 'agentic_search_iterations_total',
  help: 'Number of search iterations per request',
  buckets: [1, 2, 3, 4, 5],
  registers: [register],
});

/** Claude API call duration */
export const claudeApiDuration = new Histogram({
  name: 'agentic_search_claude_api_duration_seconds',
  help: 'Duration of individual Claude API calls',
  labelNames: ['step'] as const,
  buckets: [0.5, 1, 2, 3, 5, 8, 10, 15],
  registers: [register],
});

/** Claude API call counter */
export const claudeApiCalls = new Counter({
  name: 'agentic_search_claude_api_calls_total',
  help: 'Total Claude API calls',
  labelNames: ['step', 'status'] as const,
  registers: [register],
});

/** SearXNG query duration */
export const searxngDuration = new Histogram({
  name: 'agentic_search_searxng_duration_seconds',
  help: 'Duration of SearXNG search queries',
  buckets: [0.2, 0.5, 1, 2, 3, 5, 8],
  registers: [register],
});

/** Tokens consumed per request */
export const tokensConsumed = new Counter({
  name: 'agentic_search_tokens_consumed_total',
  help: 'Total tokens consumed (input + output)',
  labelNames: ['type'] as const,
  registers: [register],
});

/** Request errors */
export const requestErrors = new Counter({
  name: 'agentic_search_errors_total',
  help: 'Total request errors',
  labelNames: ['type'] as const,
  registers: [register],
});

/**
 * Express middleware that tracks active requests and request duration.
 * Apply this to all routes.
 */
export function metricsMiddleware(req: Request, res: Response, next: NextFunction): void {
  // Only track search endpoints
  if (!req.path.includes('/search')) {
    next();
    return;
  }

  activeRequests.inc();
  const end = requestDuration.startTimer();

  res.on('finish', () => {
    activeRequests.dec();
    end();
  });

  // Safety net: if the connection closes before finish
  res.on('close', () => {
    if (!res.writableFinished) {
      activeRequests.dec();
      end();
    }
  });

  next();
}

/**
 * Handler for /metrics endpoint (Prometheus scrape target).
 */
export async function metricsHandler(_req: Request, res: Response): Promise<void> {
  try {
    res.set('Content-Type', register.contentType);
    res.end(await register.metrics());
  } catch (error) {
    res.status(500).end();
  }
}

/**
 * Health check handler.
 */
export function healthHandler(_req: Request, res: Response): void {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
}

/**
 * Readiness check handler.
 */
export function readyHandler(_req: Request, res: Response): void {
  res.json({ ready: true });
}
