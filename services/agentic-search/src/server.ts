/**
 * Express server for the agentic search platform.
 * Instrumented with OpenTelemetry and Prometheus metrics.
 */

// IMPORTANT: telemetry must be imported first
import './telemetry.js';

import express from 'express';
import { config } from 'dotenv';
import { AgentOrchestrator } from './agents/orchestrator.js';
import { createLogger } from './utils/logger.js';
import {
  metricsMiddleware,
  metricsHandler,
  healthHandler,
  readyHandler,
  searchIterations,
  tokensConsumed,
  requestErrors,
} from './metrics.js';

config();

const logger = createLogger(process.env['LOG_LEVEL'] ?? 'info');

const app = express();
app.use(express.json());

// --- Observability endpoints (no auth, no middleware) ---
app.get('/healthz', healthHandler);
app.get('/readyz', readyHandler);
app.get('/metrics', metricsHandler);

// --- Metrics middleware for search endpoints ---
app.use(metricsMiddleware);

// Validate required env vars
const apiKey = process.env['ANTHROPIC_API_KEY'];
if (!apiKey || apiKey.includes('xxxxx')) {
  console.error('ANTHROPIC_API_KEY not set. Please update your .env file.');
  process.exit(1);
}

const orchestrator = new AgentOrchestrator({
  anthropicApiKey: apiKey,
  searxngUrl: process.env['SEARXNG_URL'] ?? 'http://localhost:8080',
  redisUrl: process.env['REDIS_URL'] ?? 'redis://localhost:6379',
  maxIterations: parseInt(process.env['MAX_ITERATIONS'] ?? '3', 10),
  timeoutMs: parseInt(process.env['REQUEST_TIMEOUT_MS'] ?? '30000', 10),
  enableEpisodicMemory: process.env['ENABLE_EPISODIC_MEMORY'] !== 'false',
  claudeModel: process.env['CLAUDE_MODEL'] ?? 'claude-sonnet-4-20250514',
  logLevel: process.env['LOG_LEVEL'] ?? 'info',
});

// Create a new session
app.post('/sessions', async (_req, res) => {
  try {
    const sessionId = await orchestrator.startSession();
    if (!sessionId) {
      res.status(500).json({ error: 'Failed to create session' });
      return;
    }
    res.json({ sessionId });
  } catch (error) {
    logger.error('Failed to create session', { error });
    requestErrors.inc({ type: 'session_create' });
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Search within a session
app.post('/sessions/:id/search', async (req, res) => {
  const { id: sessionId } = req.params;
  const { query } = req.body as { query?: string };

  if (!query || typeof query !== 'string') {
    res.status(400).json({ error: 'Missing or invalid "query" in request body' });
    return;
  }

  try {
    const response = await orchestrator.search(query, sessionId);

    // Record metrics from the response
    searchIterations.observe(response.metadata.searchIterations);
    tokensConsumed.inc({ type: 'total' }, response.metadata.tokensUsed);

    res.json(response);
  } catch (error) {
    logger.error('Search failed', { sessionId, error });
    requestErrors.inc({ type: 'search' });
    res.status(500).json({ error: 'Search failed' });
  }
});

// Get session history
app.get('/sessions/:id', async (req, res) => {
  const { id: sessionId } = req.params;

  try {
    const session = await orchestrator.getSession(sessionId);
    if (!session) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }
    res.json(session);
  } catch (error) {
    logger.error('Failed to get session', { sessionId, error });
    res.status(500).json({ error: 'Internal server error' });
  }
});

// Delete a session
app.delete('/sessions/:id', async (req, res) => {
  const { id: sessionId } = req.params;

  try {
    await orchestrator.deleteSession(sessionId);
    res.json({ deleted: true });
  } catch (error) {
    logger.error('Failed to delete session', { sessionId, error });
    res.status(500).json({ error: 'Internal server error' });
  }
});

const port = parseInt(process.env['PORT'] ?? '3000', 10);

// Graceful shutdown support
const server = app.listen(port, () => {
  console.log(`Agentic search server running on http://localhost:${port}`);
  console.log('Endpoints:');
  console.log('  GET    /healthz              - Health check');
  console.log('  GET    /readyz               - Readiness check');
  console.log('  GET    /metrics              - Prometheus metrics');
  console.log('  POST   /sessions             - Create a session');
  console.log('  POST   /sessions/:id/search  - Search within a session');
  console.log('  GET    /sessions/:id         - Get session history');
  console.log('  DELETE /sessions/:id         - Delete a session');
});

// Graceful shutdown: wait for in-flight requests to drain
process.on('SIGTERM', () => {
  console.log('SIGTERM received, starting graceful shutdown...');
  server.close(() => {
    console.log('Server closed, exiting.');
    orchestrator.disconnect().then(() => process.exit(0));
  });

  // Force shutdown after 60 seconds (agent requests can take up to 45s)
  setTimeout(() => {
    console.error('Forced shutdown after timeout');
    process.exit(1);
  }, 60000);
});
