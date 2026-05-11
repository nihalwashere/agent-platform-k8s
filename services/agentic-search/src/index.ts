/**
 * Agentic Search Platform
 *
 * Main entry point for the agentic search system.
 */

// Agents
export { AgentOrchestrator, PlannerAgent, ReasonerAgent } from './agents/index.js';
export type {
  AgentResponse,
  Citation,
  PlannerOutput,
  EvaluationOutput,
  OrchestratorConfig,
} from './agents/types.js';

// Memory
export { WorkingMemoryStore, EpisodicMemoryStore } from './memory/index.js';
export type { WorkingMemory, EpisodicMemory, SubQuery } from './memory/types.js';

// Search
export { SearXNGClient, ResultProcessor } from './search/index.js';
export type { SearchResult, SearchOptions } from './search/types.js';

// LLM
export { ClaudeClient } from './llm/index.js';

// Utils
export { loadConfig, createLogger, logger } from './utils/index.js';
