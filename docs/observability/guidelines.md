# Observability Guidelines

## Metric Naming

- Use base units in metric names, for example `_seconds` and `_total`.
- Use histograms for latency and counters for failures/events.
- Keep labels low-cardinality. Route labels must be normalized paths, not raw URLs with ids or search terms.

## First Triage Loop

Use this sequence for AI and human investigations:

1. Start with the symptom and timeframe.
2. Query p95 HTTP latency by route.
3. Compare checkout latency with payment provider latency.
4. Check error counters by `error_code`.
5. Form one hypothesis and confirm it with a narrower query.

## Initial PromQL Patterns

HTTP p95 by route:

```promql
histogram_quantile(0.95, sum(rate(http_request_duration_seconds_bucket[5m])) by (le, route))
```

Checkout p95:

```promql
histogram_quantile(0.95, sum(rate(checkout_duration_seconds_bucket[5m])) by (le))
```

Payment provider p95 by result:

```promql
histogram_quantile(0.95, sum(rate(payment_provider_duration_seconds_bucket[5m])) by (le, status))
```

Checkout errors:

```promql
sum(rate(checkout_errors_total[5m])) by (error_code)
```

Payment provider failures:

```promql
sum(rate(payment_provider_failures_total[5m])) by (provider)
```

Related-products DB p95:

```promql
histogram_quantile(0.95, sum(rate(db_query_duration_seconds_bucket{query="product_related"}[5m])) by (le))
```

Slow related-product query logs:

```text
event="slow_query" query="product_related" route="/api/products/:id/related"
```
