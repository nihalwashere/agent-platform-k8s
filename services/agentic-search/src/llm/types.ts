/**
 * LLM type definitions for the agentic search platform.
 */

/** Configuration for the Claude client */
export interface LLMConfig {
  /** Anthropic API key */
  apiKey: string;
  /** Model to use (e.g., claude-sonnet-4-20250514) */
  model: string;
  /** Maximum tokens for response */
  maxTokens?: number;
  /** Temperature for response generation (0-1) */
  temperature?: number;
  /** Request timeout in milliseconds */
  timeoutMs?: number;
}

/** A prompt template with parameters */
export interface PromptTemplate<T extends Record<string, unknown> = Record<string, unknown>> {
  /** The system prompt */
  system: string;
  /** Function to generate the user message from parameters */
  user: (params: T) => string;
}

/** Response from the LLM */
export interface LLMResponse {
  /** The generated content */
  content: string;
  /** Input tokens used */
  inputTokens: number;
  /** Output tokens used */
  outputTokens: number;
  /** Stop reason */
  stopReason: 'end_turn' | 'max_tokens' | 'stop_sequence';
}

/** Token usage tracking */
export interface TokenUsage {
  /** Total input tokens across all requests */
  totalInputTokens: number;
  /** Total output tokens across all requests */
  totalOutputTokens: number;
  /** Number of requests made */
  requestCount: number;
}
