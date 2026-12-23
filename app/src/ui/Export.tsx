// Export: the record file is never edited by the app. This view turns the
// app's log, ticks, notes and diagnose answers into Markdown the owner can
// paste into the record, and offers the whole state as JSON for backup.
import { useMemo, useRef, useState } from 'react';
import { useStore } from '../store';
import { CAR } from '../carIdentity';
import { liveLog, today, useGarage, type GarageDoc } from '../garage';
import type { Diagnose, MyCar } from '../car';
import type { Hierarchy } from '../types';
import { plainText } from '../text';

function buildMarkdown(data: Hierarchy, car: MyCar, diag: Diagnose | null, g: GarageDoc): string {
  const name = (id: string) => data.nodes[id]?.name ?? id;
  const log = liveLog(g.log).reverse();
  const L: string[] = [];
  L.push(`<!-- Exported from ${CAR.app.name} on ${today()}. Paste what you need into ${car.record.file}. -->`, '');
  if (g.mileage) L.push(`Mileage: ${g.mileage.value.toLocaleString()} miles (entered ${g.mileage.date}).`, '');

  const work = log.filter((e) => e.kind === 'service' || e.kind === 'check' || e.kind === 'topup');
  if (work.length) {
    L.push('## Rows for section 3 (Maintenance and repair history)', '', '| Component | Status | Details |', '|---|---|---|');
    for (const e of work) {
      const verb = e.kind === 'service' ? 'Completed' : e.kind === 'check' ? 'Inspected' : 'Topped up';
      const at = e.mileage != null ? ` at ${e.mileage.toLocaleString()} mi` : '';
      L.push(`| ${e.nodes.map(name).join(', ') || e.title} | ${verb} ${e.date}${at} | ${[e.title, e.detail].filter(Boolean).join('. ')} |`);
    }
    L.push('');
  }

  const lines = car.plan.groups.flatMap((x) => x.lines);
  if (lines.some((l) => g.checks[`plan:${l.id}`])) {
    L.push(`## Section 16 (${car.plan.title}) with ticks`, '');
    for (const grp of car.plan.groups) {
      if (grp.title) L.push(`### ${grp.title}`, '');
      for (const l of grp.lines) {
        const c = g.checks[`plan:${l.id}`];
        const note = g.log[`plan-${l.id}`];
        const tail = c?.done ? ` (done ${c.date}${c.mileage != null ? `, ${c.mileage.toLocaleString()} mi` : ''}${note?.detail && !note.deleted ? `; ${note.detail}` : ''})` : '';
        L.push(`- [${c?.done ? 'x' : ' '}] ${l.text}${tail}`);
      }
      L.push('');
    }
  }

  const oil = log.filter((e) => e.kind === 'topup');
  if (oil.length) {
    L.push('## Rows for section 4 (oil log)', '', '| Odometer | Observation / action |', '|---:|---|');
    for (const e of oil) L.push(`| ${e.mileage != null ? `${e.mileage.toLocaleString()} mi` : e.date} | ${[e.title, e.detail].filter(Boolean).join('. ')} (${e.date}) |`);
    L.push('');
  }

  const answered = (diag?.issues ?? []).filter((i) => (i.steps ?? []).some((s) => g.answers[`${i.id}:${s.id}`]));
  for (const i of answered) {
    L.push(`## Diagnosis notes: ${i.title}`, '');
    for (const s of i.steps ?? []) {
      const a = g.answers[`${i.id}:${s.id}`];
      if (!a || a.value === null || a.value === false) continue;
      const opt = s.options?.find((o) => o.id === a.value);
      L.push(`- ${s.title}: ${opt ? opt.label : 'done'}${a.note ? ` (${a.note})` : ''}`);
    }
    L.push('');
  }

  const notes = Object.entries(g.notes).filter(([, n]) => n.text.trim());
  if (notes.length) {
    L.push('## Notes by part', '');
    for (const [id, n] of notes) L.push(`- **${name(id)}**: ${plainText(n.text).replace(/\n+/g, ' / ')}`);
    L.push('');
  }
  const other = log.filter((e) => e.kind === 'note');
  if (other.length) {
    L.push('## Other log entries', '');
    for (const e of other) L.push(`- ${e.date}: ${e.title}${e.detail ? `. ${e.detail}` : ''}${e.nodes.length ? ` (${e.nodes.map(name).join(', ')})` : ''}`);
    L.push('');
  }
  if (L.length <= 2) L.push('Nothing to export yet: no log entries, ticks, notes or diagnose answers.', '');
  return L.join('\n');
}

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ExportView() {
  const data = useStore((s) => s.data)!;
  const car = useStore((s) => s.car)!;
  const diag = useStore((s) => s.diag);
  const g = useGarage();
  const [msg, setMsg] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const doc: GarageDoc = useMemo(
    () => ({ schema: 1, mileage: g.mileage, notes: g.notes, log: g.log, checks: g.checks, answers: g.answers }),
    [g.mileage, g.notes, g.log, g.checks, g.answers],
  );
  const md = useMemo(() => buildMarkdown(data, car, diag, doc), [data, car, diag, doc]);
  const stamp = today();

  const saveToPc = async () => {
    try {
      const r = await fetch('/api/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: `record-update-${stamp}.md`, text: md }),
      });
      const j = (await r.json()) as { path?: string; error?: string };
      setMsg(r.ok ? `Saved to ${j.path} on the PC.` : `Could not save: ${j.error}`);
    } catch {
      setMsg('The PC is not reachable; use Copy or Download instead.');
    }
  };

  return (
    <>
      <h2>Export</h2>
      <p className="muted small">
        The app never changes <code>{car.record.file}</code>. This is everything you logged in the app, as Markdown in the record's own layout. Copy
        what you want into the record yourself.
      </p>
      <div className="btnrow">
        <button
          className="primary slim"
          onClick={() => {
            void navigator.clipboard?.writeText(md).then(
              () => setMsg('Copied.'),
              () => setMsg('Copy was blocked; select the text below instead.'),
            );
          }}
        >
          Copy
        </button>
        <button className="ghostbtn" onClick={() => download(`record-update-${stamp}.md`, md, 'text/markdown')}>
          Download .md
        </button>
        <button className="ghostbtn" onClick={() => void saveToPc()}>
          Save to exports/ on the PC
        </button>
      </div>
      {msg && (
        <p className="small" role="status">
          {msg}
        </p>
      )}
      <textarea className="exporttext" readOnly value={md} rows={18} aria-label="Markdown to paste into the record" />

      <h3>Backup</h3>
      <p className="muted small">The whole notes and log state as JSON. Importing merges entry by entry; the newer edit of each entry wins.</p>
      <div className="btnrow">
        <button className="ghostbtn" onClick={() => download(`garage-state-${stamp}.json`, JSON.stringify(doc, null, 1), 'application/json')}>
          Download JSON
        </button>
        <button className="ghostbtn" onClick={() => file.current?.click()}>
          Import JSON
        </button>
        <input
          ref={file}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            void f.text().then((t) => {
              try {
                g.importDoc(JSON.parse(t));
                setMsg('Imported and merged.');
              } catch {
                setMsg('That file is not valid JSON.');
              }
            });
            e.target.value = '';
          }}
        />
      </div>
    </>
  );
}
