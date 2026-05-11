/**
 * Agent Orchestrator - Main agent loop coordinating all components.
 */

import { trace, SpanStatusCode } from '@opentelemetry/api';
import { ClaudeClient } from '../llm/claude.js';
import { SearXNGClient } from '../search/searxng.js';
import { ResultProcessor } from '../search/processor.js';
import { WorkingMemoryStore } from '../memory/working.js';
import { EpisodicMemoryStore } from '../memory/episodic.js';
import { logger } from '../utils/logger.js';
import { PlannerAgent } from './planner.js';
import { ReasonerAgent } from './reasoner.js';
import type { SearchResult } from '../search/types.js';
import type { EpisodicMemory } from '../memory/types.js';
import type { QueryContext } from '../llm/prompts.js';
import type { AgentResponse, OrchestratorConfig } from './types.js';

const tracer = trace.getTracer('agentic-search', '1.0.0');

/**
 * Main orchestrator that coordinates the agentic search loop.
 *
 * Flow:
 * 1. Initialize working memory
 * 2. Plan (decompose query into sub-queries)
 * 3. Loop (max iterations):
 *    a. Search pending sub-queries
 *    b. Process and store results
 *    c. Evaluate sufficiency
 *    d. If sufficient, break
 *    e. If not, add follow-up queries
 * 4. Synthesize final response
 * 5. Save to episodic memory (optional)
 * 6. Return response
 */
export class AgentOrchestrator {
  private readonly planner: PlannerAgent;
  private readonly reasoner: ReasonerAgent;
  private readonly searxng: SearXNGClient;
  private readonly processor: ResultProcessor;
  private readonly workingMemory: WorkingMemoryStore;
  private readonly episodicMemory: EpisodicMemoryStore | null;
  private readonly claude: ClaudeClient;
  private readonly config: OrchestratorConfig;

  constructor(config: OrchestratorConfig) {
    this.config = config;

    // Initialize Claude client
    this.claude = new ClaudeClient({
      apiKey: config.anthropicApiKey,
      model: config.claudeModel,
      timeoutMs: config.timeoutMs,
    });

    // Initialize agents
    this.planner = new PlannerAgent(this.claude);
    this.reasoner = new ReasonerAgent(this.claude);

    // Initialize search
    this.searxng = new SearXNGClient(config.searxngUrl, {
      timeoutMs: config.timeoutMs,
    });
    this.processor = new ResultProcessor();

    // Initialize memory
    this.workingMemory = new WorkingMemoryStore();
    this.episodicMemory = config.enableEpisodicMemory
      ? new EpisodicMemoryStore(config.redisUrl)
      : null;
  }

