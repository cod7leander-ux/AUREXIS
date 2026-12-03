/** Lightweight leveled logger with an in-memory ring buffer for the debug overlay. */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry {
  t: number;
  level: LogLevel;
  scope: string;
  msg: string;
}

const MAX_ENTRIES = 400;
const entries: LogEntry[] = [];
let minLevel: LogLevel = 'info';
let tickProvider: (() => number) | null = null;
const LEVELS: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };

export function setLogLevel(level: LogLevel): void {
  minLevel = level;
}

export function setLogClock(fn: () => number): void {
  tickProvider = fn;
}

export function getLogEntries(): readonly LogEntry[] {
  return entries;
}

function write(level: LogLevel, scope: string, msg: string): void {
  if (LEVELS[level] < LEVELS[minLevel]) return;
  const entry: LogEntry = { t: tickProvider ? tickProvider() : Date.now(), level, scope, msg };
  entries.push(entry);
  if (entries.length > MAX_ENTRIES) entries.shift();
  const line = `[${scope}] ${msg}`;
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else if (level === 'debug') console.debug(line);
  else console.log(line);
}

export interface Logger {
  debug(msg: string): void;
  info(msg: string): void;
  warn(msg: string): void;
  error(msg: string): void;
}

export function createLogger(scope: string): Logger {
  return {
    debug: (m) => write('debug', scope, m),
    info: (m) => write('info', scope, m),
    warn: (m) => write('warn', scope, m),
    error: (m) => write('error', scope, m),
  };
}
