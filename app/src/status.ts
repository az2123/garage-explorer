// Service status of each part, worked out from the record's status items, its
// intervals, the open issues and the app's own service log.
//   green = replaced or serviced   blue = planned
//   amber = inspect / unconfirmed / due soon   red = open issue or overdue
import { useMemo } from 'react';
import type { Diagnose, Interval, MyCar, Status, StatusItem } from './car';
import type { Hierarchy } from './types';
import { liveLog, today, useGarage, type LogEntry } from './garage';
import { useStore } from './store';

export type Tint = 'red' | 'amber' | 'blue' | 'green';

export const TINTS: Tint[] = ['red', 'amber', 'blue', 'green'];
export const TINT_COLOR: Record<Tint, string> = { red: '#e5484d', amber: '#f2a31b', blue: '#3e8bf5', green: '#2fb170' };
export const TINT_LABEL: Record<Tint, string> = {
  red: 'Open issue or overdue',
  amber: 'Inspect, unconfirmed or due soon',
  blue: 'Planned',
  green: 'Replaced or serviced',
};
const RANK: Record<Tint, number> = { red: 3, amber: 2, blue: 1, green: 0 };

export const STATUS_TINT: Record<Status, Tint> = {
  replaced: 'green',
  completed: 'green',
  planned: 'blue',
  recommended: 'blue',
  inspect: 'amber',
  unconfirmed: 'amber',
  overdue: 'red',
  'open issue': 'red',
};

export interface Reason {
  tint: Tint;
  /** short line for badges and tooltips */
  text: string;
  kind: 'item' | 'interval' | 'issue' | 'log';
  ref: string;
}

export interface ReminderState {
  interval: Interval;
  state: 'ok' | 'due' | 'overdue' | 'none';
  /** yyyy-mm or yyyy-mm-dd */
  next: string | null;
  nextMiles: number | null;
  /** when it was last done, the app's log included */
  last: { date: string | null; basis: string; fromLog: boolean } | null;
  text: string;
  tint: Tint | null;
}

export interface CarStatus {
  byNode: Record<string, { tint: Tint; reasons: Reason[] }>;
  byShape: Record<string, { tint: Tint; text: string }>;
  /** per ancestor (assembly, system): how many parts below it carry each tint */
  rollup: Record<string, Partial<Record<Tint, number>>>;
  reminders: ReminderState[];
  mileage: number | null;
}

const worse = (a: Tint, b: Tint) => (RANK[a] >= RANK[b] ? a : b);

function addMonths(iso: string, months: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1 + months, d || 1));
  const out = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
  return d ? `${out}-${String(dt.getUTCDate()).padStart(2, '0')}` : out;
}

const full = (iso: string) => (iso.length === 7 ? `${iso}-01` : iso.length === 4 ? `${iso}-01-01` : iso);
const days = (a: string, b: string) => (Date.parse(full(a)) - Date.parse(full(b))) / 86400000;

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return 'unknown date';
  const [y, m, d] = iso.split('-');
  const mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m) - 1];
  return d ? `${mon} ${Number(d)}, ${y}` : mon ? `${mon} ${y}` : y;
}

const shares = (a: string[], b: string[]) => a.some((x) => b.includes(x));

export function reminderState(iv: Interval, log: LogEntry[], now: string, mileage: number | null, planned: Set<string>): ReminderState {
  const done = log.find((e) => e.kind === 'service' && shares(e.nodes, iv.nodes));
  let last: ReminderState['last'] = iv.last ? { date: iv.last.date ?? null, basis: iv.last.basis, fromLog: false } : null;
  let lastMiles = iv.last?.miles ?? null;
  if (done && (!last?.date || days(done.date, last.date) > 0)) {
    last = { date: done.date, basis: `logged in the app: ${done.title}`, fromLog: true };
    lastMiles = done.mileage;
  }
  const base = { interval: iv, last, next: null, nextMiles: null } as const;
  if (iv.kind !== 'dated' || !iv.every) return { ...base, state: 'none', text: iv.interval, tint: null };
  if (!last?.date) {
    return { ...base, state: 'overdue', text: 'No date on record', tint: 'amber' };
  }
  const next = iv.every.months ? addMonths(last.date, iv.every.months) : null;
  const nextMiles = iv.every.miles && lastMiles != null ? lastMiles + iv.every.miles : null;
  const left = next ? days(next, now) : Infinity;
  const milesLeft = nextMiles != null && mileage != null ? nextMiles - mileage : Infinity;
  const state = left < 0 || milesLeft < 0 ? 'overdue' : left <= 75 || milesLeft <= 500 ? 'due' : 'ok';
  const isPlanned = iv.nodes.some((n) => planned.has(n));
  const tint: Tint | null =
    state === 'overdue' ? (iv.uncertain && !last.fromLog ? 'amber' : 'red') : state === 'due' ? (isPlanned ? 'blue' : 'amber') : null;
  const when = [next ? fmtDate(next) : null, nextMiles != null ? `${nextMiles.toLocaleString()} mi` : null].filter(Boolean).join(' or ');
  const soft = iv.uncertain && !last.fromLog;
  const text = state === 'overdue' ? (soft ? `Due since about ${when} (last date uncertain)` : `Overdue since ${when}`) : state === 'due' ? `Due ${when}` : `Next ${when}`;
  return { ...base, next, nextMiles, state, text, tint };
}

