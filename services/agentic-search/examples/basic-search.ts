/**
 * Basic Search Example
 *
 * Demonstrates the agentic search platform with a sample query.
 *
 * Prerequisites:
 * 1. Docker services running (./scripts/setup.sh)
 * 2. ANTHROPIC_API_KEY set in .env
 *
 * Usage:
 *   npx ts-node --esm examples/basic-search.ts
 */

import { config } from 'dotenv';
import { AgentOrchestrator } from '../src/agents/orchestrator.js';
import { createLogger } from '../src/utils/logger.js';

// Load environment variables
config();

const logger = createLogger(process.env['LOG_LEVEL'] ?? 'info');

async function main() {
  console.log('\n' + '='.repeat(60));
  console.log('  Agentic Search Platform - Basic Example');
  console.log('='.repeat(60) + '\n');

  // Verify required environment variables
  const apiKey = process.env['ANTHROPIC_API_KEY'];
  if (!apiKey || apiKey.includes('xxxxx')) {
    console.error('❌ ANTHROPIC_API_KEY not set. Please update your .env file.');
    process.exit(1);
  }

  // Initialize the orchestrator
  const orchestrator = new AgentOrchestrator({
    anthropicApiKey: apiKey,
    searxngUrl: process.env['SEARXNG_URL'] ?? 'http://localhost:8080',
    redisUrl: process.env['REDIS_URL'] ?? 'redis://localhost:6379',
    maxIterations: parseInt(process.env['MAX_ITERATIONS'] ?? '3', 10),
    timeoutMs: parseInt(process.env['REQUEST_TIMEOUT_MS'] ?? '30000', 10),
    enableEpisodicMemory: process.env['ENABLE_EPISODIC_MEMORY'] !== 'false',
    claudeModel: process.env['CLAUDE_MODEL'] ?? 'claude-sonnet-4-20250514',
    logLevel: process.env['LOG_LEVEL'] ?? 'info',
  });

  // The example query
  const query = 'What is agentic search and how does it differ from RAG?';

  console.log(`📝 Query: "${query}"\n`);
  console.log('-'.repeat(60));
  console.log('Processing...\n');

  const startTime = Date.now();

  try {
    // Start a session for episodic memory
    const sessionId = await orchestrator.startSession();
    if (sessionId) {
      console.log(`📁 Session started: ${sessionId.slice(0, 8)}...`);
    }

    // Execute the search
    const response = await orchestrator.search(query, sessionId ?? undefined);

    const elapsed = Date.now() - startTime;

    // Display results
    console.log('\n' + '='.repeat(60));
    console.log('  RESULTS');
    console.log('='.repeat(60) + '\n');

    console.log('📊 Metadata:');
    console.log(`   • Iterations: ${response.metadata.searchIterations}`);
    console.log(`   • Sources consulted: ${response.metadata.sourcesConsulted}`);
    console.log(`   • Total results: ${response.metadata.totalSearchResults}`);
    console.log(`   • Processing time: ${response.metadata.processingTimeMs}ms`);
    console.log(`   • Tokens used: ${response.metadata.tokensUsed}`);
    console.log(`   • Confidence: ${(response.confidence * 100).toFixed(1)}%`);

    console.log('\n' + '-'.repeat(60));
    console.log('📝 Answer:\n');
    console.log(response.answer);

    if (response.citations.length > 0) {
      console.log('\n' + '-'.repeat(60));
      console.log('📚 Citations:\n');
      for (const citation of response.citations) {
        console.log(`   [${citation.index}] ${citation.title}`);
        console.log(`       ${citation.url}`);
        console.log(`       "${citation.text.slice(0, 100)}..."\n`);
      }
    }

    console.log('='.repeat(60));
    console.log(`✅ Complete in ${elapsed}ms`);
    console.log('='.repeat(60) + '\n');

    // Cleanup
    await orchestrator.disconnect();
  } catch (error) {
    console.error('\n❌ Error:', error);
    await orchestrator.disconnect();
    process.exit(1);
  }
}

main().catch(console.error);
