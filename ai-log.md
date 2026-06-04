# AI Log

This file documents how AI was used in the project, separately for the runtime
AI service and the build process.

## Runtime AI Service

The `ai-observer` service is the LLM-driven observability assistant exposed at
`POST /ask`.

| Setting | Value |
| --- | --- |
| Gateway | OpenRouter through the OpenAI-compatible SDK |
| Base URL | `https://openrouter.ai/api/v1` |
| Runtime model | `google/gemini-3.1-flash-lite` by default, configurable with `OPENROUTER_MODEL` |
| Temperature | `0` |
| Max loop rounds | `8` by default, configurable with `MAX_ROUNDS` |
| Tool protocol | OpenAI-compatible function calling, not MCP |

One model handles tool selection, follow-up queries, and final synthesis. I kept
this simple because the task is structured: inspect Prometheus, inspect logs,
correlate signals, then write a short SRE conclusion. The loop is model-agnostic;
changing `OPENROUTER_MODEL` switches the runtime model without changing the
agent code.

### Runtime Tools

The model can call these tools from `ai-observer/src/tools.ts`:

| Tool | Purpose |
| --- | --- |
| `get_metric_catalog` | Reload the metric and log catalog. |
| `get_guidelines` | Reload the observability guidelines. |
| `query_prometheus` | Run an instant PromQL query. |
| `query_prometheus_range` | Run a PromQL query over a time window and summarize the series. |
| `search_logs` | Search structured Elasticsearch logs. |
| `aggregate_logs` | Count logs grouped by a field. |
| `get_backend_health` | Check backend liveness. |

Tool errors are returned to the model as results instead of crashing the loop,
so the model can correct bad PromQL or adjust its next query.

### Runtime Context

The service loads the same files used by humans and dashboards:

- `docs/observability/guidelines.md`
- `docs/observability/metric-catalog.md`

They are mounted read-only into the AI container, loaded by `agent.ts`, injected
into the system prompt by `prompt.ts`, and also reloadable through tools. This
keeps the catalog, running system, dashboards, and LLM context aligned.

### Agent Loop

For each question, the service:

1. Builds a system prompt from guidelines, catalog, and current UTC time.
2. Lets the model choose one or more tool calls.
3. Executes those calls against real Prometheus, Elasticsearch, and backend
   endpoints.
4. Feeds tool results back to the model.
5. Repeats until the model writes a final answer or the loop reaches the round
   limit.

The response includes `{ answer, trace, rounds, model }`, so the investigation
path is visible and can be checked.

### Verified Behavior

The README includes a captured live run where the model investigated rising
payment failures. It queried payment failure metrics, inspected recent logs, and
identified the observed `configured_failure_rate=0.5` in
`payment_provider_result` logs as the likely cause.

## Build-Time AI

The code and documentation were produced with AI coding assistants from the
single bootstrap prompt in `initial.md`.

- Codex with GPT-5.5
- Claude Code with Claude Opus 4.8

No MCP servers or editor plugins were used during the build. The build-time
assistants generated code and docs; the deployed runtime AI service uses the
separate OpenRouter model listed above.

## Manual Fixes and Checks

Manual work focused on:

- Migrating the starter data layer from embedded SQLite to a MySQL Compose
  service, so database dependency behavior and DB latency are realistic.
- Reconciling backend instrumentation, metric catalog, Grafana panels, and AI
  runtime context so metric names and log fields match.
- Verifying the running stack exposed the cataloged metrics, Prometheus scraped
  the backend, Elasticsearch received `shop-logs-*`, and the AI service tool
  trace used real backend evidence.

## Tradeoffs

- Function calling instead of MCP: fewer moving parts for a local service that
  only wraps Prometheus, Elasticsearch, and backend health.
- One runtime model instead of per-step models: simpler and cheaper, with a
  possible tradeoff in final write-up quality.
- Low-cardinality metric labels: route, status, provider, and bounded query names
  are labels; high-cardinality identifiers stay in logs.
- No log sampling: all structured events are shipped to Elasticsearch, while
  `/metrics` scrapes are excluded from request logs to reduce noise.
