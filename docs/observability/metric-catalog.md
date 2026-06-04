# Metric and Log Catalog

This catalog is the contract between the running system, Grafana dashboards, and the AI investigation tools. Every custom metric below must be exposed by Prometheus at `/metrics`. Every log event and field below must be searchable in Elasticsearch under `shop-logs-*`.

## Prometheus Metrics

### `http_request_duration_seconds`

- Type: histogram
- Labels: `method`, `route`, `status_code`
- Description: Backend HTTP request latency by method, normalized route, and response status.
- Why it matters: This is the first user-impact signal. It identifies which route is slow and whether the slowness correlates with success, client errors, or server errors.
- Normal: Local product, cart, auth, checkout, and order routes should usually be below a few hundred milliseconds. `/api/payment` includes the mock provider delay and is expected to be slower.
- Change implies: A p95 rise on one route points to that handler or its dependency. A p95 rise across most routes points to shared backend, MySQL, container, or host pressure. A rise only on 4xx/5xx series means failure handling or validation may be the visible symptom.
- AI use: Start here for broad "site is slow", "checkout is slow", or "errors are rising" questions.
- PromQL:

```promql
histogram_quantile(0.95, sum(rate(http_request_duration_seconds_bucket[5m])) by (le, route))
```

### `checkout_duration_seconds`

- Type: histogram
- Labels: `status`, `error_code`
- Description: Checkout operation latency, including cart lookup, stock checks, order creation, stock decrement, and cart clearing.
- Why it matters: Checkout is the conversion step. It separates successful checkout latency from business or validation failures.
- Normal: Successful local checkout should usually be fast and recorded with `status="success"` and `error_code="none"`.
- Change implies: Higher success p95 suggests DB or transaction pressure. Higher error p95 plus `empty_cart` or `insufficient_stock` suggests workflow or inventory contention. Higher error p95 plus `internal_error` suggests backend failure.
- AI use: Compare with HTTP route latency and checkout failure logs before blaming payment. Payment happens after checkout in this app.
- PromQL:

```promql
histogram_quantile(0.95, sum(rate(checkout_duration_seconds_bucket[5m])) by (le, status, error_code))
```

### `checkout_errors_total`

- Type: counter
- Labels: `error_code`
- Description: Checkout failure count by stable business or system error code.
- Why it matters: It distinguishes expected business failures from infrastructure or code failures.
- Normal: Low or zero during scripted happy-path traffic. Occasional `empty_cart` or `insufficient_stock` can happen during manual testing.
- Change implies: `empty_cart` points to users attempting checkout without cart contents. `insufficient_stock` points to inventory contention or stale cart state. `internal_error` points to backend or dependency failure.
- AI use: Use this after checkout latency or HTTP error symptoms to identify the failure mode.
- PromQL:

```promql
sum(rate(checkout_errors_total[5m])) by (error_code)
```

### `payment_provider_duration_seconds`

- Type: histogram
- Labels: `provider`, `status`
- Description: Mock payment provider latency by provider and provider result.
- Why it matters: It isolates external-provider-like time from the rest of backend request handling.
- Normal: With default config, the mock provider sleeps roughly 120ms to 450ms. p95 should be near the upper end of that range under enough traffic.
- Change implies: If payment provider p95 rises while checkout latency stays flat, the provider path is degrading independently of checkout. If only `status="failed"` is slow, failed provider responses are taking longer than successful ones.
- AI use: Use for payment latency and payment failure investigations, not checkout investigations unless the symptom involves `/api/payment`.
- PromQL:

```promql
histogram_quantile(0.95, sum(rate(payment_provider_duration_seconds_bucket[5m])) by (le, provider, status))
```

### `payment_provider_failures_total`

- Type: counter
- Labels: `provider`
- Description: Mock payment provider decline count by provider.
- Why it matters: It surfaces payment declines separately from HTTP status codes and checkout errors.
- Normal: Over enough attempts, failures should be near `PAYMENT_FAILURE_RATE`, default `0.08`.
- Change implies: A sharp rise usually means `PAYMENT_FAILURE_RATE` changed or the mock provider behavior is producing more declines. If latency rises too, treat it as provider degradation. If latency stays normal, treat it as failure-rate/config behavior first.
- AI use: Pair with `payment_provider_result` logs to compare observed failures with `configured_failure_rate`.
- PromQL:

