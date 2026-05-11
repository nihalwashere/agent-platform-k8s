/**
 * Working memory store - in-process memory for a single request.
 */

import { v4 as uuidv4 } from 'uuid';
import type { SearchResult } from '../search/types.js';
import type { WorkingMemory, SubQuery, AgentStatus } from './types.js';

/**
 * Immutable working memory operations.
 * All methods return new objects rather than mutating.
 */
export class WorkingMemoryStore {
  /**
   * Create a new working memory for a query.
   */
  create(query: string, maxIterations: number = 3): WorkingMemory {
    return {
      originalQuery: query,
      subQueries: [],
      currentIteration: 0,
      maxIterations,
      status: 'planning',
      startedAt: new Date(),
    };
  }

  /**
   * Update working memory with partial updates.
   */
  update(
    memory: WorkingMemory,
    updates: Partial<Omit<WorkingMemory, 'originalQuery' | 'startedAt'>>
  ): WorkingMemory {
    return {
      ...memory,
      ...updates,
    };
  }

  /**
   * Set the agent status.
   */
  setStatus(memory: WorkingMemory, status: AgentStatus, error?: string): WorkingMemory {
    return {
      ...memory,
      status,
      error: error ?? memory.error,
    };
  }

  /**
   * Add a sub-query to working memory.
   */
  addSubQuery(
    memory: WorkingMemory,
    query: string,
    intent: string
  ): WorkingMemory {
    const subQuery: SubQuery = {
      id: uuidv4(),
      query,
      intent,
      status: 'pending',
      results: [],
      createdAt: new Date(),
    };

    return {
      ...memory,
      subQueries: [...memory.subQueries, subQuery],
    };
  }

  /**
   * Add multiple sub-queries at once.
   */
  addSubQueries(
    memory: WorkingMemory,
    queries: Array<{ query: string; intent: string }>
  ): WorkingMemory {
    const newSubQueries: SubQuery[] = queries.map(({ query, intent }) => ({
      id: uuidv4(),
      query,
      intent,
      status: 'pending',
      results: [],
      createdAt: new Date(),
    }));

    return {
      ...memory,
      subQueries: [...memory.subQueries, ...newSubQueries],
    };
  }

  /**
   * Update a sub-query's status.
   */
  updateSubQueryStatus(
    memory: WorkingMemory,
    queryId: string,
    status: SubQuery['status']
  ): WorkingMemory {
    return {
      ...memory,
      subQueries: memory.subQueries.map((sq) =>
        sq.id === queryId
          ? { ...sq, status, completedAt: status === 'completed' ? new Date() : sq.completedAt }
          : sq
      ),
    };
  }

  /**
   * Add search results to a sub-query.
   */
  addResults(
    memory: WorkingMemory,
    queryId: string,
    results: SearchResult[]
  ): WorkingMemory {
    return {
      ...memory,
      subQueries: memory.subQueries.map((sq) =>
        sq.id === queryId
          ? {
              ...sq,
              results: [...sq.results, ...results],
              status: 'completed' as const,
              completedAt: new Date(),
            }
          : sq
      ),
    };
  }

  /**
   * Increment the iteration counter.
   */
  incrementIteration(memory: WorkingMemory): WorkingMemory {
    return {
      ...memory,
      currentIteration: memory.currentIteration + 1,
    };
  }

  /**
   * Get all pending sub-queries.
   */
  getPendingQueries(memory: WorkingMemory): SubQuery[] {
    return memory.subQueries.filter((sq) => sq.status === 'pending');
  }

  /**
   * Get all completed sub-queries.
   */
  getCompletedQueries(memory: WorkingMemory): SubQuery[] {
    return memory.subQueries.filter((sq) => sq.status === 'completed');
  }

  /**
   * Get all results from all sub-queries.
   */
  getAllResults(memory: WorkingMemory): SearchResult[] {
    return memory.subQueries.flatMap((sq) => sq.results);
  }

  /**
   * Check if max iterations has been reached.
   */
  isMaxIterationsReached(memory: WorkingMemory): boolean {
    return memory.currentIteration >= memory.maxIterations;
  }

  /**
   * Get elapsed time since start.
   */
  getElapsedMs(memory: WorkingMemory): number {
    return Date.now() - memory.startedAt.getTime();
  }
}
