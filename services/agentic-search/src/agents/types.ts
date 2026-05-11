/**
 * Agent type definitions for the agentic search platform.
 */

/** Final response from the agent */
export interface AgentResponse {
  /** The synthesized answer with citation markers [1], [2], etc. */
  answer: string;
  /** Citations referenced in the answer */
  citations: Citation[];
  /** Confidence score (0-1) */
  confidence: number;
  /** Metadata about the response generation */
  metadata: ResponseMetadata;
}

/** A citation in the response */
export interface Citation {
  /** Citation index (1-indexed, matches [1], [2] in answer) */
  index: number;
  /** The text that supports this citation */
  text: string;
  /** URL of the source */
  url: string;
  /** Title of the source */
  title: string;
}

/** Metadata about response generation */
export interface ResponseMetadata {
  /** Number of search iterations performed */
  searchIterations: number;
  /** Number of unique sources consulted */
  sourcesConsulted: number;
  /** Total search results retrieved */
  totalSearchResults: number;
  /** Total processing time in milliseconds */
  processingTimeMs: number;
  /** Total tokens used (input + output) */
  tokensUsed: number;
}

/** Output from the Planner agent */
export interface PlannerOutput {
  /** Assessed complexity of the query */
  complexity: 'simple' | 'medium' | 'complex';
  /** Type of query */
  queryType: 'factual' | 'conceptual' | 'comparative' | 'procedural';
  /** Decomposed sub-queries */
  subQueries: Array<{
    /** The search query */
    query: string;
    /** Why this query is needed */
    intent: string;
  }>;
}

/** Output from the Reasoner's evaluation */
export interface EvaluationOutput {
  /** Whether results are sufficient to answer the query */
  sufficient: boolean;
  /** Coverage assessment */
  coverage: {
    /** Aspects that are well covered */
    wellCovered: string[];
    /** Aspects that are missing or need more info */
    missing: string[];
  };
  /** Follow-up queries if not sufficient */
  followUpQueries: Array<{
    /** The follow-up search query */
    query: string;
    /** Why this follow-up is needed */
    intent: string;
  }>;
  /** Explanation of the evaluation decision */
  reasoning: string;
}

/** Configuration for the orchestrator */
export interface OrchestratorConfig {
  /** Anthropic API key */
  anthropicApiKey: string;
  /** SearXNG base URL */
  searxngUrl: string;
  /** Redis URL for episodic memory */
  redisUrl: string;
  /** Maximum search iterations */
  maxIterations: number;
  /** Request timeout in milliseconds */
  timeoutMs: number;
  /** Whether to use episodic memory */
  enableEpisodicMemory: boolean;
  /** Claude model to use */
  claudeModel: string;
  /** Log level */
  logLevel: string;
}
