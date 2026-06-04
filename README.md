# AI-Observable eCommerce SRE Stack

A small eCommerce app extended with an observability stack and an AI
investigation service. The backend emits Prometheus metrics and structured logs,
Grafana shows the user journey, Elasticsearch stores `shop-logs-*`, and the AI
observer investigates live signals through tool calls.

## Stack

- Backend: Node 20, Express, TypeScript
- Frontend: React 18, Vite, TypeScript
- Data: MySQL 8.4
- Observability: Prometheus, Grafana, Elasticsearch
- AI service: OpenRouter via the OpenAI-compatible SDK
- Runtime: Docker Compose

## Run

Prerequisites:

- Docker and Docker Compose
- OpenRouter API key for live AI investigations

Start everything:

```bash
OPENROUTER_API_KEY=your_key_here docker compose up --build
```

PowerShell:

```powershell
$env:OPENROUTER_API_KEY = "your_key_here"
docker compose up --build
```

Services:

| Service | URL | Notes |
| --- | --- | --- |
| Frontend | http://localhost:5173 | Shop UI |
| Backend | http://localhost:4000 | API service |
| Prometheus | http://localhost:9090 | Metrics |
| Grafana | http://localhost:3000 | `admin` / `admin` |
| Elasticsearch | http://localhost:9200 | `shop-logs-*` |
| AI observer | http://localhost:8080 | `GET /healthz`, `POST /ask` |

Demo login:

```text
demo@shop.local / demopass
```

Quick checks:

```bash
curl http://localhost:4000/healthz
curl http://localhost:8080/healthz
curl http://localhost:4000/metrics
curl "http://localhost:9090/api/v1/targets"
curl "http://localhost:9200/shop-logs-*/_search?size=1"
```

Generate traffic through the UI: log in, browse products, open related products,
add items to the cart, checkout, then attempt payment.

To make payment failures visible quickly:

```bash
PAYMENT_FAILURE_RATE=0.5 OPENROUTER_API_KEY=your_key_here docker compose up --build
```

If the stack is already running, recreate the backend so it reads the new env
value:

```bash
PAYMENT_FAILURE_RATE=0.5 docker compose up -d --force-recreate backend
docker exec shop-backend printenv PAYMENT_FAILURE_RATE
```

## Dashboard Walkthrough

Open Grafana at http://localhost:3000 and load `Shop User Journey Overview`.
Datasources and dashboards are provisioned automatically.

Use the dashboard in this order:

1. Start with `HTTP p95 Latency by Route` and `Request Rate by Route and Status`
   to find the affected route and status class.
2. Move to the matching journey panel: checkout, payment provider, or related
   products DB latency.
3. Use `Latest Structured Logs` and `Recent Errors and Slow Operations` for
   concrete examples in the same time window.
4. Correlate by `request_id` when a single user journey needs reconstruction.
5. Ask the AI observer the same symptom and compare its returned trace with the
   dashboard evidence.

## Sample AI Run

After setting `PAYMENT_FAILURE_RATE=0.5`, generating checkout/payment traffic,
and asking:

```bash
curl -s http://localhost:8080/ask \
  -H "Content-Type: application/json" \
  -d "{\"question\":\"Why might payment failures be rising in the last 15 minutes?\"}"
```

Captured result from a live run:

- Final insight: payment failures were rising because the mock provider
  `configured_failure_rate` was observed at `0.5`, above the normal `0.08`.
- Evidence: `payment_provider_failures_total` increased, recent
  `payment_provider_result` logs showed `configured_failure_rate: 0.5`, and
  `http_error` logs showed the related `402` declines.
- Model: `google/gemini-3.1-flash-lite`.

Tool trace from that run:

```json
[
  {
    "round": 1,
    "tool": "query_prometheus_range",
    "args": {
      "window": "15m",
      "promql": "sum(rate(payment_provider_failures_total[5m])) by (provider)"
    },
    "ok": true
  },
  {
    "round": 2,
    "tool": "search_logs",
    "args": {
      "since": "15m"
    },
    "ok": true
  }
]
```

The AI response also returns `answer`, `trace`, `rounds`, and `model`, so the
investigation path is visible instead of hidden behind a single summary.

## Deliverables

- `initial.md`: bootstrap prompt.
- `docs/observability/guidelines.md`: conventions and AI investigation guidance.
- `docs/observability/metric-catalog.md`: metric and log field contract.
- `ai-log.md`: prompts/model choices, tools, build-time AI usage, manual fixes,
  and tradeoffs.
- `docker-compose.yml`: one-command app, observability stack, and AI service.

## Layout

```text
.
|-- docker-compose.yml
|-- initial.md
|-- ai-log.md
|-- backend/
|-- frontend/
|-- ai-observer/
|-- observability/
|   |-- prometheus/
|   |-- grafana/
|   `-- elasticsearch/
`-- docs/
    `-- observability/
        |-- guidelines.md
        `-- metric-catalog.md
```
