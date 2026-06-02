# Bootstrap Prompt: AI-Focused SRE Stack

You are working in a fresh copy of the `sre-store` eCommerce app. Your task is to turn the starter app into an AI-observable SRE stack: instrument the backend, provision Prometheus/Grafana/Elasticsearch, and stand up an AI investigation service that can reason over the live metrics and logs.

## Source of Truth

Use these documents as the contract for all generated work:

- `docs/observability/guidelines.md` - conventions, procedures, required log shape, PromQL patterns, dashboard rules, and the investigation loop.
- `docs/observability/metric-catalog.md` - every metric and log field the AI service is allowed to rely on, including normal behavior and diagnostic meaning.

The running system, Grafana dashboards, metric catalog, guidelines, and AI service runtime context must agree. If you add, remove, or rename a metric, label, log event, or log field, update all affected places in the same change.

## Application Surface

The app is a small shop with this user journey:

1. Browse products.
2. Add items to cart.
3. Checkout, which creates an order and decrements stock.
4. Pay the order through a mock payment provider.

Important endpoints:

- `GET /healthz` - backend health check.
- `GET /metrics` - Prometheus scrape endpoint to add.
- `POST /api/auth/signup`
- `POST /api/auth/login`
- `GET /api/products`
- `GET /api/products/:id`
- `GET /api/products/:id/related` - intentionally slow related-products query.
- `GET /api/cart`
- `POST /api/cart/items`
- `DELETE /api/cart/items/:productId`
- `POST /api/checkout`
- `GET /api/checkout/:orderId`
- `POST /api/payment`

Expected local service URLs after Docker Compose:

- Frontend: `http://localhost:5173`
- Backend: `http://localhost:4000`
- Prometheus: `http://localhost:9090`
- Grafana: `http://localhost:3000`
- Elasticsearch: `http://localhost:9200`
- AI observer: `http://localhost:8080`

## Required Stack

Implement or verify these services in `docker-compose.yml`:

- `mysql` for app data.
- `backend` on port `4000`.
- `frontend` on port `5173`.
- `prometheus` scraping `backend:4000/metrics`.
- `elasticsearch` for structured logs.
- `grafana` with provisioned Prometheus and Elasticsearch datasources.
- `ai-observer` exposing `POST /ask` and using Prometheus plus Elasticsearch as tools.

Use provisioned files, not manual Grafana clicks:

- Prometheus config: `observability/prometheus/prometheus.yml`
- Grafana datasources: `observability/grafana/provisioning/datasources/`
- Grafana dashboard provider: `observability/grafana/provisioning/dashboards/dashboards.yml`
- Grafana dashboard JSON: `observability/grafana/dashboards/`
- Elasticsearch index template: `observability/elasticsearch/shop-logs-index-template.json`

## Backend Instrumentation Requirements

Expose Prometheus metrics at `GET /metrics`. Follow the naming, label, and unit rules in `docs/observability/guidelines.md`.

Required custom metrics:

- `http_request_duration_seconds`
- `checkout_duration_seconds`
- `checkout_errors_total`
- `payment_provider_duration_seconds`
- `payment_provider_failures_total`
- `db_query_duration_seconds`

Each metric must be documented in `docs/observability/metric-catalog.md`, displayed or intentionally referenced in Grafana, and queryable by the AI service.

Emit structured JSON logs with these required base fields:

- `@timestamp`
- `ts`
- `service`
- `level`
- `event`
- `request_id` when request-scoped
- `route` when route-scoped
- `status_code` for HTTP events
- `latency_ms` for timed events
- `error_code` and `error_message` for failures

Logs must be searchable in Elasticsearch under `shop-logs-*`. Add or update the Elasticsearch index template whenever a new important field is introduced.

## Grafana Requirements

Create a provisioned dashboard named `Shop User Journey Overview`.

The dashboard must include panels for:

- HTTP p95 latency by route.
- Request rate by route and status.
- Checkout p95 latency.
- Checkout errors by code.
- Payment provider p95 latency.
- Payment provider failures.
- Related-products DB p95 latency.
- Latest structured logs.
- Recent error/slow-query/payment-failure logs.

Dashboard panels must use only metrics and log fields documented in the metric catalog.

## AI Observer Requirements

Build an AI service in `ai-observer/`.

It must expose:

- `GET /healthz`
- `POST /ask`

`POST /ask` accepts:

```json
{
  "question": "Why did checkout latency rise in the last 15 minutes?"
}
```

It returns a concise investigation result and a trace of tool calls:

```json
{
  "answer": "The likely cause is ...",
  "trace": [
    {
      "round": 1,
      "tool": "query_prometheus",
      "args": {
        "query": "..."
      }
    }
  ]
}
```

The AI runtime must load the exact same `docs/observability/guidelines.md` and `docs/observability/metric-catalog.md` that humans and dashboards use. Mount those files into the AI service container and include them in the system prompt.

Provide tools the model can call:

- `get_metric_catalog`
- `get_guidelines`
- `query_prometheus`
- `query_prometheus_range`
- `search_logs`
- `aggregate_logs`
- `get_backend_health`

The agent loop must:

1. Receive the user question.
2. Build a system prompt from the catalog, guidelines, and current time.
3. Let the model call tools.
4. Execute those tool calls against real Prometheus, Elasticsearch, and backend health endpoints.
5. Return a final answer plus a tool-call trace.
6. Stop after a bounded number of rounds.

Use OpenRouter through the OpenAI-compatible SDK. The key comes from `OPENROUTER_API_KEY`; do not hardcode secrets.

## Investigation Behavior

The AI should not guess from dashboards alone. It must follow this loop:

1. Symptom - restate the symptom and timeframe.
2. Metric - query a relevant Prometheus metric.
3. Log - search related structured logs.
4. Hypothesis - make one concrete claim.
5. Confirm - query one narrower metric or log search that would support or falsify the claim.
6. Answer - state likely cause, evidence, and next action.

For checkout symptoms, compare checkout latency, payment provider latency, checkout error rate, and HTTP latency. For related-products symptoms, compare route p95 with `db_query_duration_seconds{query="product_related"}` and slow-query logs. For payment symptoms, compare provider latency and provider failure counters with `payment_provider_result` logs.

## Verification

After implementation:

1. Run backend and AI observer type checks.
2. Run `docker compose up --build`.
3. Confirm `http://localhost:4000/metrics` exposes all catalog metrics.
4. Confirm Prometheus target `shop-backend` is up.
5. Confirm Grafana loads the provisioned dashboard and datasources.
6. Generate sample traffic through the shop user journey.
7. Confirm Elasticsearch contains `shop-logs-*` documents.
8. Ask the AI observer a real question:

```bash
curl -s http://localhost:8080/ask \
  -H "Content-Type: application/json" \
  -d "{\"question\":\"Why might payment failures be rising in the last 15 minutes?\"}"
```

The response must include real tool-call trace entries and must cite evidence from Prometheus and/or Elasticsearch.

## Quality Bar

- Keep labels low-cardinality.
- Use base units in metric names.
- Use histogram buckets suitable for local app latency.
- Keep logs JSON-line formatted and searchable.
- Do not introduce dashboard panels that depend on undocumented metrics.
- Do not introduce catalog entries that are not exposed by Prometheus or searchable in logs.
- Prefer small, direct code paths over generic abstractions.
- Update docs and runtime code together.
