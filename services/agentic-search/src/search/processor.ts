/**
 * Result processor for deduplication, scoring, and filtering.
 */

import type { SearchResult } from './types.js';

/**
 * Process search results: deduplicate, score, and filter.
 */
export class ResultProcessor {
  /**
   * Full processing pipeline: deduplicate → score → filter → sort.
   */
  process(results: SearchResult[], query: string, minScore?: number): SearchResult[] {
    const deduplicated = this.deduplicate(results);
    const scored = this.score(deduplicated, query);
    const filtered = this.filter(scored, minScore);
    return filtered;
  }

  /**
   * Remove duplicate results by URL.
   * Keeps the result with the highest position (lower number = better).
   */
  deduplicate(results: SearchResult[]): SearchResult[] {
    const seen = new Map<string, SearchResult>();

    for (const result of results) {
      const normalizedUrl = this.normalizeUrl(result.url);
      const existing = seen.get(normalizedUrl);

      if (!existing || result.position < existing.position) {
        seen.set(normalizedUrl, result);
      }
    }

    return Array.from(seen.values());
  }

  /**
   * Score results based on relevance factors.
   * Returns a new array with relevanceScore set.
   */
  score(results: SearchResult[], query: string): SearchResult[] {
    const queryTerms = this.extractTerms(query);
    const engineCounts = new Map<string, number>();

    // Count results per engine for diversity scoring
    for (const result of results) {
      engineCounts.set(result.engine, (engineCounts.get(result.engine) ?? 0) + 1);
    }

    return results.map((result) => {
      let score = 0;

      // Position score (higher position = higher score)
      // Position 1 = 1.0, Position 10 = 0.1
      score += Math.max(0, 1 - (result.position - 1) * 0.1);

      // Title relevance (0-0.3)
      const titleTerms = this.extractTerms(result.title);
      const titleOverlap = this.calculateOverlap(queryTerms, titleTerms);
      score += titleOverlap * 0.3;

      // Snippet relevance (0-0.3)
      const snippetTerms = this.extractTerms(result.snippet);
      const snippetOverlap = this.calculateOverlap(queryTerms, snippetTerms);
      score += snippetOverlap * 0.3;

      // Source diversity bonus (0-0.1)
      // Engines with fewer results get a bonus
      const engineCount = engineCounts.get(result.engine) ?? 1;
      const diversityBonus = 0.1 * (1 / engineCount);
      score += diversityBonus;

      // Normalize to 0-1
      const normalizedScore = Math.min(1, Math.max(0, score / 1.7));

      return {
        ...result,
        relevanceScore: normalizedScore,
      };
    });
  }

  /**
   * Filter results by minimum relevance score.
   * Returns sorted by relevanceScore descending.
   */
  filter(results: SearchResult[], minScore?: number): SearchResult[] {
    let filtered = results;

    if (minScore !== undefined) {
      filtered = results.filter(
        (r) => r.relevanceScore !== undefined && r.relevanceScore >= minScore
      );
    }

    // Sort by relevance score descending
    return [...filtered].sort((a, b) => {
      const scoreA = a.relevanceScore ?? 0;
      const scoreB = b.relevanceScore ?? 0;
      return scoreB - scoreA;
    });
  }

  /**
   * Normalize URL for deduplication.
   */
  private normalizeUrl(url: string): string {
    try {
      const parsed = new URL(url);
      // Remove trailing slash, lowercase host, remove www prefix
      const host = parsed.host.toLowerCase().replace(/^www\./, '');
      const path = parsed.pathname.replace(/\/$/, '');
      return `${host}${path}`;
    } catch {
      return url.toLowerCase();
    }
  }

  /**
   * Extract terms from text for relevance matching.
   */
  private extractTerms(text: string): Set<string> {
    const terms = text
      .toLowerCase()
      .replace(/[^\w\s]/g, ' ')
      .split(/\s+/)
      .filter((term) => term.length > 2);

    return new Set(terms);
  }

  /**
   * Calculate overlap between two sets of terms.
   * Returns a value between 0 and 1.
   */
  private calculateOverlap(set1: Set<string>, set2: Set<string>): number {
    if (set1.size === 0) return 0;

    let matches = 0;
    for (const term of set1) {
      if (set2.has(term)) {
        matches++;
      }
    }

    return matches / set1.size;
  }
}
