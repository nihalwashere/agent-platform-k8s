# Agent Platform with Kubernetes Primitives

A demo platform for deploying AI agent services on Kubernetes, built for [PlatformCon 2026](https://platformcon.com). It wraps an existing [agentic search service](https://github.com/nihalwashere/agentic-search) with a full Kubernetes platform layer — deployment, custom-metric autoscaling, distributed tracing, and observability dashboards.

## Architecture

```
                      ┌──────────────────────────────────────────────────┐
                      │                 K3d Cluster                      │
                      │                                                  │
  Load Test ────────▶ │  ┌──────────────────────┐    ┌────────────┐     │
                      │  │   agentic-search      │───▶│  SearXNG   │     │
                      │  │   (2-10 pods, HPA)    │    └────────────┘     │
                      │  │                       │───▶│   Redis    │     │
                      │  └───────────┬───────────┘    └────────────┘     │
                      │              │                                    │
                      │        /metrics    OTel traces                    │
                      │           │              │                        │
                      │    ┌──────▼──────┐ ┌─────▼──────────┐           │
                      │    │ Prometheus  │ │ OTel Collector  │           │
                      │    └──────┬──────┘ └─────┬──────────┘           │
                      │           │              │                        │
                      │    ┌──────▼──────┐ ┌─────▼──────────┐           │
                      │    │   Grafana   │ │     Jaeger     │           │
                      │    └─────────────┘ └────────────────┘           │
                      └──────────────────────────────────────────────────┘
                                              │
                            Claude API (external) ◀── 3-15 calls/request
```

The agentic search service performs iterative AI-powered web search:

```
Plan (Claude) → Search (SearXNG) → Evaluate (Claude) → [loop if needed] → Synthesize (Claude)
```

Each request takes 10-45 seconds and involves 3-15 external API calls — making it a perfect case study for platform engineering challenges around scaling, observability, and graceful shutdown.

## Prerequisites

- [Docker](https://docs.docker.com/get-docker/)
- [k3d](https://k3d.io/) (v5+)
- [kubectl](https://kubernetes.io/docs/tasks/tools/)
- [Helm](https://helm.sh/docs/intro/install/) (v3+)
- [Node.js](https://nodejs.org/) (v22+)
- An [Anthropic API key](https://console.anthropic.com/)

## Quick Start

```bash
# 1. Create the cluster
make cluster-up

# 2. Deploy everything (platform + app)
make deploy ANTHROPIC_API_KEY=sk-ant-...

# 3. Access services
make port-forward
```

Services will be available at:
- **Agentic Search API**: http://localhost:3000
- **Grafana**: http://localhost:30300 (admin/admin)
- **Jaeger UI**: http://localhost:30686

## Testing It

```bash
# Create a session
curl -s -X POST http://localhost:3000/sessions | jq

# Search (replace SESSION_ID with the id from above)
curl -s -X POST http://localhost:3000/sessions/SESSION_ID/search \
  -H 'Content-Type: application/json' \
  -d '{"query": "What is Kubernetes?"}' | jq

# Check metrics
curl -s http://localhost:3000/metrics | head -20
```

After a search completes:
- Open **Jaeger** at http://localhost:30686 → Find traces for `agentic-search` → See the full span tree: `agent.search` → `agent.plan` → `agent.iteration.0` → `searxng.search` / `claude.api_call` → `agent.synthesize`
- Open **Grafana** at http://localhost:30300 → Navigate to the "Agent Platform" folder → See live metrics in all three dashboards

## Running the Load Test

```bash
make loadtest
```

The default profile sends traffic in three phases:
1. **Steady** (2 req/s for 120s) — baseline
2. **Spike** (10 req/s for 60s) — triggers autoscaling
3. **Cooldown** (2 req/s for 60s) — watch pods scale down

Watch the **Platform Scaling** dashboard in Grafana to see the HPA respond to the spike.

## Key Platform Decisions

### Why Custom Metrics HPA (not CPU)?

Agent workloads are **I/O-bound**, not CPU-bound. Each request spends most of its time waiting on Claude API and SearXNG responses. CPU utilization stays low even when the service is saturated. Scaling on `agentic_search_active_requests` (in-flight requests per pod) directly measures actual load.

### Why 75-Second Termination Grace Period?

Agent requests take 10-45 seconds. During a rolling update or scale-down, Kubernetes sends SIGTERM and waits `terminationGracePeriodSeconds` before force-killing. The 75s grace period (plus a 5s preStop hook delay) ensures in-flight requests complete before the pod is removed.

### Why `maxUnavailable: 0` in the Rolling Update Strategy?

With long-running requests and a small number of pods, removing even one pod during a rollout could drop in-flight requests. `maxUnavailable: 0` ensures a new pod is ready before any old pod is terminated.

### Why a Pod Disruption Budget?

The PDB (`minAvailable: 1`) prevents voluntary disruptions (like node drains or cluster upgrades) from killing all pods simultaneously, ensuring at least one pod is always available to serve requests.

## Project Structure

```
agent-platform-k8s/
├── Makefile                          # One-command orchestration
├── README.md
├── services/
│   └── agentic-search/
│       ├── src/                      # App code + OTel instrumentation
│       ├── Dockerfile                # Multi-stage production build
│       └── chart/                    # Helm chart (deployment, HPA, PDB)
├── platform/
│   ├── cluster/                      # K3d cluster config
│   ├── searxng/                      # SearXNG Helm chart
│   ├── redis/                        # Bitnami Redis values
│   └── observability/
│       ├── otel/                     # OpenTelemetry Collector
│       ├── jaeger/                   # Jaeger all-in-one
│       ├── prometheus/               # kube-prometheus-stack + adapter
│       └── grafana/dashboards/       # 3 pre-built dashboards
├── loadtest/                         # Load test script
└── .github/workflows/               # CI pipeline
```

## Teardown

```bash
make down
```

## License

MIT
