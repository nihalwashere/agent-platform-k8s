/**
 * Infrastructure Verification Script
 *
 * Verifies that all required services are running and accessible:
 * - SearXNG (JSON API)
 * - Redis
 * - Environment variables
 */

import { createClient } from 'redis';
import { config } from 'dotenv';

config();

interface CheckResult {
  name: string;
  success: boolean;
  message: string;
}

const results: CheckResult[] = [];

function logCheck(result: CheckResult): void {
  const icon = result.success ? '✓' : '✗';
  const color = result.success ? '\x1b[32m' : '\x1b[31m';
  const reset = '\x1b[0m';
  console.log(`${color}${icon}${reset} ${result.name}: ${result.message}`);
  results.push(result);
}

async function checkEnvironmentVariables(): Promise<void> {
  console.log('\n📋 Checking environment variables...\n');

  const requiredVars = [
    { name: 'ANTHROPIC_API_KEY', description: 'Anthropic API key' },
    { name: 'SEARXNG_URL', description: 'SearXNG URL' },
    { name: 'REDIS_URL', description: 'Redis URL' },
  ];

  for (const { name, description } of requiredVars) {
    const value = process.env[name];
    if (value && value.length > 0 && !value.includes('xxxxx')) {
      logCheck({
        name: description,
        success: true,
        message: `${name} is set`,
      });
    } else {
      logCheck({
        name: description,
        success: false,
        message: `${name} is not set or contains placeholder`,
      });
    }
  }
}

async function checkSearXNG(): Promise<void> {
  console.log('\n🔍 Checking SearXNG...\n');

  const searxngUrl = process.env['SEARXNG_URL'] ?? 'http://localhost:8080';

  try {
    // Check if SearXNG is responding
    const healthResponse = await fetch(`${searxngUrl}/healthz`, {
      signal: AbortSignal.timeout(5000),
    });

    if (healthResponse.ok) {
      logCheck({
        name: 'SearXNG Health',
        success: true,
        message: 'Service is responding',
      });
    } else {
      logCheck({
        name: 'SearXNG Health',
        success: false,
        message: `Health check returned ${healthResponse.status}`,
      });
    }

    // Test JSON API
    const searchUrl = `${searxngUrl}/search?q=test&format=json`;
    const searchResponse = await fetch(searchUrl, {
      signal: AbortSignal.timeout(15000),
    });

    if (!searchResponse.ok) {
      logCheck({
        name: 'SearXNG JSON API',
        success: false,
        message: `Search returned ${searchResponse.status}`,
      });
      return;
    }

    const data = (await searchResponse.json()) as { results?: unknown[] };

    if (data.results && Array.isArray(data.results)) {
      logCheck({
        name: 'SearXNG JSON API',
        success: true,
        message: `Working - returned ${data.results.length} results`,
      });
    } else {
      logCheck({
        name: 'SearXNG JSON API',
        success: false,
        message: 'Response missing results array',
      });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    logCheck({
      name: 'SearXNG Connection',
      success: false,
      message: `Failed to connect: ${message}`,
    });
  }
}

async function checkRedis(): Promise<void> {
  console.log('\n💾 Checking Redis...\n');

  const redisUrl = process.env['REDIS_URL'] ?? 'redis://localhost:6379';

  const client = createClient({ url: redisUrl });

  try {
    await client.connect();

    // Test PING
    const pingResult = await client.ping();
    if (pingResult === 'PONG') {
      logCheck({
        name: 'Redis PING',
        success: true,
        message: 'Server responded with PONG',
      });
    } else {
      logCheck({
        name: 'Redis PING',
        success: false,
        message: `Unexpected response: ${pingResult}`,
      });
    }

    // Test SET/GET
    const testKey = '__agentic_search_test__';
    const testValue = `test_${Date.now()}`;

    await client.set(testKey, testValue);
    const getValue = await client.get(testKey);
    await client.del(testKey);

    if (getValue === testValue) {
      logCheck({
        name: 'Redis SET/GET',
        success: true,
        message: 'Read/write operations working',
      });
    } else {
      logCheck({
        name: 'Redis SET/GET',
        success: false,
        message: 'Value mismatch after SET/GET',
      });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    logCheck({
      name: 'Redis Connection',
      success: false,
      message: `Failed to connect: ${message}`,
    });
  } finally {
    await client.disconnect();
  }
}

async function main(): Promise<void> {
  console.log('');
  console.log('=========================================');
  console.log('  Agentic Search - Infrastructure Check');
  console.log('=========================================');

  await checkEnvironmentVariables();
  await checkSearXNG();
  await checkRedis();

  // Summary
  console.log('\n=========================================');
  console.log('  Summary');
  console.log('=========================================\n');

  const passed = results.filter((r) => r.success).length;
  const failed = results.filter((r) => !r.success).length;

  console.log(`  Passed: ${passed}`);
  console.log(`  Failed: ${failed}`);
  console.log('');

  if (failed > 0) {
    console.log('\x1b[31m❌ Some checks failed. Please fix the issues above.\x1b[0m\n');
    process.exit(1);
  } else {
    console.log('\x1b[32m✅ All checks passed! Infrastructure is ready.\x1b[0m\n');
    process.exit(0);
  }
}

main().catch((error) => {
  console.error('Unexpected error:', error);
  process.exit(1);
});
