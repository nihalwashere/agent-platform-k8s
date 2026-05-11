.PHONY: cluster-up cluster-down build deploy deploy-platform deploy-app undeploy loadtest port-forward help up down

CLUSTER_NAME = agent-platform
REGISTRY_PORT = 5111
IMAGE_NAME = agentic-search
IMAGE_TAG = latest

help: ## Show this help
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | sort | awk 'BEGIN {FS = ":.*?## "}; {printf "\033[36m%-20s\033[0m %s\n", $$1, $$2}'

# --- Cluster ---

cluster-up: ## Create k3d cluster with local registry
	k3d registry create registry.localhost --port $(REGISTRY_PORT) || true
	k3d cluster create $(CLUSTER_NAME) \
		--config platform/cluster/k3d-config.yaml \
		--registry-use k3d-registry.localhost:$(REGISTRY_PORT)
	@echo "Cluster created. Waiting for ready..."
	kubectl wait --for=condition=Ready nodes --all --timeout=60s

cluster-down: ## Delete k3d cluster
	k3d cluster delete $(CLUSTER_NAME)
	k3d registry delete registry.localhost || true

# --- Build ---

build: ## Build and push Docker image to local registry
	docker build -t localhost:$(REGISTRY_PORT)/$(IMAGE_NAME):$(IMAGE_TAG) services/agentic-search/
	docker push localhost:$(REGISTRY_PORT)/$(IMAGE_NAME):$(IMAGE_TAG)

# --- Deploy ---

deploy-platform: ## Deploy observability stack, Redis, SearXNG
	# Jaeger
	kubectl apply -f platform/observability/jaeger/values.yaml
	# OTel Collector
	kubectl apply -f platform/observability/otel/collector-config.yaml
	# Create Grafana dashboards ConfigMap (must exist before Helm install)
	kubectl create configmap grafana-dashboards \
		--from-file=platform/observability/grafana/dashboards/ \
		--dry-run=client -o yaml | kubectl apply -f -
	# Prometheus + Grafana (kube-prometheus-stack)
	helm repo add prometheus-community https://prometheus-community.github.io/helm-charts || true
	helm repo update
	helm upgrade --install kube-prometheus-stack prometheus-community/kube-prometheus-stack \
		-f platform/observability/prometheus/values.yaml \
		--wait --timeout 5m
	# Prometheus Adapter (custom metrics for HPA)
	helm upgrade --install prometheus-adapter prometheus-community/prometheus-adapter \
		-f platform/observability/prometheus/adapter-values.yaml \
		--wait --timeout 2m
	# Redis
	helm repo add bitnami https://charts.bitnami.com/bitnami || true
	helm upgrade --install redis bitnami/redis \
		-f platform/redis/values.yaml \
		--wait --timeout 2m
	# SearXNG
	helm upgrade --install searxng platform/searxng/chart/ \
		--wait --timeout 2m
	@echo "Platform deployed. Waiting for pods..."
	kubectl wait --for=condition=Ready pods --all --timeout=5m || true

deploy-app: ## Deploy agentic-search service (requires ANTHROPIC_API_KEY env var)
	@if [ -z "$(ANTHROPIC_API_KEY)" ]; then \
		echo "ERROR: ANTHROPIC_API_KEY is not set."; \
		echo "Usage: make deploy-app ANTHROPIC_API_KEY=sk-ant-..."; \
		exit 1; \
	fi
	helm upgrade --install agentic-search services/agentic-search/chart/ \
		--set image.repository=k3d-registry.localhost:$(REGISTRY_PORT)/$(IMAGE_NAME) \
		--set image.tag=$(IMAGE_TAG) \
		--set secret.anthropicApiKey=$(ANTHROPIC_API_KEY) \
		--wait --timeout 2m

deploy: deploy-platform build deploy-app ## Deploy everything (requires ANTHROPIC_API_KEY)

undeploy: ## Remove all deployments
	helm uninstall agentic-search || true
	helm uninstall searxng || true
	helm uninstall redis || true
	helm uninstall prometheus-adapter || true
	helm uninstall kube-prometheus-stack || true
	kubectl delete -f platform/observability/jaeger/values.yaml || true
	kubectl delete -f platform/observability/otel/collector-config.yaml || true

# --- Access ---

port-forward: ## Port-forward all services for local access
	@echo "Starting port-forwards..."
	@echo "  Agentic Search API: http://localhost:3000"
	@echo "  Grafana:            http://localhost:30300 (admin/admin)"
	@echo "  Jaeger UI:          http://localhost:30686"
	@echo ""
	kubectl port-forward svc/agentic-search 3000:3000 &
	@echo "Port-forwards active. Press Ctrl+C to stop."
	@wait

# --- Load Test ---

loadtest: ## Run load test against the cluster
	cd loadtest && npm install && npx tsx src/simulate.ts --target http://localhost:3000

# --- Full lifecycle ---

up: cluster-up deploy port-forward ## Full setup: cluster + deploy + port-forward

down: undeploy cluster-down ## Full teardown