  /**
   * Execute an agentic search for the given query.
   */
  async search(query: string, sessionId?: string): Promise<AgentResponse> {
    return tracer.startActiveSpan('agent.search', async (span) => {
      span.setAttribute('query', query);
      span.setAttribute('session.id', sessionId ?? 'none');

      const startTime = Date.now();
      logger.info('Starting agentic search', { query });

      // Initialize working memory
      let memory = this.workingMemory.create(query, this.config.maxIterations);

      // Initialize episodic memory session if enabled
      let queryId: string | undefined;
      if (this.episodicMemory && sessionId) {
        try {
          await this.episodicMemory.connect();
          queryId = await this.episodicMemory.saveQuery(sessionId, query);
        } catch (error) {
          logger.warn('Failed to initialize episodic memory', { error });
        }
      }

      try {
        // Build conversation context from episodic memory
        let previousQueries: QueryContext[] | undefined;
        if (this.episodicMemory && sessionId) {
          try {
            const recentEpisodes = await this.episodicMemory.getRecentQueries(sessionId);
            const completed = recentEpisodes.filter((ep) => ep.finalResponse);
            if (completed.length > 0) {
              previousQueries = completed.map((ep) => ({
                query: ep.query,
                answer: ep.finalResponse!.answer,
              }));
              logger.info('Loaded session context', { previousQueryCount: previousQueries.length });
            }
          } catch (error) {
            logger.warn('Failed to load session context', { error });
          }
        }

        // Step 1: Plan - decompose query into sub-queries
        memory = this.workingMemory.setStatus(memory, 'planning');
        const plan = await tracer.startActiveSpan('agent.plan', async (planSpan) => {
          const result = await this.planner.analyze(query, previousQueries);
          planSpan.setAttribute('plan.complexity', result.complexity);
          planSpan.setAttribute('plan.sub_query_count', result.subQueries.length);
          planSpan.end();
          return result;
        });

        // Add sub-queries to working memory
        memory = this.workingMemory.addSubQueries(memory, plan.subQueries);

        logger.info('Plan created', {
          complexity: plan.complexity,
          subQueryCount: plan.subQueries.length,
        });

        // Step 2: Search loop
        let iteration = 0;
        while (iteration < this.config.maxIterations) {
          await tracer.startActiveSpan(`agent.iteration.${iteration}`, async (iterSpan) => {
            memory = this.workingMemory.setStatus(memory, 'searching');

            // Get pending queries
            const pendingQueries = this.workingMemory.getPendingQueries(memory);

            if (pendingQueries.length === 0) {
              logger.debug('No pending queries, moving to synthesis');
              iterSpan.setAttribute('iteration.skipped', true);
              iterSpan.end();
              return;
            }

            // Execute searches
            const searchResults = await this.executeSearches(
              pendingQueries.map((sq) => ({ id: sq.id, query: sq.query }))
            );

            // Update memory with results
            for (const [qId, results] of searchResults) {
              memory = this.workingMemory.addResults(memory, qId, results);
            }

            // Get all results for evaluation
            const allResults = this.workingMemory.getAllResults(memory);
            const processedResults = this.processor.process(allResults, query);

            iterSpan.setAttribute('iteration.result_count', processedResults.length);

            logger.info('Search iteration complete', {
              iteration: iteration + 1,
              totalResults: processedResults.length,
            });

            // Step 3: Evaluate results
            memory = this.workingMemory.setStatus(memory, 'reasoning');
            const evaluation = await this.reasoner.evaluate(
              query,
              processedResults,
              iteration,
              this.config.maxIterations
            );

            iterSpan.setAttribute('iteration.sufficient', evaluation.sufficient);

            // Save iteration to episodic memory
            if (this.episodicMemory && sessionId && queryId) {
              try {
                await this.episodicMemory.addIteration(sessionId, queryId, {
                  iteration,
                  subQueries: pendingQueries.map((sq) => sq.query),
                  searchResults: processedResults.slice(0, 10),
                  reasoning: evaluation.reasoning,
                  decision: evaluation.sufficient ? 'sufficient' : 'continue',
                  followUpQueries: evaluation.followUpQueries.map((fq) => fq.query),
                });
              } catch (error) {
                logger.warn('Failed to save iteration', { error });
              }
            }

            // Check if sufficient
            if (evaluation.sufficient) {
              logger.info('Results deemed sufficient', { iteration: iteration + 1 });
              iterSpan.end();
              return;
            }

            // Add follow-up queries if not at max iterations
            if (iteration < this.config.maxIterations - 1 && evaluation.followUpQueries.length > 0) {
              memory = this.workingMemory.addSubQueries(memory, evaluation.followUpQueries);
              logger.debug('Added follow-up queries', {
                count: evaluation.followUpQueries.length,
              });
            }

            memory = this.workingMemory.incrementIteration(memory);
            iterSpan.end();
          });

          // Check if we should break (pending queries exhausted or sufficient)
          const pendingQueries = this.workingMemory.getPendingQueries(memory);
          if (pendingQueries.length === 0) break;

          iteration++;
        }

        // Step 4: Synthesize final response
        memory = this.workingMemory.setStatus(memory, 'synthesizing');
        const allResults = this.workingMemory.getAllResults(memory);
        const processedResults = this.processor.process(allResults, query);

        const response = await tracer.startActiveSpan('agent.synthesize', async (synthSpan) => {
          const result = await this.reasoner.synthesize(query, processedResults, previousQueries);
          synthSpan.setAttribute('synthesis.confidence', result.confidence);
          synthSpan.setAttribute('synthesis.citation_count', result.citations.length);
          synthSpan.end();
          return result;
        });

        // Update metadata
        const usage = this.claude.getUsage();
        response.metadata = {
          ...response.metadata,
          searchIterations: iteration + 1,
          processingTimeMs: Date.now() - startTime,
          tokensUsed: usage.totalInputTokens + usage.totalOutputTokens,
        };

        // Save final response to episodic memory
        if (this.episodicMemory && sessionId && queryId) {
          try {
            await this.episodicMemory.completeQuery(sessionId, queryId, response);
          } catch (error) {
            logger.warn('Failed to save final response', { error });
          }
        }

        memory = this.workingMemory.setStatus(memory, 'complete');

        logger.info('Agentic search complete', {
          iterations: response.metadata.searchIterations,
          sources: response.metadata.sourcesConsulted,
          confidence: response.confidence,
          durationMs: response.metadata.processingTimeMs,
        });

        span.setAttribute('search.iterations', response.metadata.searchIterations);
        span.setAttribute('search.duration_ms', response.metadata.processingTimeMs);
        span.setStatus({ code: SpanStatusCode.OK });
        span.end();
        return response;
      } catch (error) {
        logger.error('Agentic search failed', { query, error });
        span.setStatus({ code: SpanStatusCode.ERROR, message: String(error) });
        span.end();

        // Return error response
        return {
          answer: 'I encountered an error while processing your query. Please try again.',
          citations: [],
          confidence: 0,
          metadata: {
            searchIterations: 0,
            sourcesConsulted: 0,
            totalSearchResults: 0,
            processingTimeMs: Date.now() - startTime,
            tokensUsed: 0,
          },
        };
      }
    });
  }

