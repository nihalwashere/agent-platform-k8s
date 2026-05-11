/**
 * Configuration loader for the agentic search platform.
 */

import { config as dotenvConfig } from 'dotenv';
import { z } from 'zod';

dotenvConfig();

const ConfigSchema = z.object({
  anthropicApiKey: z.string().min(1, 'ANTHROPIC_API_KEY is required'),
  searxngUrl: z.string().url().default('http://localhost:8080'),
  redisUrl: z.string().default('redis://localhost:6379'),
  logLevel: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  maxIterations: z.coerce.number().int().min(1).max(10).default(3),
  requestTimeoutMs: z.coerce.number().int().min(1000).default(30000),
  claudeModel: z.string().default('claude-sonnet-4-20250514'),
  enableEpisodicMemory: z.coerce.boolean().default(true),
  sessionTtlSeconds: z.coerce.number().int().default(86400),
  nodeEnv: z.enum(['development', 'production', 'test']).default('development'),
});

export type Config = z.infer<typeof ConfigSchema>;

/**
 * Load and validate configuration from environment variables.
 */
export function loadConfig(): Config {
  const rawConfig = {
    anthropicApiKey: process.env['ANTHROPIC_API_KEY'],
    searxngUrl: process.env['SEARXNG_URL'],
    redisUrl: process.env['REDIS_URL'],
    logLevel: process.env['LOG_LEVEL'],
    maxIterations: process.env['MAX_ITERATIONS'],
    requestTimeoutMs: process.env['REQUEST_TIMEOUT_MS'],
    claudeModel: process.env['CLAUDE_MODEL'],
    enableEpisodicMemory: process.env['ENABLE_EPISODIC_MEMORY'],
    sessionTtlSeconds: process.env['SESSION_TTL_SECONDS'],
    nodeEnv: process.env['NODE_ENV'],
  };

  return ConfigSchema.parse(rawConfig);
}
