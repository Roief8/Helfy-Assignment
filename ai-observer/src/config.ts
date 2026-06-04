// Central env parsing for the AI observability service.
// API key is intentionally NOT required at boot so the scaffold can start and
// answer with a stub; it is validated lazily when the LLM is actually called.
export const config = {
  port: parseInt(process.env.PORT ?? '8080', 10),
  openRouter: {
    apiKey: process.env.OPENROUTER_API_KEY ?? '',
    model: process.env.OPENROUTER_MODEL ?? 'google/gemini-3.1-flash-lite',
    baseUrl: process.env.OPENROUTER_BASE_URL ?? 'https://openrouter.ai/api/v1',
  },
  prometheusUrl: process.env.PROMETHEUS_URL ?? 'http://prometheus:9090',
  elasticsearchUrl: process.env.ELASTICSEARCH_URL ?? 'http://elasticsearch:9200',
  backendUrl: process.env.BACKEND_URL ?? 'http://backend:4000',
  logIndexPattern: process.env.LOG_INDEX_PATTERN ?? 'shop-logs-*',
  catalogPath: process.env.CATALOG_PATH ?? '/app/catalog/metric-catalog.md',
  guidelinesPath: process.env.GUIDELINES_PATH ?? '/app/catalog/guidelines.md',
  maxRounds: parseInt(process.env.MAX_ROUNDS ?? '8', 10),
} as const;