function itemText(it: StatusItem): string {
  const when = it.dates.length ? ` ${fmtDate(it.dates[it.dates.length - 1])}` : '';
  const label: Record<Status, string> = {
    replaced: `Replaced${when}`,
    completed: `Done${when}`,
    planned: 'Planned',
    recommended: 'Recommended',
    inspect: 'Inspect',
    unconfirmed: 'Not documented',
    overdue: 'Overdue',
    'open issue': 'Open issue',
  };
  return `${label[it.status]}${it.dateInferred ? ' (date inferred)' : ''}${it.plannedNext ? '; next planned' : ''}`;
}

export function computeStatus(data: Hierarchy, car: MyCar, diag: Diagnose | null, logMap: Record<string, LogEntry>, miles: number | null): CarStatus {
  const now = today();
  const log = liveLog(logMap);
  const mileage = miles ?? car.mileage.value;
  const byNode: CarStatus['byNode'] = {};
  const byShape: CarStatus['byShape'] = {};
  const add = (nodes: string[], shapes: string[], r: Reason) => {
    for (const n of nodes) {
      const cur = (byNode[n] ??= { tint: r.tint, reasons: [] });
      cur.tint = worse(cur.tint, r.tint);
      cur.reasons.push(r);
    }
    for (const s of shapes) {
      const cur = byShape[s];
      if (!cur || RANK[r.tint] > RANK[cur.tint]) byShape[s] = { tint: r.tint, text: r.text };
    }
  };

  const planned = new Set(car.plan.groups.flatMap((g) => g.lines.flatMap((l) => l.nodes)));

  for (const it of car.items) {
    // Work logged in the app after the record's date supersedes "planned", "overdue" and "inspect".
    const lastDate = it.dates[it.dates.length - 1] ?? '1900-01-01';
    const after = (e: LogEntry) => shares(e.nodes, it.nodes) && days(e.date, lastDate) > 0;
    const serviced = log.filter((e) => e.kind === 'service' && after(e));
    const pending = ['planned', 'recommended', 'overdue', 'inspect'].includes(it.status) || it.plannedNext;
    if (serviced.length && pending) continue;
    // "Not documented" only clears once every part of the item has been done.
    if (it.status === 'unconfirmed' && it.nodes.every((n) => serviced.some((e) => e.nodes.includes(n)))) continue;
    if (it.status === 'inspect' && log.some((e) => e.kind === 'check' && after(e))) continue;
    const tint = it.plannedNext ? 'blue' : STATUS_TINT[it.status];
    add(it.nodes, it.shapes, { tint, text: itemText(it), kind: 'item', ref: it.id });
  }

  const reminders = car.intervals.map((iv) => reminderState(iv, log, now, mileage, planned));
  for (const r of reminders) {
    if (r.tint) add(r.interval.nodes, r.interval.shapes, { tint: r.tint, text: `${r.interval.service}: ${r.text.toLowerCase()}`, kind: 'interval', ref: r.interval.id });
  }

  for (const is of diag?.issues ?? []) {
    if (is.state !== 'open') continue;
    add(is.tintNodes, is.shapes, { tint: 'red', text: `Open issue: ${is.title}`, kind: 'issue', ref: is.id });
  }

  const ix = shapeOwners(data);
  for (const e of log) {
    if (e.kind !== 'service' && e.kind !== 'check') continue;
    const r: Reason = { tint: 'green', text: `${e.kind === 'service' ? 'Done' : 'Checked'} ${fmtDate(e.date)} (app log)`, kind: 'log', ref: e.id };
    add(e.nodes, e.nodes.flatMap((n) => ix[n] ?? []), r);
  }

  const rollup: CarStatus['rollup'] = {};
  for (const [id, st] of Object.entries(byNode)) {
    let p = data.nodes[id]?.parent;
    while (p && p !== data.root) {
      const r = (rollup[p] ??= {});
      r[st.tint] = (r[st.tint] ?? 0) + 1;
      p = data.nodes[p]?.parent;
    }
  }
  return { byNode, byShape, rollup, reminders, mileage };
}

const ownerCache = new WeakMap<Hierarchy, Record<string, string[]>>();
/** node id -> ids of its own placeholders */
function shapeOwners(data: Hierarchy): Record<string, string[]> {
  let m = ownerCache.get(data);
  if (!m) {
    m = {};
    for (const n of Object.values(data.nodes)) if (n.shapes.length) m[n.id] = n.shapes.map((s) => s.id);
    ownerCache.set(data, m);
  }
  return m;
}

let memo: { key: unknown[]; value: CarStatus } | null = null;

export function useCarStatus(): CarStatus | null {
  const data = useStore((s) => s.data);
  const car = useStore((s) => s.car);
  const diag = useStore((s) => s.diag);
  const log = useGarage((s) => s.log);
  const miles = useGarage((s) => s.mileage?.value ?? null);
  return useMemo(() => {
    if (!data || !car) return null;
    const key = [data, car, diag, log, miles];
    if (memo && memo.key.every((k, i) => k === key[i])) return memo.value;
    memo = { key, value: computeStatus(data, car, diag, log, miles) };
    return memo.value;
  }, [data, car, diag, log, miles]);
}
