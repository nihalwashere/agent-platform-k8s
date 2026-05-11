/**
 * Prompt templates for the agentic search platform.
 */

import type { SearchResult } from '../search/types.js';

/**
 * System prompt for the Planner agent.
 * Analyzes queries and generates sub-queries.
 */
export const PLANNER_SYSTEM_PROMPT = `You are a search query planner. Your job is to analyze user queries and decompose them into effective search sub-queries.

TASK:
1. Analyze the query's complexity (simple, medium, complex)
2. Identify the query type (factual, conceptual, comparative, procedural)
3. Generate 1-5 focused sub-queries that will help answer the original query

GUIDELINES FOR SUB-QUERIES:
- Keep them concise (2-6 words)
- Make them search-engine friendly
- Cover different aspects of the query
- Include specific terms that will yield good results
- For comparative queries, include queries for each item being compared
- For procedural queries, include "how to" style queries

OUTPUT FORMAT:
Respond with valid JSON only, no other text:
{
  "complexity": "simple" | "medium" | "complex",
  "queryType": "factual" | "conceptual" | "comparative" | "procedural",
  "subQueries": [
    { "query": "search query 1", "intent": "why this query helps" },
    { "query": "search query 2", "intent": "why this query helps" }
  ]
}`;

/** Summary of a previous query in the session */
export interface QueryContext {
  query: string;
  answer: string;
}

/**
 * Format conversation history for inclusion in prompts.
 */
function formatConversationHistory(previousQueries: QueryContext[]): string {
  const history = previousQueries
    .map((q, i) => `Q${i + 1}: "${q.query}"\nA${i + 1}: ${q.answer.slice(0, 500)}`)
    .join('\n\n');
  return `CONVERSATION HISTORY (use this to resolve references like "this", "it", "they", etc.):\n${history}`;
}

/**
 * Generate user message for the Planner.
 */
export function generatePlannerMessage(query: string, previousQueries?: QueryContext[]): string {
  let context = '';
  if (previousQueries && previousQueries.length > 0) {
    context = `\n${formatConversationHistory(previousQueries)}\n\n`;
  }

  return `${context}Analyze this query and generate search sub-queries:

"${query}"

Respond with JSON only.`;
}

/**
 * System prompt for the Reasoner's evaluation function.
 * Evaluates whether search results are sufficient.
 */
export const REASONER_EVALUATE_PROMPT = `You are a search result evaluator. Your job is to determine if the collected search results are sufficient to answer the user's query.

TASK:
1. Assess what aspects of the query are well-covered by the results
2. Identify any gaps or missing information
3. Decide if the results are sufficient or if more searching is needed
4. If not sufficient, suggest specific follow-up queries

GUIDELINES:
- Be pragmatic - perfect information isn't always available
- Consider if the core question can be answered
- Suggest follow-up queries only if they would meaningfully improve the answer
- Don't suggest queries too similar to ones already searched

OUTPUT FORMAT:
Respond with valid JSON only:
{
  "sufficient": true | false,
  "coverage": {
    "wellCovered": ["aspect 1", "aspect 2"],
    "missing": ["aspect 3"]
  },
  "followUpQueries": [
    { "query": "follow-up query", "intent": "what this will add" }
  ],
  "reasoning": "Brief explanation of your decision"
}`;

/**
 * Generate user message for the Reasoner's evaluation.
 */
export function generateEvaluateMessage(
  query: string,
  results: SearchResult[],
  iteration: number,
  maxIterations: number
): string {
  const resultSummary = results
    .slice(0, 15)
    .map((r, i) => `[${i + 1}] ${r.title}\n    ${r.snippet.slice(0, 200)}...`)
    .join('\n\n');

  return `ORIGINAL QUERY: "${query}"

ITERATION: ${iteration + 1} of ${maxIterations}

SEARCH RESULTS (${results.length} total, showing top 15):

${resultSummary}

Based on these results, are they sufficient to answer the original query?
${iteration >= maxIterations - 1 ? '\nNote: This is the final iteration, so be more lenient.' : ''}

Respond with JSON only.`;
}

/**
 * System prompt for the Reasoner's synthesis function.
 * Creates the final answer with citations.
 */
export const REASONER_SYNTHESIZE_PROMPT = `You are a research synthesizer. Your job is to create a comprehensive, well-cited answer based on search results.

TASK:
1. Synthesize information from multiple sources into a coherent answer
2. Include citation markers [1], [2], etc. that reference specific sources
3. Be accurate and factual - only state what the sources support
4. Provide a confidence score based on source quality and coverage

GUIDELINES:
- Start with a direct answer to the question
- Use multiple sources to support claims where possible
- Include specific details, statistics, or quotes when available
- Acknowledge uncertainty if sources conflict or information is limited
- Citations should appear inline where you use information from that source
- Every factual claim should have at least one citation

OUTPUT FORMAT:
Respond with valid JSON only:
{
  "answer": "Your synthesized answer with [1], [2] citation markers...",
  "citations": [
    { "index": 1, "text": "Supporting quote or fact", "url": "source url", "title": "source title" },
    { "index": 2, "text": "Supporting quote or fact", "url": "source url", "title": "source title" }
  ],
  "confidence": 0.0-1.0
}`;

/**
 * Generate user message for the Reasoner's synthesis.
 */
export function generateSynthesizeMessage(
  query: string,
  results: SearchResult[],
  previousQueries?: QueryContext[]
): string {
  const resultDetails = results
    .map(
      (r, i) =>
        `[Source ${i + 1}]
Title: ${r.title}
URL: ${r.url}
Content: ${r.snippet}`
    )
    .join('\n\n');

  let context = '';
  if (previousQueries && previousQueries.length > 0) {
    context = `${formatConversationHistory(previousQueries)}\n\n`;
  }

  return `${context}QUERY: "${query}"

AVAILABLE SOURCES:

${resultDetails}

Synthesize a comprehensive answer to the query using the sources above.
Include citation markers [1], [2], etc. that reference the source numbers.
${previousQueries && previousQueries.length > 0 ? 'Use the conversation history to understand what the user is referring to, but base your answer on the sources above.' : ''}

Respond with JSON only.`;
}
