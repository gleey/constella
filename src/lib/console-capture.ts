/**
 * In-memory capture of server console output for the admin console page.
 *
 * Wraps console.log/info/warn/error once per process, keeps the last N lines
 * in a ring buffer, and still forwards every call to the original method so the
 * real terminal / log file keeps receiving output unchanged.
 *
 * State lives on globalThis because Next.js may load this module in more than
 * one bundle (instrumentation vs. route handler); the console patch is global,
 * so the buffer must be too.
 */

export type ConsoleLevel = "log" | "info" | "warn" | "error";

export interface ConsoleEntry {
  seq: number;
  level: ConsoleLevel;
  text: string;
  ts: string;
}

interface CaptureState {
  entries: ConsoleEntry[];
  seq: number;
  installed: boolean;
}

const MAX_ENTRIES = 500;
const STATE_KEY = Symbol.for("constella.consoleCapture");

function state(): CaptureState {
  const g = globalThis as unknown as Record<symbol, CaptureState>;
  if (!g[STATE_KEY]) {
    g[STATE_KEY] = { entries: [], seq: 0, installed: false };
  }
  return g[STATE_KEY];
}

function stringify(value: unknown): string {
  if (typeof value === "string") return value;
  if (value instanceof Error) return value.stack || value.message;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function push(level: ConsoleLevel, args: unknown[]) {
  const s = state();
  s.seq += 1;
  s.entries.push({ seq: s.seq, level, text: args.map(stringify).join(" "), ts: new Date().toISOString() });
  if (s.entries.length > MAX_ENTRIES) s.entries.shift();
}

export function initConsoleCapture(): void {
  const s = state();
  if (s.installed) return;
  s.installed = true;

  const original = {
    log: console.log.bind(console),
    info: console.info.bind(console),
    warn: console.warn.bind(console),
    error: console.error.bind(console),
  };

  (["log", "info", "warn", "error"] as const).forEach((level) => {
    console[level] = (...args: unknown[]) => {
      push(level, args);
      original[level](...args);
    };
  });
}

export function getConsoleEntries(sinceSeq = 0, level: ConsoleLevel | "all" = "all"): ConsoleEntry[] {
  return state().entries.filter(
    (e) => e.seq > sinceSeq && (level === "all" || e.level === level),
  );
}

export function consoleCursor(): number {
  return state().seq;
}
