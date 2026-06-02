export type LogLevel = 'info' | 'warn' | 'error';

export type LogFields = Record<string, unknown>;

export function logStructured(level: LogLevel, event: string, fields: LogFields = {}): void {
  console.log(
    JSON.stringify({
      ...fields,
      ts: new Date().toISOString(),
      level,
      service: 'backend',
      event,
    })
  );
}
