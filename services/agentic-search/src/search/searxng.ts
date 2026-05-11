/**
 * SearXNG API client for the agentic search platform.
 */

import { trace, SpanStatusCode } from '@opentelemetry/api';
import { z } from 'zod';
import { logger } from '../utils/logger.js';
import { searxngDuration } from '../metrics.js';
import type {
  SearchResult,
  SearchOptions,
  SearXNGResponse,
  SearXNGResult,
} from './types.js';

const tracer = trace.getTracer('agentic-search', '1.0.0');

/** Zod schema for validating SearXNG responses */
const SearXNGResultSchema = z.object({
  url: z.string(),
  title: z.string(),
  content: z.string().default(''),
  engine: z.string(),
  parsed_url: z.array(z.string()).default([]),
  positions: z.array(z.number()).default([]),
  score: z.number().default(0),
  category: z.string().optional(),
  thumbnail: z.string().nullable().optional(),
  publishedDate: z.string().nullable().optional(),
});

const SearXNGResponseSchema = z.object({
  query: z.string(),
  number_of_results: z.number().default(0),
  results: z.array(SearXNGResultSchema).default([]),
  suggestions: z.array(z.string()).default([]),
  infoboxes: z.array(z.any()).default([]),
});

const DEFAULT_OPTIONS: Required<SearchOptions> = {
  maxResults: 10,
  engines: [],
  categories: [],
  language: 'en',
  timeoutMs: 10000,
  page: 1,
};

/**
 * Client for interacting with the SearXNG JSON API.
 */
export class SearXNGClient {
  private readonly baseUrl: string;
  private readonly defaultOptions: Required<SearchOptions>;

  constructor(baseUrl: string, options?: Partial<SearchOptions>) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.defaultOptions = { ...DEFAULT_OPTIONS, ...options };
  }

  /**
   * Search for a single query.
   */
  async search(query: string, options?: SearchOptions): Promise<SearchResult[]> {
    return tracer.startActiveSpan('searxng.search', async (span) => {
      span.setAttribute('searxng.query', query);

      const opts = { ...this.defaultOptions, ...options };
      const url = this.buildSearchUrl(query, opts);
      const timer = searxngDuration.startTimer();

      logger.debug('Executing search', { query, url });

      try {
        const response = await this.fetchWithRetry(url, opts.timeoutMs);
        const data = await this.parseResponse(response);
        const results = this.transformResults(data.results, query);

        span.setAttribute('searxng.result_count', results.length);
        span.setStatus({ code: SpanStatusCode.OK });

        logger.debug('Search completed', {
          query,
          resultCount: results.length,
        });

        timer();
        span.end();
        return results.slice(0, opts.maxResults);
      } catch (error) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: String(error) });
        timer();
        span.end();
        logger.error('Search failed', { query, error });
        throw error;
      }
    });
  }

  /**
   * Search for multiple queries in parallel.
   */
  async searchMultiple(
    queries: string[],
    options?: SearchOptions
  ): Promise<Map<string, SearchResult[]>> {
    const results = new Map<string, SearchResult[]>();

    const searchPromises = queries.map(async (query) => {
      try {
        const queryResults = await this.search(query, options);
        results.set(query, queryResults);
      } catch (error) {
        logger.warn('Search failed for query', { query, error });
        results.set(query, []);
      }
    });

    await Promise.all(searchPromises);
    return results;
  }

  /**
   * Build the search URL with query parameters.
   */
  private buildSearchUrl(query: string, options: Required<SearchOptions>): string {
    const params = new URLSearchParams({
      q: query,
      format: 'json',
      language: options.language,
      pageno: options.page.toString(),
    });

    if (options.engines.length > 0) {
      params.set('engines', options.engines.join(','));
    }

    if (options.categories.length > 0) {
      params.set('categories', options.categories.join(','));
    }

    return `${this.baseUrl}/search?${params.toString()}`;
  }

  /**
   * Fetch with retry logic.
   */
  private async fetchWithRetry(
    url: string,
    timeoutMs: number,
    retries: number = 1
  ): Promise<Response> {
    let lastError: Error | null = null;

    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const response = await fetch(url, {
          signal: AbortSignal.timeout(timeoutMs),
          headers: {
            Accept: 'application/json',
          },
        });

        if (!response.ok) {
          throw new Error(`HTTP ${response.status}: ${response.statusText}`);
        }

        return response;
      } catch (error) {
        lastError = error instanceof Error ? error : new Error(String(error));

        if (attempt < retries) {
          const backoffMs = Math.pow(2, attempt) * 1000;
          logger.debug('Retrying search', { attempt: attempt + 1, backoffMs });
          await this.sleep(backoffMs);
        }
      }
    }

    throw lastError ?? new Error('Search failed after retries');
  }

  /**
   * Parse and validate the response.
   */
  private async parseResponse(response: Response): Promise<SearXNGResponse> {
    const text = await response.text();

    try {
      const json = JSON.parse(text) as unknown;
      return SearXNGResponseSchema.parse(json);
    } catch (error) {
      logger.error('Failed to parse SearXNG response', { error, text: text.slice(0, 200) });
      throw new Error('Invalid response from SearXNG');
    }
  }

  /**
   * Transform SearXNG results to our SearchResult format.
   */
  private transformResults(results: SearXNGResult[], query: string): SearchResult[] {
    const now = new Date();

    return results.map((result, index) => ({
      url: result.url,
      title: result.title || 'Untitled',
      snippet: result.content || '',
      engine: result.engine,
      position: result.positions[0] ?? index + 1,
      fetchedAt: now,
    }));
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
