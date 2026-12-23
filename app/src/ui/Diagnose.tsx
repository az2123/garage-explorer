// Diagnose mode: this car's open issues first, then symptom and fault-code
// lookup and the known weak points of the car's model and engine.
import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../store';
import { CAR } from '../carIdentity';
import type { Cause, Issue, IssueStep, Symptom } from '../car';
import type { PresetId } from '../types';
import { useGarage } from '../garage';
import { search } from '../search';
import { tokens } from '../text';
import { pageUrl } from '../nav';
import { PRESET_ORDER } from '../views';
import { HEAT } from '../scene/Systems';
import { useCarStatus } from '../status';
import { Blocks, Dot, NodeChips, PageButtons, Section, Src } from './carbits';

const SEVERITY = ['', 'Nuisance', 'Costly', 'Can strand the car or wreck the engine'];

export function matchSymptoms(list: Symptom[], q: string): Symptom[] {
  const ts = tokens(q);
  if (!ts.length) return [];
  return list
    .map((s) => {
      const hay = `${s.title} ${s.keywords.join(' ')}`.toLowerCase();
      const hits = ts.filter((t) => hay.includes(t)).length;
      return { s, hits };
    })
    .filter((x) => x.hits > 0 && x.hits >= Math.ceil(ts.length / 2))
    .sort((a, b) => b.hits - a.hits)
    .map((x) => x.s);
}

