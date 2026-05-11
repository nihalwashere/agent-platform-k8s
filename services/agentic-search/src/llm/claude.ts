/**
 * Claude API wrapper for the agentic search platform.
 */

import { trace, SpanStatusCode } from '@opentelemetry/api';
import Anthropic from '@anthropic-ai/sdk';
import { z, type ZodSchema } from 'zod';
import { logger } from '../utils/logger.js';
import { claudeApiDuration, claudeApiCalls } from '../metrics.js';
import type { LLMConfig, LLMResponse, TokenUsage } from './types.js';

const tracer = trace.getTracer('agentic-search', '1.0.0');

const DEFAULT_CONFIG: Partial<LLMConfig> = {
  model: 'claude-sonnet-4-20250514',
  maxTokens: 4096,
  temperature: 0.7,
  timeoutMs: 30000,
};

/**
 * Wrapper around the Anthropic Claude API.
 */
export class ClaudeClient {
  private readonly client: Anthropic;
  private readonly config: Required<LLMConfig>;
  private usage: TokenUsage = {
    totalInputTokens: 0,
    totalOutputTokens: 0,
    requestCount: 0,
  };

  constructor(config: LLMConfig) {
    this.config = { ...DEFAULT_CONFIG, ...config } as Required<LLMConfig>;
    this.client = new Anthropic({
      apiKey: this.config.apiKey,
      timeout: this.config.timeoutMs,
    });
  }

  /**
   * Send a completion request to Claude.
   */
  async complete(systemPrompt: string, userMessage: string, step?: string): Promise<string> {
    return tracer.startActiveSpan('claude.api_call', async (span) => {
      span.setAttribute('claude.model', this.config.model);
      if (step) span.setAttribute('claude.step', step);

      const timer = claudeApiDuration.startTimer({ step: step ?? 'unknown' });

      logger.debug('Sending completion request', {
        systemLength: systemPrompt.length,
        userLength: userMessage.length,
      });

      try {
        const response = await this.executeWithRetry(async () => {
          return this.client.messages.create({
            model: this.config.model,
            max_tokens: this.config.maxTokens,
            temperature: this.config.temperature,
            system: systemPrompt,
            messages: [{ role: 'user', content: userMessage }],
          });
        });

        this.trackUsage(response.usage.input_tokens, response.usage.output_tokens);

        const content = response.content[0];
        if (content?.type !== 'text') {
          throw new Error('Unexpected response type from Claude');
        }

        span.setAttribute('claude.input_tokens', response.usage.input_tokens);
        span.setAttribute('claude.output_tokens', response.usage.output_tokens);
        span.setStatus({ code: SpanStatusCode.OK });

        logger.debug('Completion received', {
          inputTokens: response.usage.input_tokens,
          outputTokens: response.usage.output_tokens,
        });

        claudeApiCalls.inc({ step: step ?? 'unknown', status: 'success' });
        timer();
        span.end();
        return content.text;
      } catch (error) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: String(error) });
        claudeApiCalls.inc({ step: step ?? 'unknown', status: 'error' });
        timer();
        span.end();
        throw error;
      }
    });
  }

  /**
   * Send a completion request and parse the response as JSON.
   */
  async completeJSON<T>(
    systemPrompt: string,
    userMessage: string,
    schema: ZodSchema<T>,
    step?: string
  ): Promise<T> {
    const response = await this.complete(systemPrompt, userMessage, step);
    const json = this.extractJSON(response);

    try {
      return schema.parse(json);
    } catch (error) {
      logger.error('JSON validation failed', { error, response: response.slice(0, 500) });
      throw new Error(`Invalid JSON response from Claude: ${error}`);
    }
  }

  /**
   * Get current token usage statistics.
   */
  getUsage(): TokenUsage {
    return { ...this.usage };
  }

  /**
   * Reset token usage statistics.
   */
  resetUsage(): void {
    this.usage = {
      totalInputTokens: 0,
      totalOutputTokens: 0,
      requestCount: 0,
    };
  }

  /**
   * Extract JSON from Claude's response.
   * Handles responses that may be wrapped in markdown code blocks.
   */
  private extractJSON(text: string): unknown {
    // Try to extract JSON from markdown code block
    const codeBlockMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (codeBlockMatch?.[1]) {
      return JSON.parse(codeBlockMatch[1].trim());
    }

    // Try to find JSON object or array directly
    const jsonMatch = text.match(/(\{[\s\S]*\}|\[[\s\S]*\])/);
    if (jsonMatch?.[1]) {
      return JSON.parse(jsonMatch[1]);
    }

    // Try parsing the whole text as JSON
    return JSON.parse(text.trim());
  }

  /**
   * Execute a request with retry logic for rate limits.
   */
  private async executeWithRetry<T>(
    fn: () => Promise<T>,
    maxRetries: number = 3
  ): Promise<T> {
    let lastError: Error | null = null;

    for (let attempt = 0; attempt < maxRetries; attempt++) {
      try {
        return await fn();
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));

        // Check if it's a rate limit error
        if (this.isRateLimitError(error)) {
          const backoffMs = Math.pow(2, attempt) * 1000 + Math.random() * 1000;
          logger.warn('Rate limited, retrying', { attempt: attempt + 1, backoffMs });
          await this.sleep(backoffMs);
          continue;
        }

        // For other errors, don't retry
        throw error;
      }
    }

    throw lastError ?? new Error('Request failed after retries');
  }

  private isRateLimitError(error: unknown): boolean {
    if (error instanceof Anthropic.RateLimitError) {
      return true;
    }
    if (error instanceof Error && error.message.includes('rate limit')) {
      return true;
    }
    return false;
  }

  private trackUsage(inputTokens: number, outputTokens: number): void {
    this.usage.totalInputTokens += inputTokens;
    this.usage.totalOutputTokens += outputTokens;
    this.usage.requestCount += 1;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
