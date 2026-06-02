import { config } from './config.js';

export type LogLevel = 'info' | 'warn' | 'error';

export type LogFields = Record<string, unknown>;

interface StructuredLogDocument extends LogFields {
  '@timestamp': string;
  ts: string;
  level: LogLevel;
  service: 'backend';
  event: string;
}

function logIndexName(timestamp: string): string {
  return `${config.elasticsearch.logIndexPrefix}-${timestamp.slice(0, 10).replaceAll('-', '.')}`;
}

function structuredDocument(
  level: LogLevel,
  event: string,
  fields: LogFields = {}
): StructuredLogDocument {
  const timestamp = new Date().toISOString();
  return {
    ...fields,
    '@timestamp': timestamp,
    ts: timestamp,
    level,
    service: 'backend',
    event,
  };
}

function writeJsonLine(document: StructuredLogDocument, stream: NodeJS.WritableStream): void {
  stream.write(`${JSON.stringify(document)}\n`);
}

async function shipToElasticsearch(document: StructuredLogDocument): Promise<void> {
  if (!config.elasticsearch.url) return;

  const baseUrl = config.elasticsearch.url.replace(/\/+$/, '');
  const indexName = logIndexName(document['@timestamp']);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2000);

  try {
    const response = await fetch(`${baseUrl}/${encodeURIComponent(indexName)}/_doc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(document),
      signal: controller.signal,
    });

    if (!response.ok) {
      writeJsonLine(
        structuredDocument('warn', 'elasticsearch_log_ship_failed', {
          status_code: response.status,
          target_index: indexName,
        }),
        process.stderr
      );
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    writeJsonLine(
      structuredDocument('warn', 'elasticsearch_log_ship_failed', {
        error_message: message,
        target_index: indexName,
      }),
      process.stderr
    );
  } finally {
    clearTimeout(timeout);
  }
}

export function logStructured(level: LogLevel, event: string, fields: LogFields = {}): void {
  const document = structuredDocument(level, event, fields);
  writeJsonLine(document, process.stdout);
  void shipToElasticsearch(document);
}
