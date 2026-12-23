// "On this car": what the maintenance record, the scans and the app's own log
// say about one part, shown on its card next to the manual's procedure.
import { useState } from 'react';
import { useStore } from '../store';
import type { HNode, Hierarchy } from '../types';
import { liveLog, today, useGarage, type LogEntry } from '../garage';
import { fmtDate, STATUS_TINT, useCarStatus } from '../status';
import { Blocks, Dot, Md, ScanThumbs, Section, Src } from './carbits';

/** This node and, for an assembly or system, every part below it. */
function family(data: Hierarchy, node: HNode): Set<string> {
  const out = new Set<string>();
  const walk = (id: string) => {
    out.add(id);
    data.nodes[id]?.children.forEach(walk);
  };
  walk(node.id);
  return out;
}

export function NotesAndLog({ node }: { node: HNode }) {
  const note = useGarage((s) => s.notes[node.id]?.text ?? '');
  const setNote = useGarage((s) => s.setNote);
  const log = useGarage((s) => s.log);
  const addLog = useGarage((s) => s.addLog);
  const deleteLog = useGarage((s) => s.deleteLog);
  const sync = useGarage((s) => s.sync);
  const miles = useCarStatus()?.mileage ?? null;
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState({ date: today(), mileage: '', title: '', detail: '', kind: 'service' as LogEntry['kind'] });
  const mine = liveLog(log).filter((e) => e.nodes.includes(node.id));

  const save = () => {
    if (!draft.title.trim()) return;
    addLog({
      date: draft.date || today(),
      mileage: draft.mileage ? Number(draft.mileage.replace(/\D/g, '')) : null,
      title: draft.title.trim(),
      detail: draft.detail.trim(),
      nodes: [node.id],
      kind: draft.kind,
    });
    setAdding(false);
    setDraft({ date: today(), mileage: '', title: '', detail: '', kind: 'service' });
  };

  return (
    <>
      <h3>
        My notes and service log
        <small className="sync">{sync === 'saved' ? 'saved on this PC' : sync === 'saving' ? 'saving…' : sync === 'offline' ? 'saved in this browser only' : ''}</small>
      </h3>
      <textarea
        className="note-input"
        value={note}
        placeholder={`Notes on ${node.name.toLowerCase()} (kept in the app, not in the record)`}
        aria-label={`Notes on ${node.name}`}
        onChange={(e) => setNote(node.id, e.target.value)}
        rows={note ? Math.min(8, note.split('\n').length + 1) : 2}
      />
      {mine.length > 0 && (
        <ul className="log">
          {mine.map((e) => (
            <li key={e.id}>
              <Dot tint={e.kind === 'service' || e.kind === 'check' ? 'green' : 'blue'} title={e.kind} />
              <span>
                <b>{e.title}</b>
                <small>
                  {fmtDate(e.date)}
                  {e.mileage != null ? ` · ${e.mileage.toLocaleString()} mi` : ''} · {e.kind}
                  {e.plan ? ' · from the service checklist' : ''}
                </small>
                {e.detail && <small className="detail">{e.detail}</small>}
              </span>
              <button className="mini" onClick={() => deleteLog(e.id)} aria-label={`Delete log entry ${e.title}`}>
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
      {adding ? (
        <div className="logform">
          <label>
            What was done
            <input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} placeholder="e.g. Replaced, inspected, topped up 0.4 L" autoFocus />
          </label>
          <div className="pair">
            <label>
              Date
              <input type="date" value={draft.date} onChange={(e) => setDraft({ ...draft, date: e.target.value })} />
            </label>
            <label>
              Mileage
              <input inputMode="numeric" value={draft.mileage} placeholder={miles != null ? String(miles) : ''} onChange={(e) => setDraft({ ...draft, mileage: e.target.value })} />
            </label>
            <label>
              Kind
              <select value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value as LogEntry['kind'] })}>
                <option value="service">Work done</option>
                <option value="check">Inspection</option>
                <option value="topup">Top-up</option>
                <option value="note">Note</option>
              </select>
            </label>
          </div>
          <label>
            Details (product, part number, quantities, findings)
            <input value={draft.detail} onChange={(e) => setDraft({ ...draft, detail: e.target.value })} />
          </label>
          <div className="pair">
            <button className="primary slim" onClick={save} disabled={!draft.title.trim()}>
              Save entry
            </button>
            <button className="ghostbtn" onClick={() => setAdding(false)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button className="ghostbtn" onClick={() => setAdding(true)}>
          + Add a log entry
        </button>
      )}
    </>
  );
}

export function OnThisCar({ data, node }: { data: Hierarchy; node: HNode }) {
  const car = useStore((s) => s.car);
  const diag = useStore((s) => s.diag);
  const openTask = useStore((s) => s.openTask);
  const status = useCarStatus();
  if (!car || node.notFitted) return null;
  const ids = node.kind === 'part' ? new Set([node.id]) : family(data, node);
  const has = (nodes: string[]) => nodes.some((n) => ids.has(n));
  const direct = (nodes: string[]) => nodes.includes(node.id);

  const items = car.items.filter((i) => has(i.nodes));
  const mods = car.mods.filter((m) => m.aftermarket && has(m.nodes));
  const issues = (diag?.issues ?? []).filter((i) => has(i.nodes));
  const weak = (diag?.weakPoints ?? []).filter((w) => has(w.nodes));
  const reminders = (status?.reminders ?? []).filter((r) => has(r.interval.nodes));
  const events = car.eventReminders.filter((e) => has(e.nodes));
  const lines = car.plan.groups.flatMap((g) => g.lines).filter((l) => has(l.nodes));
  const prios = car.priorities.filter((p) => has(p.nodes));
  const stories = car.narrative.filter((n) => direct(n.nodes) || (node.kind !== 'part' && has(n.nodes)));
  const visits = car.history.filter((v) => has(v.nodes));
  const visitByN = new Map(car.history.filter((v) => v.n != null).map((v) => [v.n!, v]));
  const anything = items.length || mods.length || issues.length || weak.length || reminders.length || events.length || lines.length || prios.length || stories.length || visits.length;
  const isGroup = node.kind !== 'part';

  return (
    <section className="mine">
      {anything ? (
        <h3 className="minehead">
          On this car
          <small>from your maintenance record{car.record.updated ? `, ${fmtDate(car.record.updated)}` : ''}</small>
        </h3>
      ) : null}

      {mods.map((m, i) => (
        <p key={i} className="note am">
          <span className="tag am">aftermarket</span> <Md text={m.text} />
          {m.replaces ? <small> Replaces: {m.replaces}.</small> : null}
        </p>
      ))}

      {issues
        .filter((i) => i.state === 'open')
        .map((i) => (
          <button key={i.id} className="issue open" onClick={() => openTask({ kind: 'issue', id: i.id })}>
            <Dot tint="red" />
            <span>
              <b>Open issue: {i.title}</b>
              <small>{i.summary}</small>
            </span>
            <span className="go">Guide ›</span>
          </button>
        ))}

      {items.length > 0 && (
        <ul className="status">
          {items.map((it) => {
            const scans = it.visits.flatMap((n) => visitByN.get(n)?.files ?? []);
            // Work logged in the app after the record's date takes this line out of the status colours.
            const live = it.nodes.some((n) => status?.byNode[n]?.reasons.some((r) => r.kind === 'item' && r.ref === it.id));
            return (
              <li key={it.id}>
                {live || !status ? <Dot tint={it.plannedNext ? 'blue' : STATUS_TINT[it.status]} /> : <i className="dot none" title="Superseded by the app's log" />}
                <span>
                  <b>
                    {isGroup || it.nodes.length > 1 ? `${it.title}: ` : ''}
                    <Md text={it.statusText} />
                  </b>
                  {it.details && (
                    <small>
                      <Md text={it.details} />
                    </small>
                  )}
                  <small className="ev">
                    {it.evidence === 'scan'
                      ? 'Documented by an invoice scan.'
                      : ['replaced', 'completed'].includes(it.status)
                        ? 'As stated in the record; no invoice scan.'
                        : 'From the record.'}
                    {it.dateInferred ? ' Date inferred, not documented.' : ''}
                    {!live && status ? ' A later entry in the app log covers this; the record itself has not been updated.' : ''}
                  </small>
                  <ScanThumbs files={scans} caption={it.title} />
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {lines.map((l) => (
        <button key={l.id} className="issue" onClick={() => openTask({ kind: 'plan' })}>
          <Dot tint="blue" />
          <span>
            <b>In the {car.plan.title.replace(/ plan$/i, '')}</b>
            <small>
              <Md text={l.text} />
            </small>
          </span>
          <span className="go">Checklist ›</span>
        </button>
      ))}

      {(reminders.length > 0 || events.length > 0) && (
        <ul className="status">
          {reminders.map((r) => (
            <li key={r.interval.id}>
              {r.tint ? <Dot tint={r.tint} /> : <i className="dot none" />}
              <span>
                <b>
                  {r.interval.service}: {r.state === 'none' ? <Md text={r.interval.interval} /> : r.text}
                </b>
                {r.state !== 'none' && (
                  <small>
                    Your record: <Md text={r.interval.interval} />
                  </small>
                )}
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
              </span>
            </li>
          ))}
          {events.map((e) => (
            <li key={e.id}>
              <i className="dot none" />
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

      {prios.length > 0 && (
        <ul className="status">
          {prios.map((p, i) => (
            <li key={i}>
              <span className={`prio p-${p.priority.toLowerCase().split('-')[0]}`}>{p.priority}</span>
              <span>
                <b>{p.item}</b>
                <small>
                  <Md text={p.approach} />
                </small>
              </span>
            </li>
          ))}
        </ul>
      )}

      {weak.map((w) => (
        <button key={w.id} className="issue" onClick={() => openTask({ kind: 'weak', id: w.id })}>
          <i className={`heat h${w.severity}`} />
          <span>
            <b>Known weak point: {w.title}</b>
            <small>{w.signs}</small>
          </span>
          <span className="go">›</span>
        </button>
      ))}

      {issues
        .filter((i) => i.state === 'resolved')
        .map((i) => (
          <div key={i.id} className="resolved">
            <Dot tint="green" />
            <span>
              <b>Resolved: {i.title}</b>
              <small>{i.resolution}</small>
              {i.watch && <small>Keep an eye on: {i.watch}</small>}
              {(i.facts ?? []).map((f, k) => (
                <small key={k}>
                  {f.text} <Src source={f.source} />
                </small>
              ))}
            </span>
          </div>
        ))}

      {stories.map((s) => {
        const sec = car.record.sections.find((x) => x.n === s.section);
        return sec ? (
          <Section key={s.section} title={`Record §${s.section}: ${s.title}`}>
            <div className="recordtext">
              <Blocks blocks={sec.blocks} />
            </div>
          </Section>
        ) : null;
      })}

      {visits.length > 0 && (
        <Section title="Service history for this part" count={visits.length}>
          <ul className="visits">
            {[...visits].reverse().map((v, i) => (
              <li key={i}>
                <b>
                  {v.date ? fmtDate(v.date) : v.dateText}
                  {v.odometer ? ` · ${v.odometer.toLocaleString()} mi` : ''}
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
              </li>
            ))}
          </ul>
        </Section>
      )}

      {node.kind === 'part' && <NotesAndLog node={node} />}
    </section>
  );
}
