/**
 * Planner Agent - Analyzes queries and generates sub-queries.
 */

import { z } from 'zod';
import { ClaudeClient } from '../llm/claude.js';
import {
  PLANNER_SYSTEM_PROMPT,
  generatePlannerMessage,
  type QueryContext,
} from '../llm/prompts.js';
import { logger } from '../utils/logger.js';
import type { PlannerOutput } from './types.js';

/** Zod schema for validating Planner output */
const PlannerOutputSchema = z.object({
  complexity: z.enum(['simple', 'medium', 'complex']),
  queryType: z.enum(['factual', 'conceptual', 'comparative', 'procedural']),
  subQueries: z
    .array(
      z.object({
        query: z.string().min(1),
        intent: z.string().min(1),
      })
    )
    .min(1)
    .max(5),
});

/**
 * Planner agent that analyzes user queries and decomposes them
 * into searchable sub-queries.
 */
export class PlannerAgent {
  private readonly claude: ClaudeClient;

  constructor(claude: ClaudeClient) {
    this.claude = claude;
  }

  /**
   * Analyze a query and generate sub-queries.
   */
  async analyze(query: string, previousQueries?: QueryContext[]): Promise<PlannerOutput> {
    logger.info('Planning query', { query });

    try {
      const userMessage = generatePlannerMessage(query, previousQueries);
      const output = await this.claude.completeJSON(
        PLANNER_SYSTEM_PROMPT,
        userMessage,
        PlannerOutputSchema,
        'plan'
      );

      // Validate sub-query count based on complexity
      const validatedOutput = this.validateSubQueryCount(output);

      logger.info('Planning complete', {
        complexity: validatedOutput.complexity,
        queryType: validatedOutput.queryType,
        subQueryCount: validatedOutput.subQueries.length,
      });

      return validatedOutput;
    } catch (error) {
      logger.error('Planning failed', { query, error });

      // Return a fallback plan with the original query
      return this.createFallbackPlan(query);
    }
  }

  /**
   * Validate and adjust sub-query count based on complexity.
   */
  private validateSubQueryCount(output: PlannerOutput): PlannerOutput {
    const { complexity, subQueries } = output;

    // Define expected ranges
    const ranges: Record<string, { min: number; max: number }> = {
      simple: { min: 1, max: 2 },
      medium: { min: 2, max: 3 },
      complex: { min: 3, max: 5 },
    };

    const range = ranges[complexity] ?? { min: 1, max: 3 };

    // Trim if too many
    if (subQueries.length > range.max) {
      return {
        ...output,
        subQueries: subQueries.slice(0, range.max),
      };
    }

    return output;
  }

  /**
   * Create a fallback plan when analysis fails.
   */
  private createFallbackPlan(query: string): PlannerOutput {
    logger.warn('Using fallback plan', { query });

    return {
      complexity: 'simple',
      queryType: 'factual',
      subQueries: [
        {
          query: query,
          intent: 'Direct search for the original query',
        },
      ],
    };
  }
}
