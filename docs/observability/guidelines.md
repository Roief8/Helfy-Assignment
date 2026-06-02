# Observability Guidelines and Capabilities

This file is the operating guide for humans and the AI observer. The metric catalog defines what exists; this file defines how to add, query, display, and investigate those signals.

## Source of Truth Rules

- The running backend, Prometheus metrics, Elasticsearch log fields, Grafana dashboard JSON, metric catalog, and AI observer prompt must agree.
- If a metric name, label, log event, or log field changes, update `metric-catalog.md`, dashboard JSON, Elasticsearch mappings when needed, and the AI service context in the same change.
- Do not add dashboard panels or AI prompt examples that use undocumented metrics or log fields.
- Do not document metrics that are not actually exposed at `/metrics`.
- Do not document log fields that are not emitted or searchable in `shop-logs-*`.

## Metric Naming Rules

- Use Prometheus base units in metric names:
  - seconds: `_seconds`
  - counters: `_total`
  - bytes: `_bytes`
- Use histograms for latency and duration.
- Use counters for failures, events, and completed actions.
- Use gauges only for current state that can rise and fall.
- Keep labels low-cardinality. Good labels: `route`, `method`, `status_code`, `error_code`, `provider`, `status`, `query`.
- Never use raw IDs, emails, full URLs, search strings, request IDs, or product names as metric labels.
- Route labels must be normalized paths such as `/api/products/:id/related`, not `/api/products/123/related`.
- Label values must be bounded and predictable. If the set can grow with users or data, it does not belong in a metric label.

## Required Custom Metrics

These metrics must remain exposed in Prometheus and documented in `metric-catalog.md`:

| Metric | Type | Required labels | Purpose |
|--------|------|-----------------|---------|
| `http_request_duration_seconds` | histogram | `method`, `route`, `status_code` | Backend request latency by normalized route and status class. |
| `checkout_duration_seconds` | histogram | `status`, `error_code` | Checkout conversion latency and failure separation. |
| `checkout_errors_total` | counter | `error_code` | Checkout failures by actionable reason. |
| `payment_provider_duration_seconds` | histogram | `provider`, `status` | Mock provider latency isolated from checkout and HTTP handling. |
| `payment_provider_failures_total` | counter | `provider` | Mock provider declines by provider. |
| `db_query_duration_seconds` | histogram | `query` | Database latency by bounded logical query name. |

Default Node/process metrics may be exposed with the `shop_` prefix. They are useful for host/process context, but the primary AI investigation contract is the custom metric set above.

## Required Log Shape

Every structured log line must be valid JSON and searchable in Elasticsearch under `shop-logs-*`.

Required base fields:

| Field | Requirement |
|-------|-------------|
| `@timestamp` | ISO timestamp used by Elasticsearch and Grafana time filters. |
| `ts` | Same instant as `@timestamp`, retained for plain log scanning. |
| `service` | Stable service name, for example `backend`. |
| `level` | `info`, `warn`, or `error`. |
| `event` | Low-cardinality event name. |

Required request-scoped fields when available:

| Field | Requirement |
|-------|-------------|
| `request_id` | Correlates HTTP logs, domain logs, slow-query logs, and failures. |
| `method` | HTTP method. |
| `route` | Normalized route label. |
| `path` | Raw request path when useful for debugging. |
| `status_code` | HTTP response status code. |
| `latency_ms` | Duration in milliseconds for timed events. |
| `user_id` | Numeric user id when authenticated. |

Required failure fields:

| Field | Requirement |
|-------|-------------|
| `error_code` | Stable, searchable error reason such as `empty_cart` or `payment_declined`. |
| `error_message` | Human-readable detail. Do not rely on this for grouping. |

Required domain fields when applicable:

