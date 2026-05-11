import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// ── Types ───────────────────────────────────────────────────────────────────

interface Queries {
  simple: string[];
  medium: string[];
  complex: string[];
}

interface RequestResult {
  success: boolean;
  latencyMs: number;
  errorType?: string;
}

interface StatsSnapshot {
  timestamp: number;
  activeRequests: number;
  completed: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  errors: number;
}

type Profile = "steady" | "spike" | "sustained";

// ── CLI arg parsing ─────────────────────────────────────────────────────────

function parseArgs(): { target: string; profile: Profile; duration: number } {
  const args = process.argv.slice(2);
  let target = "http://localhost:3000";
  let profile: Profile = "steady";
  let duration = 240;

  for (let i = 0; i < args.length; i++) {
    switch (args[i]) {
      case "--target":
        target = args[++i];
        break;
      case "--profile":
        profile = args[++i] as Profile;
        break;
      case "--duration":
        duration = parseInt(args[++i], 10);
        break;
    }
  }

  if (!["steady", "spike", "sustained"].includes(profile)) {
    console.error(`Invalid profile: ${profile}. Must be steady, spike, or sustained.`);
    process.exit(1);
  }

  return { target, profile, duration };
}

// ── Query selection ─────────────────────────────────────────────────────────

const queries: Queries = JSON.parse(
  readFileSync(join(__dirname, "..", "queries.json"), "utf-8")
);

function pickQuery(): string {
  const roll = Math.random();
  let category: keyof Queries;

  if (roll < 0.6) {
    category = "simple";
  } else if (roll < 0.9) {
    category = "medium";
  } else {
    category = "complex";
  }

  const pool = queries[category];
  return pool[Math.floor(Math.random() * pool.length)];
}

// ── Rate schedule ───────────────────────────────────────────────────────────

function getRequestsPerSecond(
  profile: Profile,
  elapsedSeconds: number,
  totalDuration: number
): number {
  switch (profile) {
    case "spike":
      return 10;

    case "sustained":
      return 4;

    case "steady": {
      // 0-120s: 2 rps, 120-180s: 10 rps, 180-240s: 2 rps
      const rampEnd = Math.min(120, totalDuration * 0.5);
      const spikeEnd = Math.min(180, totalDuration * 0.75);

      if (elapsedSeconds < rampEnd) return 2;
      if (elapsedSeconds < spikeEnd) return 10;
      return 2;
    }
  }
}

// ── HTTP helpers ────────────────────────────────────────────────────────────