```promql
sum(rate(payment_provider_failures_total[5m])) by (provider)
```

### `db_query_duration_seconds`

- Type: histogram
- Labels: `query`
- Description: Database query latency by bounded logical query name.
- Why it matters: It separates DB time from whole-request time and makes the intentionally slow related-products query visible.
- Normal: Most local queries should be low single-digit milliseconds on seed data. `query="product_related"` can exceed that as `order_items` volume grows because it performs an unindexed self-join.
- Change implies: A p95 rise for `query="product_related"` while other routes are stable points to `GET /api/products/:id/related` database work. A rise across many query names would point to broader MySQL pressure.
- AI use: Use when product-related route latency rises or `slow_query` logs appear.
- PromQL:

```promql
histogram_quantile(0.95, sum(rate(db_query_duration_seconds_bucket{query="product_related"}[5m])) by (le))
```

## Derived Prometheus Series

Histograms expose `_bucket`, `_count`, and `_sum` series. These are not separate features; they are derived from the cataloged histogram metrics.

| Series | Use |
|--------|-----|
| `http_request_duration_seconds_bucket` | HTTP p95 and route latency panels. |
| `http_request_duration_seconds_count` | Request rate and status-rate panels. |
| `http_request_duration_seconds_sum` | Average request latency when divided by count. |
| `checkout_duration_seconds_bucket` | Checkout p95 panels. |
| `checkout_duration_seconds_count` | Checkout attempt rate by status/error. |
| `payment_provider_duration_seconds_bucket` | Provider p95 panels. |
| `payment_provider_duration_seconds_count` | Provider attempt rate by status. |
| `db_query_duration_seconds_bucket` | DB p95 panels. |
| `db_query_duration_seconds_count` | DB query rate by logical query. |

## Default Process Metrics

The backend also exposes default Node/process metrics with the `shop_` prefix through `prom-client`.

- Description: Runtime process and Node.js metrics such as CPU seconds, memory, event loop, handles, and garbage collection depending on the library version.
- Why it matters: These provide context when custom metrics show broad degradation across many routes.
- Normal: In local Docker usage, values vary with host load and container lifecycle. They are not the primary assignment signal.
- Change implies: Rising process CPU or memory while all route p95 values rise may indicate host/process pressure. Rising default metrics alone do not diagnose checkout, payment, or DB behavior without custom metrics.
- AI use: Treat as secondary context only. The AI should lead with the custom metrics above.

## Log Events

### `backend_started`

- Required fields: `@timestamp`, `ts`, `service`, `level`, `event`, `port`
- Description: Backend startup event.
- Why it matters: Confirms the backend booted and which port it used.
- Normal: One event per backend process start.
- Change implies: Repeated events indicate restarts or redeploys. Missing event with no metrics suggests backend did not start or logs are not flowing.

### `http_request`

- Required fields: `request_id`, `method`, `route`, `path`, `status_code`, `latency_ms`, optional `user_id`
- Description: One request completion log for every non-`/metrics` HTTP request.
- Why it matters: Provides concrete examples behind route latency, request volume, and status-code changes.
- Normal: One log per request. Successful happy-path traffic is mostly 2xx.
- Change implies: More high `latency_ms` entries on one route should match that route's p95 metric. More 4xx/5xx entries should match status-code request-rate metrics.

### `http_error`

- Required fields: `request_id`, `method`, `route`, `path`, `status_code`, `error_code`, `error_message`, optional `user_id`
- Description: HTTP error surfaced by the Express error handler.
- Why it matters: Connects user-visible failures to stable error codes and routes.
- Normal: Low or zero during happy-path traffic.
- Change implies: 4xx errors usually indicate validation, auth, or workflow issues. 5xx errors indicate backend or dependency failures.

### `auth_failure`

- Required fields: `request_id`, `method`, `route`, `path`, `status_code`, `error_code`
- Description: Authentication middleware failure before protected route handling.
- Why it matters: Distinguishes missing or invalid tokens from application route failures.
- Normal: Low during authenticated scripted traffic.
- Change implies: `missing_token` means client did not send credentials. `invalid_token` means expired, deleted, or malformed session token.

### `user_signup`

