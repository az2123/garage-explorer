// The "My car" tab: service status, the next service checklist, reminders,
// wheels and tires, the scanned history and the record itself.
import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../store';
import { hasManual } from '../nav';
import { CAR } from '../carIdentity';
import type { MyCar, PlanLine } from '../car';
import type { PresetId } from '../types';
import { today, useGarage } from '../garage';
import { fmtDate, TINTS, TINT_COLOR, TINT_LABEL, useCarStatus, type Tint } from '../status';
import { Blocks, Dot, Md, NodeChips, PageButtons, ScanThumbs, Section, Src } from './carbits';
import { PRESET_ORDER } from '../views';

const planName = (car: MyCar) => car.plan.title.replace(/ plan$/i, '');
const allLines = (car: MyCar) => car.plan.groups.flatMap((g) => g.lines);

export function OverlayToggle() {
  const overlay = useStore((s) => s.overlay);
  const setOverlay = useStore((s) => s.setOverlay);
  const status = useCarStatus();
  const counts = useMemo(() => {
    const c: Record<Tint, number> = { red: 0, amber: 0, blue: 0, green: 0 };
    for (const s of Object.values(status?.byNode ?? {})) c[s.tint]++;
    return c;
  }, [status]);
  const on = overlay === 'status';
  return (
    <div className="overlaybox">
      <button className={`toggle ${on ? 'on' : ''}`} onClick={() => setOverlay(on ? 'none' : 'status')} aria-pressed={on}>
        <span className="sw" />
        Colour the car by service status
      </button>
      <ul className="legend">
        {TINTS.map((t) => (
          <li key={t}>
            <i className="dot" style={{ background: TINT_COLOR[t] }} />
            {TINT_LABEL[t]} <b>{counts[t]}</b>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Mileage() {
  const car = useStore((s) => s.car)!;
  const mine = useGarage((s) => s.mileage);
  const setMileage = useGarage((s) => s.setMileage);
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState('');
  const shown = mine?.value ?? car.mileage.value;
  return (
    <p className="mileage">
      <b>{shown != null ? `${shown.toLocaleString()} mi` : 'Mileage unknown'}</b>{' '}
      <small>{mine ? `entered ${fmtDate(mine.date)}` : 'last recorded in your record'}</small>{' '}
      {editing ? (
        <span className="inline">
          <input inputMode="numeric" value={val} onChange={(e) => setVal(e.target.value)} placeholder="Odometer" aria-label="Current mileage" autoFocus />
          <button
            className="mini"
            onClick={() => {
              const n = Number(val.replace(/\D/g, ''));
              if (n > 0) setMileage(n, today());
              setEditing(false);
            }}
          >
            Save
          </button>
        </span>
      ) : (
        <button className="mini" onClick={() => setEditing(true)}>
          Update
        </button>
      )}
    </p>
  );
}

export function MyCarHome() {
  const data = useStore((s) => s.data)!;
  const car = useStore((s) => s.car)!;
  const diag = useStore((s) => s.diag);
  const open = useStore((s) => s.open);
  const hover = useStore((s) => s.hover);
  const openTask = useStore((s) => s.openTask);
  const checks = useGarage((s) => s.checks);
  const status = useCarStatus();
  const lines = allLines(car);
  const done = lines.filter((l) => checks[`plan:${l.id}`]?.done).length;
  const openIssues = (diag?.issues ?? []).filter((i) => i.state === 'open');
  const attention = useMemo(
    () =>
      Object.entries(status?.byNode ?? {})
        .filter(([id, s]) => (s.tint === 'red' || s.tint === 'amber') && data.nodes[id])
        .sort((a, b) => (a[1].tint === b[1].tint ? data.nodes[a[0]].name.localeCompare(data.nodes[b[0]].name) : a[1].tint === 'red' ? -1 : 1)),
    [status, data],
  );
  const dated = (status?.reminders ?? []).filter((r) => r.state !== 'none');
  const habits = (status?.reminders ?? []).filter((r) => r.state === 'none');

  return (
    <>
      <h2>{car.overview.Model ?? data.vehicle.name}</h2>
      <p className="muted small">
        VIN {car.overview.VIN?.split(' ')[0]} · record updated {fmtDate(car.record.updated)}. The record is read as written and never edited by the app.
      </p>
      <Mileage />
      <OverlayToggle />

      <h3>{planName(car)}</h3>
      <button className="jobcard" onClick={() => openTask({ kind: 'plan' })}>
        <span>
          <b>Open the checklist</b>
          <small>
            {done} of {lines.length} lines done · each line shows its part, manual procedure and torques
          </small>
          <span className="bar">
            <i style={{ width: `${(100 * done) / Math.max(1, lines.length)}%` }} />
          </span>
        </span>
        <span className="go">›</span>
      </button>

      {openIssues.length > 0 && (
        <>
          <h3>
            Open issues <span className="count">{openIssues.length}</span>
          </h3>
          <ul className="systems kids">
            {openIssues.map((i) => (
              <li key={i.id}>
                <button onClick={() => openTask({ kind: 'issue', id: i.id })}>
                  <Dot tint="red" />
                  <span>
                    <b>{i.title}</b>
                    <small>{i.summary}</small>
                  </span>
                  <span className="go">›</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      <h3>
        Needs attention <span className="count">{attention.length}</span>
      </h3>
      <ul className="systems kids tight">
        {attention.map(([id, s]) => (
          <li key={id}>
            <button onClick={() => open(id)} onPointerEnter={() => hover(id)} onPointerLeave={() => hover(null)}>
              <Dot tint={s.tint} />
              <span>
                <b>{data.nodes[id].name}</b>
                {s.reasons
                  .filter((r) => r.tint === s.tint)
                  .slice(0, 2)
                  .map((r, k) => (
                    <small key={k}>{r.text}</small>
                  ))}
              </span>
              <span className="go">›</span>
            </button>
          </li>
        ))}
      </ul>

      <h3>Service reminders</h3>
      <ul className="status">
        {dated.map((r) => (
          <li key={r.interval.id}>
            {r.tint ? <Dot tint={r.tint} /> : <Dot tint="green" title="Not due" />}
            <span>
              <b>
                {r.interval.service}: {r.text}
              </b>
              <small>
                Your record: <Md text={r.interval.interval} />
              </small>
              {r.interval.manual && (
                <small>
                  Manual: {r.interval.manual.text} <Src source={{ kind: 'manual', pages: r.interval.manual.pages }} />
                </small>
              )}
              {r.last && (
                <small>
                  Last: {r.last.date ? fmtDate(r.last.date) : 'no date'} ({r.last.basis})
                </small>
              )}
              {r.interval.note && <small>{r.interval.note}</small>}
              <NodeChips ids={r.interval.nodes.slice(0, 2)} />
            </span>
          </li>
        ))}
      </ul>
      <Section title="Routines without a date" count={habits.length + car.eventReminders.length}>
        <ul className="status">
          {habits.map((r) => (
            <li key={r.interval.id}>
              <i className="dot none" />
              <span>
                <b>{r.interval.service}</b>
                <small>
                  <Md text={r.interval.interval} />
                </small>
                {r.interval.manual && (
                  <small>
                    Manual: {r.interval.manual.text} <Src source={{ kind: 'manual', pages: r.interval.manual.pages }} />
                  </small>
                )}
                {r.interval.note && <small>{r.interval.note}</small>}
              </span>
            </li>
          ))}
          {car.eventReminders.map((e) => (
            <li key={e.id}>
              <i className="dot none" />
              <span>
                <b>{e.when}</b>
                <small>
                  {e.text} <Src source={e.source} />
                </small>
                <NodeChips ids={e.nodes.slice(0, 2)} />
              </span>
            </li>
          ))}
        </ul>
      </Section>

      <h3>More</h3>
      <ul className="systems kids">
        <li>
          <button onClick={() => openTask({ kind: 'wheels' })}>
            <span>
              <b>Wheels and tires</b>
              <small>Both wheel sets, offsets, pressures and the wheel-bolt procedure</small>
            </span>
            <span className="go">›</span>
          </button>
        </li>
        <li>
          <button onClick={() => openTask({ kind: 'history' })}>
            <span>
              <b>Service history</b>
              <small>
                {car.history.length} entries from {car.scans.files.length} invoice scans and your record
              </small>
            </span>
            <span className="go">›</span>
          </button>
        </li>
        <li>
          <button onClick={() => openTask({ kind: 'record' })}>
            <span>
              <b>The maintenance record</b>
              <small>All {car.record.sections.length} sections as written, plus conflicts and gaps</small>
            </span>
            {car.conflicts.length > 0 && <span className="b warn">{car.conflicts.length} conflicts</span>}
            <span className="go">›</span>
          </button>
        </li>
        {/* a pack is a job's manual pages: with no manual there is nothing to put in one */}
        {hasManual(data) && (
          <li>
            <button onClick={() => openTask({ kind: 'packs' })}>
              <span>
                <b>Job packs for the garage</b>
                <small>Download a job's manual pages to the phone or tablet for use without a connection</small>
              </span>
              <span className="go">›</span>
            </button>
          </li>
        )}
        <li>
          <button onClick={() => openTask({ kind: 'export' })}>
            <span>
              <b>Export notes and log</b>
              <small>Text to paste into the record, and a JSON backup</small>
            </span>
            <span className="go">›</span>
          </button>
        </li>
      </ul>
    </>
  );
}

// ---------------------------------------------------------------- the service checklist

function Specs({ rows }: { rows: PlanLine['specs'] }) {
  if (!rows.length) return null;
  return (
    <ul className="rows specs">
      {rows.map((s, i) => (
        <li key={i}>
          <b className="val">{s.value}</b>
          <span className="what">
            {s.label}
            {s.note && <small>{s.note}</small>}
          </span>
          <span className="cite">
            <Src source={s.source} />
          </span>
        </li>
      ))}
    </ul>
  );
}

export function PlanView() {
  const car = useStore((s) => s.car)!;
  const manual = useStore((s) => s.data !== null && hasManual(s.data));
  const openTask = useStore((s) => s.openTask);
  const setHighlight = useStore((s) => s.setHighlight);
  const setPreset = useStore((s) => s.setPreset);
  const checks = useGarage((s) => s.checks);
  const log = useGarage((s) => s.log);
  const setCheck = useGarage((s) => s.setCheck);
  const addLog = useGarage((s) => s.addLog);
  const updateLog = useGarage((s) => s.updateLog);
  const deleteLog = useGarage((s) => s.deleteLog);
  const status = useCarStatus();
  const lines = allLines(car);
  const [openId, setOpenId] = useState<string | null>(null);
  const [date, setDate] = useState(today());
  const [miles, setMiles] = useState('');
  const mileage = miles ? Number(miles.replace(/\D/g, '')) : (status?.mileage ?? null);
  const done = lines.filter((l) => checks[`plan:${l.id}`]?.done).length;

  // Pick out the open line's parts in 3D; with no line open, everything the service touches.
  useEffect(() => {
    const line = lines.find((l) => l.id === openId);
    setHighlight(line ? line.shapes : [...new Set(lines.flatMap((l) => l.shapes))]);
    if (line?.preset && (PRESET_ORDER as string[]).includes(line.preset)) setPreset(line.preset as PresetId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId, car]);
  useEffect(() => () => setHighlight([]), [setHighlight]);

  const tick = (l: PlanLine, on: boolean) => {
    setCheck(`plan:${l.id}`, on, date, mileage);
    if (on) addLog({ id: `plan-${l.id}`, date, mileage, title: l.logTitle, detail: log[`plan-${l.id}`]?.detail ?? '', nodes: l.nodes, kind: l.logKind, plan: l.id, deleted: false });
    else deleteLog(`plan-${l.id}`);
  };

  return (
    <>
      <h2>{planName(car)}</h2>
      <p className="muted small">
        From section 16 of your record. Ticking a line writes it to the app's service log with the date and mileage below. The record file is not
        changed; use Export to get text you can paste into it.
      </p>
      <div className="pair when">
        <label>
          Date of the work
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label>
          Mileage
          <input inputMode="numeric" value={miles} placeholder={status?.mileage != null ? String(status.mileage) : 'odometer'} onChange={(e) => setMiles(e.target.value)} />
        </label>
      </div>
      <p className="progress">
        <b>
          {done} of {lines.length} done
        </b>
        <span className="bar">
          <i style={{ width: `${(100 * done) / Math.max(1, lines.length)}%` }} />
        </span>
      </p>

      {car.plan.groups.map((g) => (
        <div key={g.title}>
          {g.title && <h3>{g.title}</h3>}
          <ul className="checklist">
            {g.lines.map((l) => {
              const c = checks[`plan:${l.id}`];
              const isOpen = openId === l.id;
              const entry = log[`plan-${l.id}`];
              return (
                <li key={l.id} className={`${c?.done ? 'done' : ''} ${isOpen ? 'open' : ''}`}>
                  <div className="line">
                    <label className="tick">
                      <input type="checkbox" checked={Boolean(c?.done)} onChange={(e) => tick(l, e.target.checked)} aria-label={`Done: ${l.logTitle}`} />
                      <span />
                    </label>
                    <button className="linebody" onClick={() => setOpenId(isOpen ? null : l.id)} aria-expanded={isOpen}>
                      <b>
                        <Md text={l.text} />
                      </b>
                      <small>
                        {c?.done
                          ? `Done ${fmtDate(c.date)}${c.mileage != null ? ` at ${c.mileage.toLocaleString()} mi` : ''}`
                          : [l.procedures.length ? `${l.procedures.length} manual ${l.procedures.length === 1 ? 'page' : 'pages'}` : null, l.specs.length ? `${l.specs.length} specs` : null]
                              .filter(Boolean)
                              .join(' · ') || 'No manual procedure applies'}
                      </small>
                    </button>
                    <span className="chev">{isOpen ? '▾' : '▸'}</span>
                  </div>
                  {isOpen && (
                    <div className="linedetail">
                      <NodeChips ids={l.nodes} label="Parts" />
                      {l.procedures.length > 0 && <h4>Manual procedure</h4>}
                      <PageButtons pages={l.procedures} />
                      {l.specs.length > 0 && <h4>Torques, fluids and limits</h4>}
                      <Specs rows={l.specs} />
                      {l.steps.length > 0 && <h4>Key steps</h4>}
                      {l.steps.length > 0 && (
                        <ol className="steps">
                          {l.steps.map((s, i) => (
                            <li key={i}>
                              {s.text} <Src source={s.source} />
                            </li>
                          ))}
                        </ol>
                      )}
                      {l.notes.map((n, i) => (
                        <p key={i} className="note">
                          <Md text={n} />
                        </p>
                      ))}
                      {l.issue && (
                        <button className="ghostbtn" onClick={() => openTask({ kind: 'issue', id: l.issue! })}>
                          Open the guided checks for this issue ›
                        </button>
                      )}
                      {c?.done && entry && !entry.deleted && (
                        <label className="lognote">
                          Note for the log (quantities, findings, part numbers)
                          <input value={entry.detail} onChange={(e) => updateLog(entry.id, { detail: e.target.value })} />
                        </label>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}
      {car.plan.notes.map((n, i) => (
        <p key={i} className="muted small">
          <Md text={n} />
        </p>
      ))}
      <div className="btnrow">
        {manual && (
          <button className="ghostbtn" onClick={() => openTask({ kind: 'packs' })}>
            Take it to the garage (job pack) ›
          </button>
        )}
        <button className="ghostbtn" onClick={() => openTask({ kind: 'export' })}>
          Export for the record ›
        </button>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- wheels and tires

export function WheelsView() {
  const car = useStore((s) => s.car)!;
  const setHighlight = useStore((s) => s.setHighlight);
  const w = car.wheels;
  useEffect(() => {
    setHighlight(w.shapes);
    return () => setHighlight([]);
  }, [w, setHighlight]);
  const events = car.eventReminders.filter((e) => e.nodes.some((n) => w.nodes.includes(n)));
  return (
    <>
      <h2>Wheels and tires</h2>
      <p className="muted small">From sections 10 and 11 of your record. Offsets and diameters are calculated from the stated sizes, not measured.</p>
      {w.sets.map((s) => (
        <div key={s.title}>
          <h3>{s.title}</h3>
          {s.head && <Blocks blocks={[{ type: 'table', head: s.head, rows: s.rows }]} />}
          {s.notes.map((n, i) => (
            <p key={i} className="small">
              <Md text={n} />
            </p>
          ))}
        </div>
      ))}

      <h3>Tire pressures</h3>
      {w.manualPressures.length > 0 && (
        <>
          <h4>From the service manual</h4>
          <Specs rows={w.manualPressures} />
        </>
      )}
      <h4>From your record</h4>
      <div className="tablewrap">
        <table className="mdtable">
          <thead>
            <tr>
              <th>Use</th>
              <th>Front</th>
              <th>Rear</th>
            </tr>
          </thead>
          <tbody>
            {w.pressures.map((p) => {
              const factory = /door-label/i.test(p.use);
              return (
                <tr key={p.use}>
                  <td>
                    {p.use}
                    <small className={factory ? 'ev' : 'warn'}>{factory ? `${CAR.make} door label` : `aftermarket starting point, not ${CAR.make} spec`}</small>
                  </td>
                  <td>{p.front}</td>
                  <td>{p.rear}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {w.pressureNotes.map((n, i) => (
        <p key={i} className="small muted">
          <Md text={n} />
        </p>
      ))}

      <h3>Wheel bolts</h3>
      <Specs rows={w.lugBolts} />
      {events.length > 0 && (
        <ul className="status">
          {events.map((e) => (
            <li key={e.id}>
              <Dot tint="blue" />
              <span>
                <b>{e.when}</b>
                <small>
                  {e.text} <Src source={e.source} />
                </small>
              </span>
            </li>
          ))}
        </ul>
      )}
      {w.checks.length > 0 && (
        <>
          <h4>Still to verify once</h4>
          <ul className="mdlist">
            {w.checks.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ul>
        </>
      )}
      <NodeChips ids={w.nodes} label="Part cards" />
    </>
  );
}

// ---------------------------------------------------------------- history, record

export function HistoryView() {
  const car = useStore((s) => s.car)!;
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const visits = useMemo(
    () => [...car.history].reverse().filter((v) => !needle || `${v.work} ${v.parts} ${v.shop} ${v.dateText}`.toLowerCase().includes(needle)),
    [car, needle],
  );
  return (
    <>
      <h2>Service history</h2>
      <p className="muted small">
        Prior-owner visits are transcribed from the invoice scans in <code>service records/</code>; each entry shows its scan. Entries marked “from the
        record” have no scan yet.
      </p>
      <input className="filter" type="search" placeholder="Filter by work, part number or shop" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter history" />
      <ul className="visits">
        {visits.map((v, i) => (
          <li key={i}>
            <b>
              {v.date ? fmtDate(v.date) : v.dateText}
              {v.odometer ? ` · ${v.odometer.toLocaleString()} mi` : /\d/.test(v.odometerText) ? ` · ${v.odometerText.replace(/"/g, '')} mi` : v.odometerText === '?' ? ' · mileage not recorded' : ''}
            </b>
            <small>{v.shop}</small>
            <p>
              <Md text={v.work} />
            </p>
            {v.parts && v.parts !== '—' && (
              <small className="pn">
                <Md text={v.parts} />
              </small>
            )}
            {v.note && <small className="ev">{v.note}</small>}
            <ScanThumbs files={v.files} caption={`${v.shop.split(',')[0]} ${v.date ?? ''}`} />
            <NodeChips ids={v.nodes} />
          </li>
        ))}
        {visits.length === 0 && <li className="muted small">Nothing matches “{q}”.</li>}
      </ul>
      <Section title="Findings and work quoted but not done" count={car.findings.length}>
        <ul className="mdlist">
          {car.findings.map((f, i) => (
            <li key={i}>
              <Md text={f} />
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Your list checked against the scans" count={car.claims.length}>
        <Blocks blocks={[{ type: 'table', head: ['Owner claim', 'Scan evidence', 'Status'], rows: car.claims.map((c) => [c.claim, c.evidence, c.status]) }]} />
      </Section>
      <Section title="Mileage timeline" count={car.mileageTimeline.length}>
        <ul className="mdlist">
          {car.mileageTimeline.map((m) => (
            <li key={m.date}>
              {fmtDate(m.date)}: {m.text}
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Unreadable or ambiguous in the scans" count={car.unreadable.length}>
        <ul className="mdlist">
          {car.unreadable.map((f, i) => (
            <li key={i}>
              <Md text={f} />
            </li>
          ))}
        </ul>
      </Section>
      {car.scans.notTranscribed.length > 0 && (
        <Section title="Scans not transcribed yet" count={car.scans.notTranscribed.length} open>
          <ScanThumbs files={car.scans.notTranscribed} caption="Not transcribed" />
        </Section>
      )}
    </>
  );
}

export function RecordView() {
  const car = useStore((s) => s.car)!;
  return (
    <>
      <h2>The maintenance record</h2>
      <p className="muted small">
        <code>{car.record.file}</code>, updated {fmtDate(car.record.updated)}, shown as written. The app never edits this file.
      </p>
      <h3>
        Conflicts and gaps <span className="count">{car.conflicts.length}</span>
      </h3>
      <ul className="status">
        {car.conflicts.map((c, i) => (
          <li key={i}>
            <Dot tint="amber" />
            <span>
              <b>{c.title}</b>
              <small>
                <Md text={c.detail} />
              </small>
              {c.files && <ScanThumbs files={c.files} caption={c.title} />}
              {c.nodes && <NodeChips ids={c.nodes} />}
            </span>
          </li>
        ))}
      </ul>
      {car.gaps && (
        <Section title="What the record says is still unknown (§20)">
          <p className="small">
            <Md text={car.gaps} />
          </p>
        </Section>
      )}
      {car.warnings.length > 0 && (
        <Section title="Lines the app could not place on a part" count={car.warnings.length}>
          <ul className="mdlist">
            {car.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </Section>
      )}
      <h3>Sections</h3>
      {car.record.sections.map((s) => (
        <Section key={s.n ?? s.title} title={`${s.n ? `${s.n}. ` : ''}${s.title}`}>
          <div className="recordtext">
            <Blocks blocks={s.blocks} />
          </div>
        </Section>
      ))}
    </>
  );
}
