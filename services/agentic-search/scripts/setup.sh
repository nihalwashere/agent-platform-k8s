#!/bin/bash

# Agentic Search Platform - Infrastructure Setup Script
# This script starts Docker services and verifies they're running

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
DOCKER_DIR="$PROJECT_DIR/docker"

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

echo_info() {
    echo -e "${GREEN}[INFO]${NC} $1"
}

echo_warn() {
    echo -e "${YELLOW}[WARN]${NC} $1"
}

echo_error() {
    echo -e "${RED}[ERROR]${NC} $1"
}

# Check if Docker is running
check_docker() {
    echo_info "Checking Docker..."
    if ! command -v docker &> /dev/null; then
        echo_error "Docker is not installed. Please install Docker first."
        exit 1
    fi

    if ! docker info &> /dev/null; then
        echo_error "Docker daemon is not running. Please start Docker."
        exit 1
    fi

    echo_info "Docker is running."
}

# Start services
start_services() {
    echo_info "Starting Docker services..."
    cd "$DOCKER_DIR"
    docker compose up -d

    echo_info "Waiting for services to be healthy..."
    sleep 5
}

# Wait for a service to be healthy
wait_for_service() {
    local service=$1
    local url=$2
    local max_attempts=30
    local attempt=1

    echo_info "Waiting for $service to be ready..."

    while [ $attempt -le $max_attempts ]; do
        if curl -s "$url" > /dev/null 2>&1; then
            echo_info "$service is ready!"
            return 0
        fi
        echo_warn "Attempt $attempt/$max_attempts - $service not ready yet..."
        sleep 2
        attempt=$((attempt + 1))
    done

    echo_error "$service failed to start after $max_attempts attempts"
    return 1
}

# Test SearXNG JSON API
test_searxng() {
    echo_info "Testing SearXNG JSON API..."

    local response
    response=$(curl -s "http://localhost:8080/search?q=test&format=json" 2>&1)

    if echo "$response" | grep -q '"results"'; then
        echo_info "SearXNG JSON API is working!"
        local result_count
        result_count=$(echo "$response" | grep -o '"url"' | wc -l)
        echo_info "Test query returned $result_count results"
        return 0
    else
        echo_error "SearXNG JSON API test failed"
        echo_error "Response: $response"
        return 1
    fi
}

# Test Redis
test_redis() {
    echo_info "Testing Redis connection..."

    local response
    response=$(docker exec agentic-redis redis-cli ping 2>&1)

    if [ "$response" = "PONG" ]; then
        echo_info "Redis is responding!"
        return 0
    else
        echo_error "Redis test failed: $response"
        return 1
    fi
}

# Main
main() {
    echo ""
    echo "========================================="
    echo "  Agentic Search - Infrastructure Setup"
    echo "========================================="
    echo ""

    check_docker
    start_services

    # Wait for services
    wait_for_service "SearXNG" "http://localhost:8080"
    wait_for_service "Redis" "http://localhost:6379" || true  # Redis doesn't have HTTP

    echo ""
    echo_info "Running service tests..."
    echo ""

    # Test services
    test_searxng
    test_redis

    echo ""
    echo "========================================="
    echo -e "  ${GREEN}Setup Complete!${NC}"
    echo "========================================="
    echo ""
    echo "Services running:"
    echo "  - SearXNG: http://localhost:8080"
    echo "  - Redis:   redis://localhost:6379"
    echo ""
    echo "To stop services:"
    echo "  cd docker && docker compose down"
    echo ""
}

main "$@"