- Required fields: `request_id`, `method`, `route`, `path`, `user_id`, `email`
- Description: Successful account creation.
- Why it matters: Helps correlate new-user flows with later cart or checkout activity.
- Normal: Low outside manual signup tests.
- Change implies: Spikes can indicate signup testing or traffic changes. Emails are log fields only and must not become metric labels.

### `user_login`

- Required fields: `request_id`, `method`, `route`, `path`, `user_id`, `email`
- Description: Successful login.
- Why it matters: Confirms user sessions are being created before protected cart/checkout/payment requests.
- Normal: Present before authenticated user journeys.
- Change implies: Missing login logs with many auth failures points to client/session issues.

### `user_logout`

- Required fields: `request_id`, `method`, `route`, `path`, `user_id`
- Description: Successful logout and session deletion.
- Why it matters: Explains later `invalid_token` auth failures for the same workflow.
- Normal: Only appears when users explicitly log out.
- Change implies: More logout events can cause follow-up protected requests to fail with invalid tokens.

### `cart_item_added`

- Required fields: `request_id`, `method`, `route`, `path`, `user_id`, `cart_id`, `product_id`, `quantity`, `existing_item`
- Description: Successful add-to-cart mutation.
- Why it matters: Confirms cart state before checkout.
- Normal: One or more events before checkout in the happy path.
- Change implies: Missing cart additions before `empty_cart` checkout failures confirms a workflow issue. High quantities can explain stock contention.

### `cart_item_removed`

- Required fields: `request_id`, `method`, `route`, `path`, `user_id`, `cart_id`, `product_id`
- Description: Successful cart item removal.
- Why it matters: Explains empty carts or changed checkout totals.
- Normal: Present only when users remove cart items.
- Change implies: Removals before checkout can explain `empty_cart` or smaller order totals.

### `checkout_completed`

- Required fields: `request_id`, `method`, `route`, `path`, `user_id`, `cart_id`, `order_id`, `item_count`, `total_quantity`, `total_cents`, `status`
- Description: Successful checkout conversion.
- Why it matters: Confirms order creation, stock decrement, and cart clearing completed.
- Normal: `status="success"` after a cart has items and stock is sufficient.
- Change implies: Fewer completions with rising checkout attempts suggests failures. Large item counts or quantities can increase DB transaction work.

### `checkout_failed`

- Required fields: `request_id`, `method`, `route`, `path`, `user_id`, `error_code`, `error_message`
- Description: Checkout domain failure before the generic HTTP error log.
- Why it matters: Gives checkout-specific context for `checkout_errors_total`.
- Normal: Low or zero during happy-path traffic.
- Change implies: `empty_cart` points to workflow/client state. `insufficient_stock` points to inventory contention. `internal_error` points to backend or dependency failure.

### `payment_provider_result`

- Required fields: `request_id`, `method`, `route`, `path`, `user_id`, `order_id`, `provider`, `status`, `latency_ms`, `amount_cents`, `configured_failure_rate`
- Description: Mock provider result for a payment attempt.
- Why it matters: It explains payment latency and provider failure metrics with concrete examples.
- Normal: `status="succeeded"` most of the time with default `configured_failure_rate=0.08`; `latency_ms` should usually be 120 to 450 with default config.
- Change implies: More `status="failed"` with unchanged latency suggests failure-rate/config behavior. Higher `latency_ms` suggests provider degradation. A changed `configured_failure_rate` explains higher failure volume.

### `slow_query`

- Required fields: `query`, `latency_ms`, `threshold_ms`, `status`, optional `method`, `route`, `request_id`, `user_id`, `product_id`, `rows`, `error_message`
- Description: Database query that crossed the configured slow-query threshold.
- Why it matters: It provides examples behind `db_query_duration_seconds` p95 outliers.
- Normal: Rare on seed data unless the threshold is low or related-products traffic is active.
- Change implies: More `query="product_related"` slow logs means the related-products self-join is degrading. `status="error"` points to a DB error rather than pure slowness.

### `mysql_connection_retry`

- Required fields: `attempt`, `max_attempts`, `retry_delay_ms`
- Description: Backend startup retry while waiting for MySQL.
- Why it matters: Explains startup delays and missing backend availability.
- Normal: Zero or a few during container startup.
- Change implies: Many retries indicate MySQL readiness or networking problems.