| Field | Applies to |
|-------|------------|
| `cart_id` | Cart actions and checkout. |
| `order_id` | Checkout, payment, and order lookup. |
| `product_id` | Product and related-product diagnostics. |
| `item_count` | Checkout/cart summaries. |
| `total_quantity` | Checkout/cart summaries. |
| `quantity` | Cart item actions. |
| `total_cents` | Checkout totals. |
| `amount_cents` | Payment amounts. |
| `provider` | Payment provider logs. |
| `status` | Domain status such as `success`, `failed`, `paid`, or query status. |
| `latency_ms` | Payment provider and slow-query timing. |
| `query` | Logical DB query name. |
| `threshold_ms` | Slow-query threshold used when the log was emitted. |
| `rows` | Row count returned by a DB query when available. |

## Required Log Events

These event names are part of the searchable contract:

| Event | Level | Diagnostic use |
|-------|-------|----------------|
| `backend_started` | `info` | Confirms backend booted with expected port. |
| `http_request` | `info` | Request volume, route latency, and status correlation. |
| `http_error` | `warn` or `error` | HTTP failure diagnosis by route, status, and error code. |
| `auth_failure` | `warn` | Auth workflow failures and invalid session patterns. |
| `user_signup` | `info` | Account creation traffic. |
| `user_login` | `info` | Login traffic. |
| `user_logout` | `info` | Logout traffic. |
| `cart_item_added` | `info` | Cart mutation traffic and quantities. |
| `cart_item_removed` | `info` | Cart removal traffic. |
| `checkout_completed` | `info` | Successful conversion event with order and total details. |
| `checkout_failed` | `warn` | Checkout failure reason before the generic HTTP error. |
| `payment_provider_result` | `info` or `warn` | Provider latency, status, amount, and configured failure rate. |
| `slow_query` | `warn` | DB query outlier with query name, route, latency, and threshold. |
| `mysql_connection_retry` | `warn` | Startup dependency issue. |
| `elasticsearch_log_ship_failed` | `warn` | Log pipeline failure. |
| `seed_products_created` | `info` | Seed data setup. |
| `seed_products_skipped` | `info` | Existing seed data detected. |
| `seed_demo_user_created` | `info` | Demo user setup. |
| `seed_demo_user_skipped` | `info` | Existing demo user detected. |

## Error-Surfacing Rules

- User-facing HTTP errors must also produce searchable logs with `event="http_error"`.
- Domain failures should produce a specific domain log before the generic HTTP error when the domain context matters. Example: checkout failures should emit `checkout_failed`.
- Payment provider declines should emit `payment_provider_result` with `status="failed"` before returning `payment_declined`.
- Slow DB symptoms should surface both as `db_query_duration_seconds` observations and `slow_query` logs when they cross the configured threshold.
- Log pipeline failures must be written to stderr as structured JSON so missing Elasticsearch delivery is visible.
- Never group failures by `error_message`; group by `error_code`, `event`, `route`, `provider`, `query`, or `status`.

## How to Add a Metric

1. Decide what question the metric answers. If it does not support a concrete investigation, do not add it.
2. Pick the metric type:
   - Histogram for latency or duration.
   - Counter for events or failures.
   - Gauge for current state.
3. Name it with base units and Prometheus conventions.
4. Choose only low-cardinality labels.
5. Define the metric in `backend/src/metrics.ts`.
6. Observe or increment it at the narrowest useful boundary in route or dependency code.
7. Confirm it appears at `GET /metrics`.
8. Add it to `docs/observability/metric-catalog.md` with description, why it matters, normal behavior, and diagnostic interpretation.
9. Add or update a Grafana panel if the metric belongs on the main dashboard.
10. Add an AI investigation pattern if the metric changes the triage flow.

## How to Emit a Searchable Log

1. Use `logStructured(level, event, fields)`.
2. Use a stable, low-cardinality `event` name.
3. Include `request_id` for request-scoped events.
4. Include normalized `route` for route-scoped events.
5. Include `latency_ms` for timed work.
6. Include `error_code` for failures.
7. Include domain identifiers only as log fields, not metric labels.
8. Update `observability/elasticsearch/shop-logs-index-template.json` if a new field needs a specific type.
9. Add the event or field to `metric-catalog.md` if the AI is expected to use it.
10. Add a Grafana logs panel query only after the field/event is documented.

