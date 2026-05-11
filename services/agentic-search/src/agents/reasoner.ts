/**
 * Reasoner Agent - Evaluates results and synthesizes answers.
 */

import { z } from 'zod';
import { ClaudeClient } from '../llm/claude.js';
import {
  REASONER_EVALUATE_PROMPT,
  REASONER_SYNTHESIZE_PROMPT,
  generateEvaluateMessage,
  generateSynthesizeMessage,
  type QueryContext,
} from '../llm/prompts.js';
import { logger } from '../utils/logger.js';
import type { SearchResult } from '../search/types.js';
import type { AgentResponse, EvaluationOutput, Citation } from './types.js';

/** Zod schema for evaluation output */
const EvaluationOutputSchema = z.object({
  sufficient: z.boolean(),
  coverage: z.object({
    wellCovered: z.array(z.string()),
    missing: z.array(z.string()),
  }),
  followUpQueries: z
    .array(
      z.object({
        query: z.string().min(1),
        intent: z.string().min(1),
      })
    )
    .default([]),
  reasoning: z.string(),
});

/** Zod schema for synthesis output */
const SynthesisOutputSchema = z.object({
  answer: z.string().min(1),
  citations: z.array(
    z.object({
      index: z.number().int().positive(),
      text: z.string(),
      url: z.string().url(),
      title: z.string(),
    })
  ),
  confidence: z.number().min(0).max(1),
});

/**
 * Reasoner agent that evaluates search results and synthesizes
 * final answers with citations.
 */
export class ReasonerAgent {
  private readonly claude: ClaudeClient;

  constructor(claude: ClaudeClient) {
    this.claude = claude;
  }

  /**
   * Evaluate whether search results are sufficient to answer the query.
   */
  async evaluate(
    query: string,
    results: SearchResult[],
    iteration: number,
    maxIterations: number
  ): Promise<EvaluationOutput> {
    logger.info('Evaluating results', {
      query,
      resultCount: results.length,
      iteration,
    });

    if (results.length === 0) {
      return this.createInsufficientEvaluation(query, 'No search results available');
    }

    try {
      const userMessage = generateEvaluateMessage(
        query,
        results,
        iteration,
        maxIterations
      );

      const output = await this.claude.completeJSON(
        REASONER_EVALUATE_PROMPT,
        userMessage,
        EvaluationOutputSchema,
        'evaluate'
      );

      // Limit follow-up queries
      const limitedOutput = {
        ...output,
        followUpQueries: (output.followUpQueries ?? []).slice(0, 3),
      };

      logger.info('Evaluation complete', {
        sufficient: limitedOutput.sufficient,
        wellCovered: limitedOutput.coverage.wellCovered.length,
        missing: limitedOutput.coverage.missing.length,
        followUpCount: limitedOutput.followUpQueries.length,
      });

      return limitedOutput;
    } catch (error) {
      logger.error('Evaluation failed', { query, error });

      // On final iteration, consider results sufficient to avoid infinite loops
      if (iteration >= maxIterations - 1) {
        return {
          sufficient: true,
          coverage: { wellCovered: ['partial'], missing: [] },
          followUpQueries: [],
          reasoning: 'Evaluation failed, proceeding with available results',
        };
      }

      return this.createInsufficientEvaluation(query, 'Evaluation failed');
    }
  }

  /**
   * Synthesize a final answer from search results.
   */
  async synthesize(
    query: string,
    results: SearchResult[],
    previousQueries?: QueryContext[]
  ): Promise<AgentResponse> {
    logger.info('Synthesizing answer', { query, resultCount: results.length });

    if (results.length === 0) {
      return this.createNoResultsResponse();
    }

    try {
      // Use top results for synthesis (limit context size)
      const topResults = results.slice(0, 15);
      const userMessage = generateSynthesizeMessage(query, topResults, previousQueries);

      const output = await this.claude.completeJSON(
        REASONER_SYNTHESIZE_PROMPT,
        userMessage,
        SynthesisOutputSchema,
        'synthesize'
      );

      // Validate and fix citations
      const validatedCitations = this.validateCitations(
        output.citations,
        topResults
      );

      const response: AgentResponse = {
        answer: output.answer,
        citations: validatedCitations,
        confidence: output.confidence,
        metadata: {
          searchIterations: 0, // Will be set by orchestrator
          sourcesConsulted: topResults.length,
          totalSearchResults: results.length,
          processingTimeMs: 0, // Will be set by orchestrator
          tokensUsed: 0, // Will be set by orchestrator
        },
      };

      logger.info('Synthesis complete', {
        answerLength: response.answer.length,
        citationCount: response.citations.length,
        confidence: response.confidence,
      });

      return response;
    } catch (error) {
      logger.error('Synthesis failed', { query, error });
      return this.createErrorResponse(query, results);
    }
  }

  /**
   * Validate citations against actual search results.
   */
  private validateCitations(
    citations: Citation[],
    results: SearchResult[]
  ): Citation[] {
    const resultUrls = new Set(results.map((r) => r.url));

    return citations
      .filter((c) => resultUrls.has(c.url))
      .map((c, idx) => ({
        ...c,
        index: idx + 1, // Re-index to ensure continuity
      }));
  }

  /**
   * Create an insufficient evaluation response.
   */
  private createInsufficientEvaluation(
    query: string,
    reason: string
  ): EvaluationOutput {
    return {
      sufficient: false,
      coverage: {
        wellCovered: [],
        missing: ['Unable to assess coverage'],
      },
      followUpQueries: [
        {
          query: query,
          intent: 'Retry original query',
        },
      ],
      reasoning: reason,
    };
  }

  /**
   * Create a response when no results are available.
   */
  private createNoResultsResponse(): AgentResponse {
    return {
      answer:
        'I was unable to find relevant information to answer your query. Please try rephrasing your question or providing more specific terms.',
      citations: [],
      confidence: 0,
      metadata: {
        searchIterations: 0,
        sourcesConsulted: 0,
        totalSearchResults: 0,
        processingTimeMs: 0,
        tokensUsed: 0,
      },
    };
  }

  /**
   * Create an error response with best-effort answer.
   */
  private createErrorResponse(
    query: string,
    results: SearchResult[]
  ): AgentResponse {
    // Create a basic answer from available results
    const topResults = results.slice(0, 3);
    const snippets = topResults
      .map((r, i) => `[${i + 1}] ${r.snippet}`)
      .join('\n\n');

    const citations: Citation[] = topResults.map((r, i) => ({
      index: i + 1,
      text: r.snippet.slice(0, 100),
      url: r.url,
      title: r.title,
    }));

    return {
      answer: `Based on available sources:\n\n${snippets}\n\nNote: Full synthesis was not possible. Please review the sources directly for more details.`,
      citations,
      confidence: 0.3,
      metadata: {
        searchIterations: 0,
        sourcesConsulted: topResults.length,
        totalSearchResults: results.length,
        processingTimeMs: 0,
        tokensUsed: 0,
      },
    };
  }
}