### `elasticsearch_log_ship_failed`

- Required fields: `target_index`, optional `status_code`, optional `error_message`
- Description: Backend could not ship a structured log document to Elasticsearch.
- Why it matters: It detects observability pipeline failure.
- Normal: Zero.
- Change implies: Logs may still appear on stdout/stderr, but Elasticsearch and Grafana log panels may be incomplete.

### Seed Events

- Events: `seed_products_created`, `seed_products_skipped`, `seed_demo_user_created`, `seed_demo_user_skipped`
- Required fields: `product_count` for product seed events, `email` for demo user seed events.
- Description: Seed script state.
- Why it matters: Confirms the demo data required for local traffic generation exists.
- Normal: Created on first seed run, skipped on later runs.
- Change implies: Missing or failed seed logs may explain empty product lists or missing demo login.

## Log Fields

| Field | Description | Why it matters | Normal | Change implies |
|-------|-------------|----------------|--------|----------------|
| `@timestamp` | Elasticsearch event time. | Drives time filtering in Grafana and AI log searches. | ISO timestamp on every log. | Missing or malformed values break time-window investigations. |
| `ts` | Duplicate plain timestamp. | Helps plain log scanning outside Elasticsearch. | Same instant as `@timestamp`. | Divergence means timestamp generation changed incorrectly. |
| `service` | Emitting service name. | Separates backend logs from future services. | `backend`. | A new value must be documented and mapped. |
| `level` | Severity. | Quickly filters `info`, `warn`, and `error`. | Mostly `info`; some expected `warn` for business failures. | More `error` means backend/system failures are rising. |
| `event` | Stable low-cardinality event name. | Primary log grouping dimension. | One of the cataloged events. | Unknown events mean docs and AI context are stale. |
| `request_id` | Request correlation id. | Links HTTP, domain, payment, and DB logs. | Present on request-scoped events. | Missing values make incident reconstruction harder. |
| `method` | HTTP method. | Separates reads, writes, and deletes. | `GET`, `POST`, or `DELETE`. | Unexpected methods may be unsupported traffic. |
| `route` | Normalized route. | Groups logs with Prometheus route labels. | Normalized Express route when available. | `unmatched` can indicate 404s or route-label bugs. |
| `path` | Raw request path. | Useful for concrete request debugging. | Present on HTTP logs. | High-cardinality; use for examples, not grouping. |
| `status_code` | HTTP response code. | Connects logs with request status metrics. | Mostly 2xx during happy path. | Rising 4xx/5xx identifies failure class. |
| `error_code` | Stable failure reason. | Best grouping field for failures. | Present only on failure events. | New codes must be documented and interpreted. |
| `error_message` | Human-readable failure detail. | Explains a specific example. | Present on failure events. | Do not group by it; text can vary. |
| `user_id` | Authenticated user id. | Correlates a user journey. | Present after auth. | Missing on protected routes suggests auth middleware did not run or failed. |
| `email` | User email for auth/seed events. | Useful for demo login and signup verification. | Low volume, not a metric label. | Spikes imply signup/login traffic changes. |
| `cart_id` | Cart id. | Links cart actions and checkout. | Present on cart mutations and successful checkout. | Missing before checkout failures can confirm empty cart workflow. |
| `order_id` | Order id. | Links checkout and payment. | Present after successful checkout. | Payment without recent checkout may indicate stale order usage. |
| `product_id` | Product id. | Identifies product-specific cart and related-query examples. | Present on cart and related-query logs. | Use only for example inspection, not metric labels. |
| `item_count` | Number of distinct checkout items. | Explains checkout transaction size. | Small in demo traffic. | Larger values can increase checkout work. |
| `total_quantity` | Total checkout quantity. | Shows inventory pressure. | Small in demo traffic. | Higher values can trigger stock contention. |
| `quantity` | Cart mutation quantity. | Explains cart growth. | Usually small positive integers. | Large values can lead to stock failures. |
| `existing_item` | Whether add-to-cart updated an existing row. | Explains repeated cart mutations. | `false` for first add, `true` for repeated adds. | Many `true` values indicate quantity accumulation. |
| `total_cents` | Checkout order total. | Verifies checkout amount. | Sum of cart item prices. | Sudden changes may reflect cart or product-price changes. |
| `amount_cents` | Payment amount. | Confirms payment matches order amount. | Same as order total. | Mismatch would indicate payment/order inconsistency. |
| `provider` | Payment provider name. | Groups provider metrics and logs. | `mock-stripe`. | New providers must be documented. |
| `status` | Domain result or query status. | Separates success from failure in logs. | `success`, `succeeded`, `failed`, or `error` depending on event. | Rising failed/error values indicate domain or dependency problems. |
| `latency_ms` | Timed operation duration. | Concrete examples behind p95 metrics. | Payment 120-450ms by default; most local DB/HTTP work lower. | Outliers should match metric p95 changes. |
| `configured_failure_rate` | Payment failure-rate setting observed at runtime. | Explains provider failure volume. | `0.08` by default. | Higher value explains more payment declines. |
| `query` | Logical DB query name. | Groups DB latency without raw SQL. | `product_related` for related-products query. | New query names must be documented. |
| `threshold_ms` | Slow-query threshold. | Explains why a slow-query log emitted. | `50` by default. | Lower values produce more slow-query logs. |
| `rows` | DB result row count. | Helps interpret query cost/result size. | Small for related products. | High rows can explain latency. |
| `attempt` | Retry attempt number. | Startup dependency diagnosis. | Low during startup. | Approaching `max_attempts` indicates MySQL readiness issue. |
| `max_attempts` | Retry limit. | Bounds startup wait behavior. | `15`. | Changed value alters startup tolerance. |
| `retry_delay_ms` | Delay between retries. | Explains startup wait duration. | `2000`. | Changed value alters readiness timing. |
| `target_index` | Elasticsearch target index. | Identifies failed log destination. | `shop-logs-YYYY.MM.DD`. | Wrong prefix means config or mapping mismatch. |
| `port` | Backend listen port. | Confirms service endpoint. | `4000`. | Unexpected port breaks Compose/service assumptions. |
| `product_count` | Seed product count. | Confirms catalog seed data. | `120` on first seed, existing count later. | Zero or missing count explains empty catalog. |