Example slow-query log:

```json
{
  "@timestamp": "2026-06-02T18:00:00.000Z",
  "ts": "2026-06-02T18:00:00.000Z",
  "service": "backend",
  "level": "warn",
  "event": "slow_query",
  "request_id": "example-request-id",
  "method": "GET",
  "route": "/api/products/:id/related",
  "query": "product_related",
  "latency_ms": 812.3,
  "threshold_ms": 250,
  "product_id": "42",
  "status": "success",
  "rows": 5
}
```

## How to Add a Grafana Panel

1. Add or edit JSON under `observability/grafana/dashboards/`.
2. Use provisioned datasources:
   - Prometheus datasource UID: `prometheus`
   - Elasticsearch datasource UID: `elasticsearch`
3. Use only cataloged metrics or log fields.
4. Give each panel a diagnostic title, not a generic title. Example: `Payment Provider p95 Latency`, not `Latency`.
5. Add a panel description that explains what a rise or drop means.
6. Use p95 for user-impacting latency panels unless there is a specific reason to use p50 or max.
7. Use `rate(...[5m])` for counters in dashboard panels.
8. For histogram p95, aggregate by `le` plus the diagnostic dimension.
9. Keep related panels close together: user journey, checkout, payment, database, logs.
10. Update the dashboard mapping in `metric-catalog.md`.

## PromQL Patterns

HTTP p95 latency by route:

```promql
histogram_quantile(0.95, sum(rate(http_request_duration_seconds_bucket[5m])) by (le, route))
```

HTTP request rate by route and status:

```promql
sum(rate(http_request_duration_seconds_count[5m])) by (route, status_code)
```

5xx rate by route:

```promql
sum(rate(http_request_duration_seconds_count{status_code=~"5.."}[5m])) by (route)
```

4xx rate by route:

```promql
sum(rate(http_request_duration_seconds_count{status_code=~"4.."}[5m])) by (route)
```

Checkout p95 by result:

```promql
histogram_quantile(0.95, sum(rate(checkout_duration_seconds_bucket[5m])) by (le, status, error_code))
```

Checkout errors by code:

```promql
sum(rate(checkout_errors_total[5m])) by (error_code)
```

Payment provider p95 by provider and result:

```promql
histogram_quantile(0.95, sum(rate(payment_provider_duration_seconds_bucket[5m])) by (le, provider, status))
```

Payment provider failure rate:

```promql
sum(rate(payment_provider_failures_total[5m])) by (provider)
```

Related-products DB p95:

```promql
histogram_quantile(0.95, sum(rate(db_query_duration_seconds_bucket{query="product_related"}[5m])) by (le))
```

DB p95 by logical query:

```promql
histogram_quantile(0.95, sum(rate(db_query_duration_seconds_bucket[5m])) by (le, query))
```

Compare route p95 with DB p95:

```promql
histogram_quantile(0.95, sum(rate(http_request_duration_seconds_bucket{route="/api/products/:id/related"}[5m])) by (le))
```

```promql
histogram_quantile(0.95, sum(rate(db_query_duration_seconds_bucket{query="product_related"}[5m])) by (le))
```

## Elasticsearch Search Patterns

Recent HTTP errors:

```text
event:http_error
```

Checkout failures:

```text
event:checkout_failed
```

Payment provider failures:

```text
event:payment_provider_result AND status:failed
```

Slow related-product queries:

```text
event:slow_query AND query:product_related AND route:"/api/products/:id/related"
```

Log pipeline failures:

```text
event:elasticsearch_log_ship_failed
```

Correlate a single request:

```text
request_id:"<request-id>"
```

## Investigation Loop

Use this sequence for AI and human investigations:

1. Symptom - restate the reported problem and timeframe.
2. Metric - query the broadest relevant Prometheus metric first.
3. Narrow - split by route, status, provider, query, or error code.
4. Log - search structured logs for events in the same timeframe.
5. Hypothesis - make one concrete claim that explains both metric and log evidence.
6. Confirm - run one narrower metric query or log search that would support or falsify the claim.
7. Answer - state likely cause, evidence, confidence, and next action.

Do not skip from symptom to conclusion. Every final answer should mention the metric or log evidence used.

## Symptom Playbooks

### Checkout Latency Is High

1. Query checkout p95:

```promql
histogram_quantile(0.95, sum(rate(checkout_duration_seconds_bucket[5m])) by (le, status, error_code))
```

2. Compare backend route p95 for `/api/checkout`.
3. Check checkout errors:

```promql
sum(rate(checkout_errors_total[5m])) by (error_code)
```

4. Search logs:

```text
event:checkout_failed OR event:checkout_completed OR event:http_error
```

5. If checkout latency rises but payment provider latency is flat, focus on cart/order DB work.
6. If checkout errors rise with `empty_cart` or `insufficient_stock`, treat it as business/workflow pressure before infrastructure.

### Payment Failures Are Rising

1. Query provider failure rate:

```promql
sum(rate(payment_provider_failures_total[5m])) by (provider)
```

2. Query provider p95:

```promql
histogram_quantile(0.95, sum(rate(payment_provider_duration_seconds_bucket[5m])) by (le, provider, status))
```

3. Search failed provider logs:

```text
event:payment_provider_result AND status:failed
```

4. Compare observed failure rate with `configured_failure_rate` in logs.
5. If failures rise while latency stays normal, suspect configured failure rate or provider decline behavior.
6. If latency and failures rise together, suspect provider degradation.

### Product Related Route Is Slow

1. Query route p95:

```promql
histogram_quantile(0.95, sum(rate(http_request_duration_seconds_bucket{route="/api/products/:id/related"}[5m])) by (le))
```

2. Query DB p95:

```promql
histogram_quantile(0.95, sum(rate(db_query_duration_seconds_bucket{query="product_related"}[5m])) by (le))
```

3. Search slow-query logs:

```text
event:slow_query AND query:product_related
```

4. If DB p95 matches route p95, the unindexed self-join is the likely bottleneck.
5. If route p95 is high but DB p95 is flat, inspect HTTP errors, app process metrics, or another route dependency.

### HTTP Errors Are Rising

1. Query 5xx and 4xx rates by route:

```promql
sum(rate(http_request_duration_seconds_count{status_code=~"5.."}[5m])) by (route)
```

```promql
sum(rate(http_request_duration_seconds_count{status_code=~"4.."}[5m])) by (route)
```

2. Search `http_error` logs for the top route:

```text
event:http_error AND route:"<route>"
```

3. Group by `error_code`, not `error_message`.
4. If errors are 4xx with stable latency, suspect user workflow or validation.
5. If errors are 5xx with high latency, suspect backend dependency or code path failure.

## AI Observer Tool Use

The AI observer should prefer tools in this order:

1. `get_metric_catalog` and `get_guidelines` when it needs the contract.
2. `query_prometheus` for instant/current questions.
3. `query_prometheus_range` for trends over a timeframe.
4. `search_logs` for concrete event examples.
5. `aggregate_logs` for counts by event, route, error code, provider, status, or query.
6. `get_backend_health` only to confirm service availability.

The AI observer must not invent metrics, labels, log fields, or dashboard names. If a requested signal is absent from the catalog, it should say the signal is unavailable and suggest the closest cataloged signal.

## Final Answer Standard for Investigations

Every AI investigation answer should include:

- Likely cause.
- Evidence from at least one metric query or log search.
- Relevant timeframe.
- Confidence level.
- Next action.

The answer should avoid unsupported certainty. If evidence is missing, state what is missing and which metric or log would close the gap.
