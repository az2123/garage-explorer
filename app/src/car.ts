// Shapes of data/my_car.json and data/diagnose.json (built by ingest/build_my_car.py
// from the maintenance record, the scan transcription and the hand-authored maps).
import type { Source } from './types';

/** A statement from the record itself carries kind "record". */
export type AnySource = Source | { kind: 'record'; section?: number; note?: string };

export type Status =
  | 'replaced'
  | 'completed'
  | 'planned'
  | 'recommended'
  | 'inspect'
  | 'unconfirmed'
  | 'overdue'
  | 'open issue';

export type MdBlock =
  | { type: 'p'; text: string }
  | { type: 'h3'; text: string }
  | { type: 'list'; items: { text: string; checked: boolean | null }[] }
  | { type: 'table'; head: string[]; rows: string[][] };

export interface RecordSection {
  n: number | null;
  title: string;
  blocks: MdBlock[];
}

export interface ScanFile {
  file: string;
  url: string;
}

export interface StatusItem {
  id: string;
  title: string;
  status: Status;
  /** done, and the record also plans the next one */
  plannedNext: boolean;
  /** the record's own wording */
  statusText: string;
  details: string;
  dates: string[];
  dateInferred: boolean;
  mileage: number | null;
  partNumbers: string[];
  nodes: string[];
  shapes: string[];
  /** numbers of the scanned visits that document it */
  visits: number[];
  evidence: 'scan' | 'record';
}

export interface Visit {
  n?: number | null;
  date: string | null;
  dateText: string;
  odometer: number | null;
  odometerText: string;
  shop: string;
  work: string;
  parts: string;
  files: ScanFile[];
  nodes: string[];
  source: 'scan' | 'record';
  note?: string;
}

export interface Spec {
  label: string;
  value: string;
  note?: string;
  source: AnySource;
}

export interface Step {
  text: string;
  source: AnySource;
}

export interface PlanLine {
  id: string;
  text: string;
  checkedInRecord: boolean;
  nodes: string[];
  shapes: string[];
  preset?: string | null;
  procedures: { page: number; label: string }[];
  specs: Spec[];
  steps: Step[];
  notes: string[];
  logTitle: string;
  /** what a tick writes to the log: work done, a check made, or just a note */
  logKind: 'service' | 'check' | 'note';
  issue?: string | null;
}

export interface Interval {
  id: string;
  service: string;
  /** the record's wording */
  interval: string;
  nodes: string[];
  shapes: string[];
  every?: { months?: number; miles?: number } | null;
  last?: { date?: string; miles?: number; basis: string; approx?: boolean } | null;
  /** dated = has a due date; habit = a routine with no date; event = after some event */
  kind: 'dated' | 'habit' | 'event';
  uncertain: boolean;
  manual?: { text: string; pages: number[] } | null;
  note?: string | null;
}

export interface Conflict {
  title: string;
  detail: string;
  kind?: string;
  files?: ScanFile[];
  nodes?: string[];
}

export interface WheelSet {
  title: string;
  head?: string[];
  rows: string[][];
  notes: string[];
}

export interface MyCar {
  schema: number;
  record: { file: string; hash: string; title: string; updated: string | null; intro: string; sections: RecordSection[] };
  overview: Record<string, string>;
  mileage: { value: number | null; source: string };
  mods: { text: string; nodes: string[]; replaces?: string | null; aftermarket: boolean }[];
  items: StatusItem[];
  oilLog: { odometer: number | null; odometerText: string; text: string; approx: boolean }[];
  wheels: {
    sets: WheelSet[];
    pressures: { use: string; front: string; rear: string }[];
    pressureNotes: string[];
    nodes: string[];
    shapes: string[];
    lugBolts: Spec[];
    manualPressures: Spec[];
    checks: string[];
  };
  plan: { title: string; groups: { title: string; lines: PlanLine[] }[]; notes: string[] };
  priorities: { priority: string; item: string; approach: string; nodes: string[]; issue?: string | null }[];
  intervals: Interval[];
  eventReminders: { id: string; when: string; text: string; nodes: string[]; source: AnySource }[];
  narrative: { section: number; title: string; nodes: string[] }[];
  history: Visit[];
  findings: string[];
  mileageTimeline: { date: string; miles: number | null; text: string }[];
  unreadable: string[];
  claims: { claim: string; evidence: string; status: string }[];
  scans: { files: ScanFile[]; notTranscribed: ScanFile[]; otherDocuments: string[]; hash: string | null };
  conflicts: Conflict[];
  gaps: string;
  warnings: string[];
}

