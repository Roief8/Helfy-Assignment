# Metric Catalog

This catalog is the contract between the running system, dashboards, and the AI investigation tools.

## HTTP Request Latency

- Metric: `http_request_duration_seconds`
- Type: histogram
- Labels: `method`, `route`, `status_code`
- Why it matters: Separates frontend-visible latency by backend route and response class.
- Normal: Product/cart/account routes should usually stay below a few hundred milliseconds locally. Payment routes include the mock provider delay.
- Change implies: A route-specific p95 increase points to that route's handler or one of its dependencies. A broad increase across routes points to shared backend, MySQL, or host pressure.

## Checkout Latency

- Metric: `checkout_duration_seconds`
- Type: histogram
- Labels: `status`, `error_code`
- Why it matters: Checkout is the conversion step where cart validation, stock decrement, order creation, and cart clearing happen.
- Normal: Local checkout should be quick and should usually have `status="success"` with `error_code="none"`.
- Change implies: Higher p95 with success can indicate database or transaction pressure. Errors with `empty_cart` or `insufficient_stock` indicate business failure patterns, not necessarily infrastructure failure.

## Checkout Errors

- Metric: `checkout_errors_total`
- Type: counter
- Labels: `error_code`
- Why it matters: Counts checkout failures by actionable business reason.
- Normal: Low or zero during scripted happy-path traffic.
- Change implies: `empty_cart` usually means user/workflow issues. `insufficient_stock` can mean inventory contention or stale cart data.

## Payment Provider Latency

- Metric: `payment_provider_duration_seconds`
- Type: histogram
- Labels: `provider`, `status`
- Why it matters: Isolates mock provider time from the rest of checkout/payment handling.
- Normal: The mock provider sleeps between roughly 120ms and 450ms unless config changes.
- Change implies: If payment provider p95 rises while checkout latency stays flat, the provider path is degrading independently of core checkout.

## Payment Provider Failures

- Metric: `payment_provider_failures_total`
- Type: counter
- Labels: `provider`
- Why it matters: Counts payment declines produced by the mock provider.
- Normal: Around the configured `PAYMENT_FAILURE_RATE`, default `0.08`, over enough attempts.
- Change implies: A sharp rise means either the failure-rate config changed or the payment provider behavior is degrading.

## DB Query Latency

- Metric: `db_query_duration_seconds`
- Type: histogram
- Labels: `query`
- Why it matters: Separates database time from whole-request latency so the intentionally slow related-products query is visible.
- Normal: Most local queries should be low single-digit milliseconds on seed data. `product_related` can grow as `order_items` volume grows because it performs an unindexed self-join.
- Change implies: A p95 rise for `query="product_related"` while other routes are stable points to the `GET /api/products/:id/related` database query, not the frontend or payment provider.
- PromQL:

```promql
histogram_quantile(0.95, sum(rate(db_query_duration_seconds_bucket{query="product_related"}[5m])) by (le))
```

Slow outliers also emit one JSON log line with `event="slow_query"`, `query="product_related"`, `route="/api/products/:id/related"`, `latency_ms`, `threshold_ms`, `product_id`, and `request_id`.
