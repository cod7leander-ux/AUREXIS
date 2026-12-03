/**
 * Centralized simulation clock and calendar.
 *
 * One simulation tick == one in-game minute. Every system that depends on time
 * reads the clock; no system keeps an independent clock. The clock is fully
 * serializable and deterministic.
 */
export const MINUTES_PER_HOUR = 60;
export const HOURS_PER_DAY = 24;
export const MINUTES_PER_DAY = MINUTES_PER_HOUR * HOURS_PER_DAY;

const MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export interface GameDate {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
  hour: number; // 0..23
  minute: number; // 0..59
}

export type GameSpeed = 0 | 1 | 2 | 4 | 8;

export interface ClockState {
  tick: number;
  totalMinutes: number;
  speed: GameSpeed;
  paused: boolean;
}

export class SimClock {
  tick = 0;
  /** Total in-game minutes since the campaign epoch. */
  totalMinutes = 0;
  speed: GameSpeed = 1;
  paused = true;
  /** Campaign start date. */
  readonly startYear: number;
  readonly startMonth: number;
  readonly startDay: number;

  constructor(startYear = 2027, startMonth = 1, startDay = 1) {
    this.startYear = startYear;
    this.startMonth = startMonth;
    this.startDay = startDay;
    this.totalMinutes = 0;
  }

  /** Advance by one simulation tick (one in-game minute). */
  advance(): void {
    this.tick++;
    this.totalMinutes++;
  }

  get date(): GameDate {
    return dateFromStart(this.startYear, this.startMonth, this.startDay, this.totalMinutes);
  }

  get dayNumber(): number {
    return Math.floor(this.totalMinutes / MINUTES_PER_DAY);
  }

  get hourOfDay(): number {
    return Math.floor((this.totalMinutes % MINUTES_PER_DAY) / MINUTES_PER_HOUR);
  }

  get minuteOfHour(): number {
    return this.totalMinutes % MINUTES_PER_HOUR;
  }

  get dayOfYear(): number {
    return this.totalMinutes % MINUTES_PER_DAY === 0
      ? this.dayNumber % 365
      : Math.floor((this.totalMinutes % 525600) / MINUTES_PER_DAY);
  }

  get monthIndex(): number {
    return this.date.month - 1;
  }

  format(): string {
    const d = this.date;
    return `${d.day} ${MONTHS[d.month - 1]} ${d.year} ${pad(d.hour)}:${pad(d.minute)}`;
  }

  formatDate(): string {
    const d = this.date;
    return `${d.day} ${MONTHS[d.month - 1]} ${d.year}`;
  }

  setSpeed(speed: GameSpeed): void {
    this.speed = speed;
    if (speed === 0) this.paused = true;
  }

  save(): ClockState {
    return { tick: this.tick, totalMinutes: this.totalMinutes, speed: this.speed, paused: this.paused };
  }

  load(state: ClockState): void {
    this.tick = state.tick;
    this.totalMinutes = state.totalMinutes;
    this.speed = state.speed;
    this.paused = state.paused;
  }

  /** Real-time seconds per simulation tick at the current speed. */
  get realSecondsPerTick(): number {
    const ticksPerSecond = 8 * this.speed; // 1x = 8 min/s
    return ticksPerSecond > 0 ? 1 / ticksPerSecond : Infinity;
  }
}

function pad(n: number): string {
  return n < 10 ? '0' + n : String(n);
}

export function dateFromStart(
  year: number,
  month: number,
  day: number,
  minutes: number,
): GameDate {
  const days = Math.floor(minutes / MINUTES_PER_DAY);
  const minuteOfDay = minutes % MINUTES_PER_DAY;
  let y = year;
  let m = month;
  let d = day + days;
  // Normalize across months/years.
  for (;;) {
    const dim = monthDays(m, y);
    if (d <= dim) break;
    d -= dim;
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return {
    year: y,
    month: m,
    day: d,
    hour: Math.floor(minuteOfDay / MINUTES_PER_HOUR),
    minute: minuteOfDay % MINUTES_PER_HOUR,
  };
}

export function monthDays(month: number, year: number): number {
  if (month === 2 && isLeap(year)) return 29;
  return MONTH_DAYS[month - 1] ?? 30;
}

function isLeap(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

export function monthName(month: number): string {
  return MONTHS[month - 1] ?? '';
}
