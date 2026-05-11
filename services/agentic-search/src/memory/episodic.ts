/**
 * Episodic memory store - Redis-backed session memory.
 */

import { createClient, type RedisClientType } from 'redis';
import { v4 as uuidv4 } from 'uuid';
import { logger } from '../utils/logger.js';
import type { SearchResult } from '../search/types.js';
import type { AgentResponse } from '../agents/types.js';
import type {
  EpisodicMemory,
  QueryEpisode,
  IterationRecord,
} from './types.js';

const DEFAULT_TTL_SECONDS = 86400; // 24 hours

/**
 * Redis-backed episodic memory for user sessions.
 */
export class EpisodicMemoryStore {
  private client: RedisClientType;
  private readonly ttlSeconds: number;
  private connected: boolean = false;

  constructor(redisUrl: string, ttlSeconds: number = DEFAULT_TTL_SECONDS) {
    this.client = createClient({ url: redisUrl });
    this.ttlSeconds = ttlSeconds;

    this.client.on('error', (err) => {
      logger.error('Redis client error', { error: err });
    });

    this.client.on('connect', () => {
      logger.debug('Redis client connected');
    });
  }

  /**
   * Connect to Redis.
   */
  async connect(): Promise<void> {
    if (!this.connected) {
      await this.client.connect();
      this.connected = true;
    }
  }

  /**
   * Disconnect from Redis.
   */
  async disconnect(): Promise<void> {
    if (this.connected) {
      await this.client.disconnect();
      this.connected = false;
    }
  }

  /**
   * Start a new session.
   */
  async startSession(): Promise<string> {
    await this.ensureConnected();

    const sessionId = uuidv4();
    const memory: EpisodicMemory = {
      sessionId,
      startedAt: new Date(),
      queries: [],
      lastActivityAt: new Date(),
    };

    await this.saveSession(memory);
    logger.debug('Started new session', { sessionId });

    return sessionId;
  }

  /**
   * Get a session by ID.
   */
  async getSession(sessionId: string): Promise<EpisodicMemory | null> {
    await this.ensureConnected();

    const key = this.getSessionKey(sessionId);
    const data = await this.client.get(key);

    if (!data) {
      return null;
    }

    try {
      return this.deserialize(data);
    } catch (error) {
      logger.error('Failed to deserialize session', { sessionId, error });
      return null;
    }
  }

  /**
   * Save a query episode to a session.
   */
  async saveQuery(sessionId: string, query: string): Promise<string> {
    await this.ensureConnected();

    const session = await this.getSession(sessionId);
    if (!session) {
      throw new Error(`Session not found: ${sessionId}`);
    }

    const episode: QueryEpisode = {
      id: uuidv4(),
      query,
      iterations: [],
      finalResponse: null,
      totalDurationMs: 0,
      startedAt: new Date(),
    };

    session.queries.push(episode);
    session.lastActivityAt = new Date();

    await this.saveSession(session);
    logger.debug('Saved query to session', { sessionId, queryId: episode.id });

    return episode.id;
  }

  /**
   * Add an iteration record to a query episode.
   */
  async addIteration(
    sessionId: string,
    queryId: string,
    record: Omit<IterationRecord, 'timestamp'>
  ): Promise<void> {
    await this.ensureConnected();

    const session = await this.getSession(sessionId);
    if (!session) {
      throw new Error(`Session not found: ${sessionId}`);
    }

    const query = session.queries.find((q) => q.id === queryId);
    if (!query) {
      throw new Error(`Query not found: ${queryId}`);
    }

    query.iterations.push({
      ...record,
      timestamp: new Date(),
    });
    session.lastActivityAt = new Date();

    await this.saveSession(session);
    logger.debug('Added iteration to query', {
      sessionId,
      queryId,
      iteration: record.iteration,
    });
  }

  /**
   * Complete a query episode with the final response.
   */
  async completeQuery(
    sessionId: string,
    queryId: string,
    response: AgentResponse
  ): Promise<void> {
    await this.ensureConnected();

    const session = await this.getSession(sessionId);
    if (!session) {
      throw new Error(`Session not found: ${sessionId}`);
    }

    const query = session.queries.find((q) => q.id === queryId);
    if (!query) {
      throw new Error(`Query not found: ${queryId}`);
    }

    query.finalResponse = response;
    query.completedAt = new Date();
    query.totalDurationMs = query.completedAt.getTime() - query.startedAt.getTime();
    session.lastActivityAt = new Date();

    await this.saveSession(session);
    logger.debug('Completed query', {
      sessionId,
      queryId,
      durationMs: query.totalDurationMs,
    });
  }

  /**
   * Get recent queries from a session.
   */
  async getRecentQueries(
    sessionId: string,
    limit: number = 5
  ): Promise<QueryEpisode[]> {
    const session = await this.getSession(sessionId);
    if (!session) {
      return [];
    }

    return session.queries.slice(-limit);
  }

  /**
   * Get all search results from a session.
   */
  async getAllSessionResults(sessionId: string): Promise<SearchResult[]> {
    const session = await this.getSession(sessionId);
    if (!session) {
      return [];
    }

    return session.queries.flatMap((q) =>
      q.iterations.flatMap((i) => i.searchResults)
    );
  }

  /**
   * Delete a session.
   */
  async deleteSession(sessionId: string): Promise<void> {
    await this.ensureConnected();

    const key = this.getSessionKey(sessionId);
    await this.client.del(key);
    logger.debug('Deleted session', { sessionId });
  }

  private async ensureConnected(): Promise<void> {
    if (!this.connected) {
      await this.connect();
    }
  }

  private async saveSession(session: EpisodicMemory): Promise<void> {
    const key = this.getSessionKey(session.sessionId);
    const data = this.serialize(session);
    await this.client.set(key, data, { EX: this.ttlSeconds });
  }

  private getSessionKey(sessionId: string): string {
    return `agentic-search:session:${sessionId}`;
  }

  private serialize(memory: EpisodicMemory): string {
    return JSON.stringify(memory);
  }

  private deserialize(data: string): EpisodicMemory {
    const parsed = JSON.parse(data) as EpisodicMemory;

    // Convert date strings back to Date objects
    parsed.startedAt = new Date(parsed.startedAt);
    parsed.lastActivityAt = new Date(parsed.lastActivityAt);

    for (const query of parsed.queries) {
      query.startedAt = new Date(query.startedAt);
      if (query.completedAt) {
        query.completedAt = new Date(query.completedAt);
      }
      for (const iteration of query.iterations) {
        iteration.timestamp = new Date(iteration.timestamp);
        for (const result of iteration.searchResults) {
          result.fetchedAt = new Date(result.fetchedAt);
        }
      }
    }

    return parsed;
  }
}
