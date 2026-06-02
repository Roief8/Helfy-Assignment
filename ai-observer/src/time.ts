// Relative-time helpers. The model asks about windows like "the last 15 min";
// it should not have to do timestamp math, so it passes a window like "15m" and
// we resolve it here.

export interface ResolvedRange {
  start: string; // ISO 8601
  end: string; // ISO 8601
  step: string; // Prometheus step, e.g. "15s"
}

const UNIT_SECONDS: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400 };

export function parseDurationSeconds(spec: string): number {
  const match = /^(\d+)([smhd])$/.exec(spec.trim());
  if (!match) throw new Error(`invalid_duration: ${spec}`);
  const value = parseInt(match[1]!, 10);
  const unit = UNIT_SECONDS[match[2]!]!;
  return value * unit;
}

export function resolveRange(window: string, now: Date = new Date()): ResolvedRange {
  const seconds = parseDurationSeconds(window);
  const start = new Date(now.getTime() - seconds * 1000);
  // Aim for ~60 points across the window; floor at 15s (the scrape interval).
  const step = Math.max(15, Math.round(seconds / 60));
  return {
    start: start.toISOString(),
    end: now.toISOString(),
    step: `${step}s`,
  };
}
