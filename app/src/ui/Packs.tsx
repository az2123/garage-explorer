// Job packs: build on the PC, download on the phone or tablet for the garage.
import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../store';
import { hasManual } from '../nav';
import { AddManual } from './bits';
import { useGarage } from '../garage';
import { mb, packPlans, packRequest, usePacks, type PackManifest, type PackOptions, type PackPlan } from '../packs';
import { fmtDate } from '../status';

function when(iso: string) {
  const d = new Date(iso);
  return `${fmtDate(iso.slice(0, 10))}, ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

function StorageLine() {
  const [est, setEst] = useState<{ usage?: number; quota?: number } | null>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const device = usePacks((s) => s.device);
  useEffect(() => {
    void navigator.storage?.estimate?.().then(setEst);
    void navigator.storage?.persisted?.().then(setPersisted);
  }, [device]);
  if (!est?.quota) return null;
  return (
    <p className="muted small">
      This device holds {mb(est.usage ?? 0)} for the app, of about {mb(est.quota)} the browser allows.
      {persisted === false && (
        <>
          {' '}
          <button className="mini" onClick={() => void navigator.storage.persist?.().then(setPersisted)}>
            Ask to keep it
          </button>{' '}
          (otherwise the browser may clear it when space runs low).
        </>
      )}
    </p>
  );
}

function PackCard({ plan, built }: { plan: PackPlan; built: PackManifest | undefined }) {
  const device = usePacks((s) => s.device[plan.id]);
  const progress = usePacks((s) => s.progress[plan.id]);
  const online = usePacks((s) => s.server !== null && !s.serverError);
  const { estimate, build, download, remove, removeFromPc } = usePacks.getState();
  const [opt, setOpt] = useState<PackOptions>({ allPages: true, scans: false });
  const [size, setSize] = useState<{ bytes: number; files: number; missing: number } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const setHighlight = useStore((s) => s.setHighlight);

  useEffect(() => {
    if (!online) return;
    let alive = true;
    estimate(packRequest(plan, opt))
      .then((m) => alive && setSize({ bytes: m.bytes, files: m.files?.length ?? 0, missing: m.missing.length }))
      .catch(() => alive && setSize(null));
    return () => {
      alive = false;
    };
  }, [plan, opt, online, estimate]);

  const act = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };
  const stale = built && device && built.builtAt > device.builtAt;
  const pages = opt.allPages ? plan.core.length + plan.extra.length : plan.core.length;

  return (
    <li className="pack" onPointerEnter={() => setHighlight([])}>
      <div className="packhead">
        <b>{plan.title}</b>
        {device ? (
          <span className={`b ${stale ? 'warn' : 'placed'}`}>{stale ? 'update on the PC' : 'on this device'}</span>
        ) : built ? (
          <span className="b">built on the PC</span>
        ) : null}
      </div>
      <small>{plan.summary}</small>

      <fieldset className="packopts" disabled={!online || busy !== null}>
        <label>
          <input type="checkbox" checked readOnly disabled /> {plan.core.length} pages the steps cite
        </label>
        <label>
          <input type="checkbox" checked={opt.allPages} onChange={(e) => setOpt({ ...opt, allPages: e.target.checked })} /> every other page
          of the {plan.nodes.length} parts involved (+{plan.extra.length})
        </label>
        <label>
          <input type="checkbox" checked={opt.scans} onChange={(e) => setOpt({ ...opt, scans: e.target.checked })} /> invoice scans for
          these parts ({plan.scans.length})
        </label>
      </fieldset>
      {online && (
        <p className="small">
          {pages} pages with their diagrams
          {size ? `: ${size.files} files, ${mb(size.bytes)}` : '…'}
          {size?.missing ? ` (${size.missing} not in the manual export)` : ''}
        </p>
      )}

      <div className="btnrow">
        {online && (
          <button className={built ? 'ghostbtn' : 'primary slim'} onClick={() => void act('build', () => build(packRequest(plan, opt)))} disabled={busy !== null}>
            {busy === 'build' ? 'Building…' : built ? 'Rebuild on the PC' : 'Build pack on the PC'}
          </button>
        )}
        {built && online && (
          <button className={device && !stale ? 'ghostbtn' : 'primary slim'} onClick={() => void act('download', () => download(plan.id))} disabled={busy !== null}>
            {busy === 'download'
              ? progress
                ? `Downloading ${progress.done}/${progress.total} · ${mb(progress.bytes)}`
                : 'Downloading…'
              : device
                ? stale
                  ? `Update on this device (${mb(built.bytes)})`
                  : 'Download again'
                : `Download to this device (${mb(built.bytes)})`}
          </button>
        )}
        {device && (
          <button className="ghostbtn" onClick={() => void act('remove', () => remove(plan.id))} disabled={busy !== null}>
            Remove from this device
          </button>
        )}
      </div>
      {progress && (
        <span className="bar">
          <i style={{ width: `${(100 * progress.done) / Math.max(1, progress.total)}%` }} />
        </span>
      )}
      {built && (
        <small className="ev">
          Built on the PC {when(built.builtAt)}: {built.pages.length} pages, {built.fileCount ?? built.files?.length} files, {mb(built.bytes)}.{' '}
          {online && (
            <button className="linkish" onClick={() => void act('unbuild', () => removeFromPc(plan.id))}>
              Delete from the PC
            </button>
          )}
        </small>
      )}
      {device && (
        <small className="ev">
          On this device since {when(device.downloadedAt)}: {device.files} files, {mb(device.bytes)}
          {device.failed ? `, ${device.failed} failed to download` : ''}.
        </small>
      )}
      {error && <p className="note nf small">{error}</p>}
    </li>
  );
}

export function PacksView() {
  const data = useStore((s) => s.data)!;
  const car = useStore((s) => s.car);
  const diag = useStore((s) => s.diag);
  const server = usePacks((s) => s.server);
  const serverError = usePacks((s) => s.serverError);
  const device = usePacks((s) => s.device);
  const sync = useGarage((s) => s.sync);
  const plans = useMemo(() => packPlans(data, car, diag), [data, car, diag]);
  useEffect(() => {
    void usePacks.getState().loadDevice();
    void usePacks.getState().refresh();
  }, []);
  const byId = new Map((server ?? []).map((m) => [m.id, m]));
  const others = Object.values(device).filter((d) => !plans.some((p) => p.id === d.id));
  const offline = serverError !== null || sync === 'offline';

  if (!hasManual(data))
    return (
      <>
        <h2>Job packs</h2>
        <p className="muted small">A pack holds the manual pages one job needs, so there is nothing to build until a manual is added.</p>
        <AddManual short />
      </>
    );

  return (
    <>
      <h2>Job packs</h2>
      <p className="muted small">
        A pack holds the manual pages and diagrams one job needs, so a phone or tablet can show them with no connection. Build the pack on the PC,
        then open this screen on the phone and download it. The checklist, torques, specs, notes and the 3D model are always on the device once
        the app has been opened; only manual pages and scans need a pack.
      </p>
      <p className={`netline ${offline ? 'off' : 'on'}`}>
        {offline
          ? 'The PC is not reachable. Packs already on this device still work; notes and ticks are kept here and sent when it is back.'
          : `Connected to the PC. ${sync === 'saved' ? 'Notes and log are in sync.' : ''}`}
      </p>
      <ul className="packs">
        {plans.map((p) => (
          <PackCard key={p.id} plan={p} built={byId.get(p.id)} />
        ))}
      </ul>
      {others.length > 0 && (
        <>
          <h3>Other packs on this device</h3>
          <ul className="status">
            {others.map((d) => (
              <li key={d.id}>
                <span>
                  <b>{d.title}</b>
                  <small>
                    {d.files} files, {mb(d.bytes)}, downloaded {when(d.downloadedAt)}{' '}
                    <button className="linkish" onClick={() => void usePacks.getState().remove(d.id)}>
                      Remove
                    </button>
                  </small>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
      <StorageLine />
      <p className="muted small">
        Setting up the phone or tablet (Tailscale, Add to Home Screen) is described in <code>docs/PHONE.md</code> on the PC.
      </p>
    </>
  );
}