  /**
   * Execute searches for multiple queries.
   */
  private async executeSearches(
    queries: Array<{ id: string; query: string }>
  ): Promise<Map<string, SearchResult[]>> {
    const results = new Map<string, SearchResult[]>();

    // Execute searches in parallel
    const searchPromises = queries.map(async ({ id, query }) => {
      try {
        const searchResults = await this.searxng.search(query);
        const processed = this.processor.process(searchResults, query);
        results.set(id, processed);
      } catch (error) {
        logger.warn('Search failed for query', { id, query, error });
        results.set(id, []);
      }
    });

    await Promise.all(searchPromises);
    return results;
  }

  /**
   * Start a new session for episodic memory.
   */
  async startSession(): Promise<string | null> {
    if (!this.episodicMemory) {
      return null;
    }

    try {
      await this.episodicMemory.connect();
      return await this.episodicMemory.startSession();
    } catch (error) {
      logger.error('Failed to start session', { error });
      return null;
    }
  }

  /**
   * Get a session by ID.
   */
  async getSession(sessionId: string): Promise<EpisodicMemory | null> {
    if (!this.episodicMemory) {
      return null;
    }

    try {
      await this.episodicMemory.connect();
      return await this.episodicMemory.getSession(sessionId);
    } catch (error) {
      logger.error('Failed to get session', { error });
      return null;
    }
  }

  /**
   * Delete a session.
   */
  async deleteSession(sessionId: string): Promise<void> {
    if (!this.episodicMemory) {
      return;
    }

    try {
      await this.episodicMemory.connect();
      await this.episodicMemory.deleteSession(sessionId);
    } catch (error) {
      logger.error('Failed to delete session', { error });
    }
  }

  /**
   * Disconnect from episodic memory.
   */
  async disconnect(): Promise<void> {
    if (this.episodicMemory) {
      await this.episodicMemory.disconnect();
    }
  }
}
