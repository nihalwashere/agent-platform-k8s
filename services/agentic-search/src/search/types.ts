/**
 * Search type definitions for the agentic search platform.
 */

/** A processed search result */
export interface SearchResult {
  /** The URL of the result */
  url: string;
  /** The title of the result */
  title: string;
  /** The snippet/description of the result */
  snippet: string;
  /** The search engine that returned this result */
  engine: string;
  /** Position in the original search results (1-indexed) */
  position: number;
  /** Computed relevance score (0-1) after processing */
  relevanceScore?: number;
  /** When this result was fetched */
  fetchedAt: Date;
}

/** Raw response from SearXNG API */
export interface SearXNGResponse {
  /** The query that was searched */
  query: string;
  /** Total number of results across all engines */
  number_of_results: number;
  /** The search results */
  results: SearXNGResult[];
  /** Search suggestions */
  suggestions: string[];
  /** Info boxes (e.g., Wikipedia summaries) */
  infoboxes: SearXNGInfobox[];
}

/** A single result from SearXNG */
export interface SearXNGResult {
  /** The URL of the result */
  url: string;
  /** The title of the result */
  title: string;
  /** The content/snippet */
  content: string;
  /** The search engine that returned this result */
  engine: string;
  /** Parsed URL components */
  parsed_url: string[];
  /** Positions in each engine's results */
  positions: number[];
  /** Score assigned by SearXNG */
  score: number;
  /** Category of the result */
  category?: string;
  /** Thumbnail URL if available */
  thumbnail?: string | null;
  /** Published date if available */
  publishedDate?: string | null;
}

/** Info box from SearXNG (e.g., Wikipedia) */
export interface SearXNGInfobox {
  /** The infobox title */
  infobox: string;
  /** The infobox content */
  content: string;
  /** Source engine */
  engine: string;
  /** URLs associated with this infobox */
  urls: Array<{ title: string; url: string }>;
}

/** Options for search requests */
export interface SearchOptions {
  /** Maximum number of results to return */
  maxResults?: number;
  /** Search engines to use (empty = all) */
  engines?: string[];
  /** Categories to search (general, science, it, news) */
  categories?: string[];
  /** Language for results */
  language?: string;
  /** Request timeout in milliseconds */
  timeoutMs?: number;
  /** Page number for pagination (1-indexed) */
  page?: number;
}