// ---------------------------------------------------------------- diagnose

export interface Cause {
  id: string;
  title: string;
  /** starting weight before any test is answered; higher = more likely */
  base: number;
  why: string;
  nodes: string[];
  shapes: string[];
  source: AnySource;
}

export interface IssueStep {
  id: string;
  title: string;
  how: string;
  nodes: string[];
  shapes: string[];
  pages?: { page: number; label: string }[];
  source: AnySource;
  /** a plain tick-box when there are no options */
  options?: { id: string; label: string; means: string; points?: Record<string, number> }[];
  group?: string;
}

export interface Issue {
  id: string;
  title: string;
  state: 'open' | 'resolved';
  summary: string;
  recordSections: number[];
  recordCheck: string;
  nodes: string[];
  tintNodes: string[];
  shapes: string[];
  facts?: { text: string; source: AnySource }[];
  causes?: Cause[];
  steps?: IssueStep[];
  /** resolved issues: what fixed it and what to keep an eye on */
  resolution?: string;
  watch?: string;
  preset?: string;
}

export interface Symptom {
  id: string;
  title: string;
  keywords: string[];
  issue?: string;
  candidates: { title: string; why: string; check: string; nodes: string[]; shapes: string[]; pages?: { page: number; label: string }[]; source: AnySource }[];
}

export interface WeakPoint {
  id: string;
  title: string;
  /** 1 = nuisance, 2 = costly, 3 = can destroy the engine or strand the car */
  severity: 1 | 2 | 3;
  what: string;
  signs: string;
  nodes: string[];
  shapes: string[];
  /** manual = the manual itself treats it as a known problem; general = it does not */
  source: AnySource;
  manualSays?: string;
  checkPages?: { page: number; label: string }[];
  myCar?: string;
}

export interface DtcInfo {
  page: number;
  title: string;
  causes: string[];
  parts: { node: string; why: string; last: boolean }[];
  /** placeholders of those parts */
  shapes: string[];
}

export interface Diagnose {
  schema: number;
  issues: Issue[];
  symptoms: Symptom[];
  weakPoints: WeakPoint[];
  dtcs: Record<string, DtcInfo>;
}

/** What the panel shows instead of a hierarchy node. */
export type Task =
  | { kind: 'plan' }
  | { kind: 'issue'; id: string }
  | { kind: 'symptom'; id: string }
  | { kind: 'dtc'; code: string }
  | { kind: 'wheels' }
  | { kind: 'history' }
  | { kind: 'record'; section?: number }
  | { kind: 'weak'; id?: string }
  | { kind: 'export' }
  | { kind: 'packs' };

export function taskTitle(t: Task, car: MyCar | null, diag: Diagnose | null): string {
  switch (t.kind) {
    case 'plan':
      return car?.plan.title.replace(/ plan$/i, '') ?? 'Service plan';
    case 'issue':
      return diag?.issues.find((i) => i.id === t.id)?.title ?? 'Issue';
    case 'symptom':
      return diag?.symptoms.find((s) => s.id === t.id)?.title ?? 'Symptom';
    case 'dtc':
      return `Fault code ${t.code}`;
    case 'wheels':
      return 'Wheels and tires';
    case 'history':
      return 'Service history';
    case 'record':
      return 'Maintenance record';
    case 'weak':
      return 'Known weak points';
    case 'export':
      return 'Export';
    case 'packs':
      return 'Job packs';
  }
}