export function DiagnoseHome() {
  const data = useStore((s) => s.data)!;
  const diag = useStore((s) => s.diag)!;
  const openTask = useStore((s) => s.openTask);
  const open = useStore((s) => s.open);
  const overlay = useStore((s) => s.overlay);
  const setOverlay = useStore((s) => s.setOverlay);
  const [q, setQ] = useState('');
  const query = q.trim();
  const code = /^[pbcu][0-9a-f]{3,4}$/i.test(query) ? query.toUpperCase() : null;
  const codes = useMemo(
    () => (/^[pbcu][0-9a-f]{1,4}$/i.test(query) ? Object.keys(diag.dtcs).filter((c) => c.startsWith(query.toUpperCase())).slice(0, 8) : []),
    [diag, query],
  );
  const symptoms = useMemo(() => matchSymptoms(diag.symptoms, query), [diag, query]);
  const parts = useMemo(() => (query.length >= 3 && !codes.length ? search(data, query, 6).filter((h) => h.kind === 'part' && !h.notFitted) : []), [data, query, codes]);
  const openIssues = diag.issues.filter((i) => i.state === 'open');
  const resolved = diag.issues.filter((i) => i.state === 'resolved');
  const weakOn = overlay === 'weak';
  // Fault codes come from the manual; issues come from this car's own records. Either can be absent.
  const hasCodes = Object.keys(diag.dtcs).length > 0;

  return (
    <>
      <h2>Diagnose</h2>
      {diag.issues.length > 0 && (
        <h3>
          Open issues on this car <span className="count">{openIssues.length}</span>
        </h3>
      )}
      <ul className="systems kids">
        {openIssues.map((i) => (
          <li key={i.id}>
            <button onClick={() => openTask({ kind: 'issue', id: i.id })}>
              <Dot tint="red" />
              <span>
                <b>{i.title}</b>
                <small>{i.summary}</small>
              </span>
              <span className="go">Guide ›</span>
            </button>
          </li>
        ))}
      </ul>

      <h3>{hasCodes ? 'Symptom or fault code' : 'Symptom'}</h3>
      <input
        className="filter big"
        type="search"
        value={q}
        placeholder={`e.g. coolant smell, clunk rear, top won't latch${hasCodes ? ', P0016' : ''}`}
        aria-label={hasCodes ? 'Symptom or fault code' : 'Symptom'}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          if (code && diag.dtcs[code]) openTask({ kind: 'dtc', code });
          else if (symptoms[0]) openTask({ kind: 'symptom', id: symptoms[0].id });
        }}
      />
      {query && (
        <ul className="systems kids tight">
          {codes.map((c) => (
            <li key={c}>
              <button onClick={() => openTask({ kind: 'dtc', code: c })}>
                <span className="k k-dtc">Code</span>
                <span>
                  <b>{c}</b>
                  <small>{diag.dtcs[c].title}</small>
                </span>
                <span className="go">›</span>
              </button>
            </li>
          ))}
          {symptoms.map((s) => (
            <li key={s.id}>
              <button onClick={() => openTask(s.issue ? { kind: 'issue', id: s.issue } : { kind: 'symptom', id: s.id })}>
                <span className="k">Symptom</span>
                <span>
                  <b>{s.title}</b>
                  <small>{s.issue ? 'One of your open issues: opens its guide' : `${s.candidates.length} candidate parts`}</small>
                </span>
                <span className="go">›</span>
              </button>
            </li>
          ))}
          {parts.map((h) => (
            <li key={h.node}>
              <button onClick={() => open(h.node)}>
                <span className="k k-part">Part</span>
                <span>
                  <b>{h.label}</b>
                  <small>{h.sub}</small>
                </span>
                <span className="go">›</span>
              </button>
            </li>
          ))}
          {!codes.length && !symptoms.length && !parts.length && (
            <li className="muted small">
              {hasCodes
                ? `No symptom, code or part matches “${query}”. Fault codes need the letter and digits, like P0300.`
                : `No symptom or part matches “${query}”. Fault codes are looked up in the service manual, and none is added.`}
            </li>
          )}
        </ul>
      )}
      {!query && (
        <Section title="All symptoms" count={diag.symptoms.length} open>
          <ul className="systems kids tight">
            {diag.symptoms.map((s) => (
              <li key={s.id}>
                <button onClick={() => openTask(s.issue ? { kind: 'issue', id: s.issue } : { kind: 'symptom', id: s.id })}>
                  <span>
                    <b>{s.title}</b>
                  </span>
                  <span className="go">›</span>
                </button>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <h3>{`Known weak points (${CAR.platform} / ${CAR.engine})`}</h3>
      <div className="overlaybox">
        <button className={`toggle ${weakOn ? 'on' : ''}`} onClick={() => setOverlay(weakOn ? 'none' : 'weak')} aria-pressed={weakOn}>
          <span className="sw" />
          Show the weak points on the car
        </button>
      </div>
      <button className="jobcard" onClick={() => openTask({ kind: 'weak' })}>
        <span>
          <b>Open the list</b>
          <small>
            {diag.weakPoints.length} items · {diag.weakPoints.filter((w) => w.source.kind === 'manual').length} backed by the manual, the rest marked
            “general knowledge — verify”
          </small>
        </span>
        <span className="go">›</span>
      </button>

      {resolved.length > 0 && (
        <Section title="Resolved issues" count={resolved.length}>
          <ul className="status">
            {resolved.map((i) => (
              <li key={i.id}>
                <Dot tint="green" />
                <span>
                  <b>{i.title}</b>
                  <small>{i.resolution}</small>
                  {i.watch && <small>Keep an eye on: {i.watch}</small>}
                  <NodeChips ids={i.nodes.slice(0, 3)} />
                </span>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  );
}

// ---------------------------------------------------------------- an open issue, step by step

function scoreCauses(issue: Issue, answers: Record<string, { value: string | boolean | null }>): (Cause & { score: number; moved: number })[] {
  const score: Record<string, number> = Object.fromEntries((issue.causes ?? []).map((c) => [c.id, c.base]));
  for (const s of issue.steps ?? []) {
    const a = answers[`${issue.id}:${s.id}`];
    const opt = s.options?.find((o) => o.id === a?.value);
    for (const [cid, pts] of Object.entries(opt?.points ?? {})) score[cid] = (score[cid] ?? 0) + pts;
  }
  return (issue.causes ?? []).map((c) => ({ ...c, score: score[c.id], moved: score[c.id] - c.base })).sort((a, b) => b.score - a.score);
}

function StepCard({ issue, step, open, onToggle }: { issue: Issue; step: IssueStep; open: boolean; onToggle: () => void }) {
  const key = `${issue.id}:${step.id}`;
  const answer = useGarage((s) => s.answers[key]);
  const setAnswer = useGarage((s) => s.setAnswer);
  const chosen = step.options?.find((o) => o.id === answer?.value);
  const done = step.options ? Boolean(chosen) : answer?.value === true;
  return (
    <li className={`${done ? 'done' : ''} ${open ? 'open' : ''}`}>
      <div className="line">
        {step.options ? (
          <span className={`stepmark ${done ? 'on' : ''}`}>{done ? '✓' : ''}</span>
        ) : (
          <label className="tick">
            <input type="checkbox" checked={done} onChange={(e) => setAnswer(key, e.target.checked)} aria-label={`Done: ${step.title}`} />
            <span />
          </label>
        )}
        <button className="linebody" onClick={onToggle} aria-expanded={open}>
          <b>{step.title}</b>
          <small>{chosen ? chosen.label : done ? 'Done' : step.options ? 'Not answered yet' : 'Not done yet'}</small>
        </button>
        <span className="chev">{open ? '▾' : '▸'}</span>
      </div>
      {open && (
        <div className="linedetail">
          <p>
            {step.how} <Src source={step.source} />
          </p>
          <PageButtons pages={step.pages ?? []} />
          <NodeChips ids={step.nodes} label="Parts" />
          {step.options && (
            <div className="options" role="radiogroup" aria-label={step.title}>
              {step.options.map((o) => (
                <button key={o.id} role="radio" aria-checked={chosen?.id === o.id} className={chosen?.id === o.id ? 'on' : ''} onClick={() => setAnswer(key, chosen?.id === o.id ? null : o.id)}>
                  <b>{o.label}</b>
                  <small>{o.means}</small>
                </button>
              ))}
            </div>
          )}
          <label className="lognote">
            Note
            <input value={answer?.note ?? ''} onChange={(e) => setAnswer(key, answer?.value ?? null, e.target.value)} placeholder="What you saw" />
          </label>
        </div>
      )}
    </li>
  );
}

export function IssueView({ id }: { id: string }) {
  const car = useStore((s) => s.car);
  const diag = useStore((s) => s.diag)!;
  const setHighlight = useStore((s) => s.setHighlight);
  const setPreset = useStore((s) => s.setPreset);
  const openTask = useStore((s) => s.openTask);
  const answers = useGarage((s) => s.answers);
  const setAnswer = useGarage((s) => s.setAnswer);
  const issue = diag.issues.find((i) => i.id === id);
  const [openStep, setOpenStep] = useState<string | null>(null);
  const [hotCause, setHotCause] = useState<string | null>(null);

  useEffect(() => {
    if (!issue) return;
    const step = issue.steps?.find((s) => s.id === openStep);
    const cause = issue.causes?.find((c) => c.id === hotCause);
    setHighlight(cause?.shapes.length ? cause.shapes : step?.shapes.length ? step.shapes : issue.shapes);
  }, [issue, openStep, hotCause, setHighlight]);
  useEffect(() => {
    if (issue?.preset && (PRESET_ORDER as string[]).includes(issue.preset)) setPreset(issue.preset as PresetId);
    return () => setHighlight([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  if (!issue) return <p className="muted">This issue is not in the diagnose data.</p>;
  const ranked = scoreCauses(issue, answers);
  const top = Math.max(1, ...ranked.map((c) => c.score));
  const answered = (issue.steps ?? []).filter((s) => {
    const a = answers[`${issue.id}:${s.id}`];
    return a && a.value !== null && a.value !== false;
  }).length;
  const groups = [...new Set((issue.steps ?? []).map((s) => s.group ?? ''))];
  const planLine = car?.plan.groups.flatMap((g) => g.lines).find((l) => l.issue === issue.id);

  return (
    <>
      <h2>
        <Dot tint={issue.state === 'open' ? 'red' : 'green'} /> {issue.title}
      </h2>
      <p>{issue.summary}</p>
      {issue.recordCheck !== 'ok' && <p className="note nf">Check this against the record: {issue.recordCheck}.</p>}
      {(issue.facts ?? []).length > 0 && (
        <>
          <h3>What is known</h3>
          <ul className="facts">
            {issue.facts!.map((f, i) => (
              <li key={i}>
                {f.text} <Src source={f.source} />
              </li>
            ))}
          </ul>
        </>
      )}

      {ranked.length > 0 && (
        <>
          <h3>Likely causes, most likely first</h3>
          <p className="muted small">
            The order starts from this car's history and moves as you answer the checks below ({answered} of {issue.steps?.length ?? 0} answered). It is
            a guide for where to look first, not a diagnosis.
          </p>
          <ol className="causes">
            {ranked.map((c) => (
              <li key={c.id} onPointerEnter={() => setHotCause(c.id)} onPointerLeave={() => setHotCause(null)}>
                <div className="causehead">
                  <b>{c.title}</b>
                  {c.moved !== 0 && <span className={`moved ${c.moved > 0 ? 'up' : 'down'}`}>{c.moved > 0 ? '▲ more likely' : '▼ less likely'}</span>}
                </div>
                <span className="bar">
                  <i style={{ width: `${Math.max(4, (100 * Math.max(0, c.score)) / top)}%` }} />
                </span>
                <small>
                  {c.why} <Src source={c.source} />
                </small>
                <NodeChips ids={c.nodes} />
              </li>
            ))}
          </ol>
        </>
      )}

      {groups.map((g) => (
        <div key={g}>
          <h3>{g || 'Checks'}</h3>
          <ul className="checklist">
            {(issue.steps ?? [])
              .filter((s) => (s.group ?? '') === g)
              .map((s) => (
                <StepCard key={s.id} issue={issue} step={s} open={openStep === s.id} onToggle={() => setOpenStep(openStep === s.id ? null : s.id)} />
              ))}
          </ul>
        </div>
      ))}

      <div className="btnrow">
        {planLine && (
          <button className="ghostbtn" onClick={() => openTask({ kind: 'plan' })}>
            In the service checklist ›
          </button>
        )}
        {answered > 0 && (
          <button
            className="ghostbtn"
            onClick={() => {
              for (const s of issue.steps ?? []) if (answers[`${issue.id}:${s.id}`]) setAnswer(`${issue.id}:${s.id}`, null, '');
            }}
          >
            Clear my answers
          </button>
        )}
      </div>

      {car &&
        issue.recordSections.map((n) => {
          const sec = car.record.sections.find((x) => x.n === n);
          return sec ? (
            <Section key={n} title={`Record §${n}: ${sec.title}`}>
              <div className="recordtext">
                <Blocks blocks={sec.blocks} />
              </div>
            </Section>
          ) : null;
        })}
    </>
  );
}

// ---------------------------------------------------------------- symptom, fault code, weak points

export function SymptomView({ id }: { id: string }) {
  const diag = useStore((s) => s.diag)!;
  const setHighlight = useStore((s) => s.setHighlight);
  const sym = diag.symptoms.find((s) => s.id === id);
  const [hot, setHot] = useState<number | null>(null);
  useEffect(() => {
    if (!sym) return;
    setHighlight(hot !== null ? sym.candidates[hot].shapes : [...new Set(sym.candidates.flatMap((c) => c.shapes))]);
  }, [sym, hot, setHighlight]);
  useEffect(() => () => setHighlight([]), [setHighlight]);
  if (!sym) return <p className="muted">This symptom is not in the diagnose data.</p>;
  return (
    <>
      <h2>{sym.title}</h2>
      <p className="muted small">Candidate parts, most likely first. Tap a candidate to pick it out on the car; each has a check to do.</p>
      <ol className="causes">
        {sym.candidates.map((c, i) => (
          <li key={i} className={hot === i ? 'hot' : ''} onClick={() => setHot(hot === i ? null : i)}>
            <div className="causehead">
              <b>{c.title}</b>
              {c.shapes.length > 0 && <span className="b placed">in 3D</span>}
            </div>
            <small>{c.why}</small>
            <p className="check">
              <b>How to check:</b> {c.check} <Src source={c.source} />
            </p>
            <PageButtons pages={c.pages ?? []} />
            <NodeChips ids={c.nodes} />
          </li>
        ))}
      </ol>
    </>
  );
}

export function DtcView({ code }: { code: string }) {
  const data = useStore((s) => s.data)!;
  const diag = useStore((s) => s.diag)!;
  const setHighlight = useStore((s) => s.setHighlight);
  const openPage = useStore((s) => s.openPage);
  const d = diag.dtcs[code];
  useEffect(() => {
    setHighlight(d?.shapes ?? []);
    return () => setHighlight([]);
  }, [d, setHighlight]);
  if (!d) return <p className="muted">The manual has no chart page for {code}.</p>;
  const first = d.parts.filter((p) => !p.last);
  const last = d.parts.filter((p) => p.last);
  return (
    <>
      <h2>Fault code {code}</h2>
      <p>
        {d.title} <Src source={{ kind: 'manual', pages: [d.page] }} />
      </p>
      <button className="primary" onClick={() => openPage({ page: d.page, url: pageUrl(data, d.page), title: `Fault code ${code}` })}>
        Open the manual's chart and test procedure · p. {d.page}
      </button>
      {d.causes.length > 0 && (
        <>
          <h3>Possible causes listed by the manual</h3>
          <ul className="facts">
            {d.causes.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ul>
        </>
      )}
      <h3>Parts involved</h3>
      {first.length + last.length === 0 ? (
        <p className="muted small">The chart's wording did not match a part automatically. Open the chart page for the test procedure.</p>
      ) : (
        <>
          <p className="muted small">Matched from the wording of the chart, so check them against the chart page before ordering anything.</p>
          <NodeChips ids={first.map((p) => p.node)} />
          {last.length > 0 && <NodeChips ids={last.map((p) => p.node)} label="Listed last by the manual" />}
        </>
      )}
    </>
  );
}

export function WeakView({ id }: { id?: string }) {
  const diag = useStore((s) => s.diag)!;
  const data = useStore((s) => s.data)!;
  const setHighlight = useStore((s) => s.setHighlight);
  const overlay = useStore((s) => s.overlay);
  const setOverlay = useStore((s) => s.setOverlay);
  const status = useCarStatus();
  const [openId, setOpenId] = useState<string | null>(id ?? null);
  const list = useMemo(() => [...diag.weakPoints].sort((a, b) => b.severity - a.severity), [diag]);
  useEffect(() => {
    const w = list.find((x) => x.id === openId);
    setHighlight(w ? w.shapes : []);
  }, [openId, list, setHighlight]);
  useEffect(() => () => setHighlight([]), [setHighlight]);
  const weakOn = overlay === 'weak';
  return (
    <>
      <h2>Known weak points</h2>
      <p className="muted small">
        Common trouble spots of the {CAR.platform} and the {CAR.engine} engine. Each one says whether the service manual itself treats it as a known problem; where it
        does not, the entry is marked “general knowledge — verify”.
      </p>
      <div className="overlaybox">
        <button className={`toggle ${weakOn ? 'on' : ''}`} onClick={() => setOverlay(weakOn ? 'none' : 'weak')} aria-pressed={weakOn}>
          <span className="sw" />
          Show on the car
        </button>
        <ul className="legend">
          {[3, 2, 1].map((s) => (
            <li key={s}>
              <i className="dot" style={{ background: HEAT[s - 1] }} />
              {SEVERITY[s]}
            </li>
          ))}
        </ul>
      </div>
      <ul className="checklist weak">
        {list.map((w) => {
          const isOpen = openId === w.id;
          const mine = w.nodes.flatMap((n) => status?.byNode[n]?.reasons ?? []);
          return (
            <li key={w.id} className={isOpen ? 'open' : ''}>
              <div className="line">
                <i className="heat" style={{ background: HEAT[w.severity - 1] }} title={SEVERITY[w.severity]} />
                <button className="linebody" onClick={() => setOpenId(isOpen ? null : w.id)} aria-expanded={isOpen}>
                  <b>{w.title}</b>
                  <small>
                    {SEVERITY[w.severity]} · {w.source.kind === 'manual' ? 'in the manual' : 'not in the manual'}
                  </small>
                </button>
                <span className="chev">{isOpen ? '▾' : '▸'}</span>
              </div>
              {isOpen && (
                <div className="linedetail">
                  <p>
                    {w.what} <Src source={w.source} />
                  </p>
                  <p>
                    <b>Signs:</b> {w.signs}
                  </p>
                  {w.manualSays && (
                    <p className="small">
                      <b>What the manual has:</b> {w.manualSays}
                    </p>
                  )}
                  {(w.myCar || mine.length > 0) && (
                    <p className="note">
                      <b>On this car:</b> {w.myCar}{' '}
                      {mine.slice(0, 3).map((r, i) => (
                        <span key={i} className="b">
                          {r.text}
                        </span>
                      ))}
                    </p>
                  )}
                  <PageButtons pages={w.checkPages ?? []} />
                  <NodeChips ids={w.nodes.filter((n) => data.nodes[n])} label="Parts" />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