## Grafana Dashboard Mapping

The `Shop User Journey Overview` dashboard must only use metrics and log fields from this catalog.

| Panel | Metric or log source | Diagnostic intent |
|-------|----------------------|-------------------|
| HTTP p95 Latency by Route | `http_request_duration_seconds_bucket` | Finds which backend route is slow. |
| Request Rate by Route and Status | `http_request_duration_seconds_count` | Shows traffic and status-code changes. |
| Checkout p95 Latency | `checkout_duration_seconds_bucket` | Separates successful and failed checkout latency. |
| Checkout Errors by Code | `checkout_errors_total` | Shows checkout failure reasons. |
| Payment Provider p95 Latency | `payment_provider_duration_seconds_bucket` | Isolates provider latency from backend work. |
| Payment Provider Failures | `payment_provider_failures_total` | Counts payment declines. |
| Related Products DB p95 Latency | `db_query_duration_seconds_bucket{query="product_related"}` | Proves the slow related-products query is visible. |
| Latest Structured Logs | `shop-logs-*` fields such as `event`, `route`, `status_code`, `latency_ms`, `request_id` | Confirms log ingestion and gives examples. |
| Recent Errors and Slow Operations | `http_error`, `checkout_failed`, `payment_provider_result status=failed`, `slow_query` | Surfaces actionable failures and outliers. |

## AI Investigation Guidance

- For slow-site symptoms, start with `http_request_duration_seconds`, then split by `route` and `status_code`.
- For checkout symptoms, compare `checkout_duration_seconds`, `checkout_errors_total`, `http_request_duration_seconds{route="/api/checkout"}`, and `checkout_failed` logs.
- For payment symptoms, compare `payment_provider_duration_seconds`, `payment_provider_failures_total`, and `payment_provider_result` logs.
- For related-products symptoms, compare `http_request_duration_seconds{route="/api/products/:id/related"}`, `db_query_duration_seconds{query="product_related"}`, and `slow_query` logs.
- For log-pipeline symptoms, search `elasticsearch_log_ship_failed` before assuming application logs are complete.
- If a user asks about a signal not in this catalog, say it is not currently instrumented and suggest the closest cataloged signal.