async function createSession(target: string): Promise<string | null> {
  try {
    const res = await fetch(`${target}/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { id?: string; sessionId?: string };
    return body.id ?? body.sessionId ?? null;
  } catch {
    return null;
  }
}

async function sendQuery(
  target: string,
  sessionId: string,
  query: string
): Promise<RequestResult> {
  const start = performance.now();

  try {
    const res = await fetch(`${target}/sessions/${sessionId}/search`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query }),
    });

    const latencyMs = performance.now() - start;

    if (!res.ok) {
      return { success: false, latencyMs, errorType: `HTTP_${res.status}` };
    }

    // Consume body to ensure connection is released
    await res.text();
    return { success: true, latencyMs };
  } catch (err: unknown) {
    const latencyMs = performance.now() - start;
    const errorType =
      err instanceof Error ? err.constructor.name : "UnknownError";
    return { success: false, latencyMs, errorType };
  }
}

// ── Stats tracking ──────────────────────────────────────────────────────────

class StatsTracker {
  private results: RequestResult[] = [];
  private activeRequests = 0;
  private errorCounts = new Map<string, number>();

  recordStart(): void {
    this.activeRequests++;
  }

  recordResult(result: RequestResult): void {
    this.activeRequests--;
    this.results.push(result);

    if (!result.success && result.errorType) {
      const count = this.errorCounts.get(result.errorType) ?? 0;
      this.errorCounts.set(result.errorType, count + 1);
    }
  }

  getSnapshot(): StatsSnapshot {
    const completed = this.results.length;
    const latencies = this.results.map((r) => r.latencyMs).sort((a, b) => a - b);
    const errors = this.results.filter((r) => !r.success).length;

    return {
      timestamp: Date.now(),
      activeRequests: this.activeRequests,
      completed,
      avgLatencyMs: completed > 0 ? latencies.reduce((a, b) => a + b, 0) / completed : 0,
      p95LatencyMs: completed > 0 ? percentile(latencies, 0.95) : 0,
      errors,
    };
  }

  printSummary(): void {
    const total = this.results.length;
    const successes = this.results.filter((r) => r.success).length;
    const latencies = this.results
      .filter((r) => r.success)
      .map((r) => r.latencyMs)
      .sort((a, b) => a - b);

    console.log("\n════════════════════════════════════════════════════════");
    console.log("  LOAD TEST SUMMARY");
    console.log("════════════════════════════════════════════════════════");
    console.log(`  Total requests:   ${total}`);
    console.log(
      `  Success rate:     ${total > 0 ? ((successes / total) * 100).toFixed(1) : 0}%`
    );
    console.log(
      `  Avg latency:      ${latencies.length > 0 ? (latencies.reduce((a, b) => a + b, 0) / latencies.length).toFixed(1) : "N/A"} ms`
    );
    console.log(
      `  p50 latency:      ${latencies.length > 0 ? percentile(latencies, 0.5).toFixed(1) : "N/A"} ms`
    );
    console.log(
      `  p95 latency:      ${latencies.length > 0 ? percentile(latencies, 0.95).toFixed(1) : "N/A"} ms`
    );
    console.log(
      `  p99 latency:      ${latencies.length > 0 ? percentile(latencies, 0.99).toFixed(1) : "N/A"} ms`
    );

    if (this.errorCounts.size > 0) {
      console.log("  ──────────────────────────────────────────────────────");
      console.log("  Errors by type:");
      for (const [type, count] of this.errorCounts.entries()) {
        console.log(`    ${type}: ${count}`);
      }
    }

    console.log("════════════════════════════════════════════════════════\n");
  }
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.ceil(p * sorted.length) - 1;
  return sorted[Math.max(0, idx)];
}

// ── Main runner ─────────────────────────────────────────────────────────────

async function runLoadTest(): Promise<void> {
  const { target, profile, duration } = parseArgs();

  console.log(`Load test starting`);
  console.log(`  Target:   ${target}`);
  console.log(`  Profile:  ${profile}`);
  console.log(`  Duration: ${duration}s\n`);

  const stats = new StatsTracker();
  const startTime = Date.now();
  const endTime = startTime + duration * 1000;

  // Real-time stats logger (every 10 seconds)
  const statsInterval = setInterval(() => {
    const snap = stats.getSnapshot();
    const elapsed = ((Date.now() - startTime) / 1000).toFixed(0);
    console.log(
      `[${elapsed}s] active=${snap.activeRequests} completed=${snap.completed} ` +
        `avg=${snap.avgLatencyMs.toFixed(0)}ms p95=${snap.p95LatencyMs.toFixed(0)}ms ` +
        `errors=${snap.errors}`
    );
  }, 10_000);

  // Fire requests at the scheduled rate
  const pending: Promise<void>[] = [];

  while (Date.now() < endTime) {
    const elapsed = (Date.now() - startTime) / 1000;
    const rps = getRequestsPerSecond(profile, elapsed, duration);
    const intervalMs = 1000 / rps;

    const task = (async () => {
      stats.recordStart();
      const query = pickQuery();
      const sessionId = await createSession(target);

      if (!sessionId) {
        stats.recordResult({
          success: false,
          latencyMs: 0,
          errorType: "SESSION_CREATE_FAILED",
        });
        return;
      }

      const result = await sendQuery(target, sessionId, query);
      stats.recordResult(result);
    })();

    pending.push(task);

    // Wait for the interval before sending the next request
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }

  // Wait for all in-flight requests to finish
  console.log("\nWaiting for in-flight requests to complete...");
  await Promise.allSettled(pending);

  clearInterval(statsInterval);
  stats.printSummary();
}

runLoadTest().catch((err) => {
  console.error("Load test failed:", err);
  process.exit(1);
});
