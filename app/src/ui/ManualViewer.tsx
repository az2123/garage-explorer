import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store';

// Restyle the manual page for the viewer pane. This only changes how the page
// is displayed inside the iframe; nothing on disk is touched.
const VIEWER_CSS = `
  .header .branding, .footer { display: none !important; }
  .header { padding: .5rem .9rem !important; font-size: .8rem !important; line-height: 1.5 !important; }
  .main { padding: 0 .9rem 2rem .9rem !important; max-width: none !important; font-size: 1.05rem; line-height: 1.5; }
  .main h1 { font-size: 1.25rem; }
  .main img { max-width: 100% !important; height: auto !important; background: #fff; }
  /* Fit diagrams to the pane, except the ones with clickable hotspots, whose overlay is in image pixels. */
  .main .oxe-image:not(:has(.oxe-region)) { max-width: 100% !important; }
  .main .oxe-image:not(:has(.oxe-region)) img.big-img { max-width: 100% !important; height: auto !important; }
  body { min-height: 0 !important; }
  a.explorer-dead { color: inherit !important; text-decoration: line-through !important; cursor: not-allowed; }
  a.explorer-away { text-decoration: underline dotted !important; opacity: .6; cursor: not-allowed; }
  html[data-explorer-theme='dark'] body { background: #12161b; color: #f2f5f8; }
  html[data-explorer-theme='dark'] .main a { color: #ffb020; }
  html[data-explorer-theme='dark'] table, html[data-explorer-theme='dark'] td, html[data-explorer-theme='dark'] th { border-color: #3a4450; }
`;

/** Keep the screen awake while a procedure is open (needs HTTPS or localhost; silently skipped otherwise). */
function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active) return;
    type Sentinel = { release(): Promise<void> };
    const nav = navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<Sentinel> } };
    let lock: Sentinel | null = null;
    let cancelled = false;
    const acquire = () => {
      if (!nav.wakeLock || document.visibilityState !== 'visible') return;
      nav.wakeLock
        .request('screen')
        .then((l) => {
          if (cancelled) void l.release();
          else lock = l;
        })
        .catch(() => undefined);
    };
    acquire();
    document.addEventListener('visibilitychange', acquire);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', acquire);
      void lock?.release().catch(() => undefined);
    };
  }, [active]);
}

export function ManualViewer() {
  const viewer = useStore((s) => s.viewer);
  const theme = useStore((s) => s.theme);
  const close = useStore((s) => s.openPage);
  const frame = useRef<HTMLIFrameElement>(null);
  // Set when the reader has followed a link inside the pane to another page.
  const [shown, setShown] = useState<{ page: number; title: string } | null>(null);
  useEffect(() => setShown(null), [viewer?.url]);
  useWakeLock(viewer !== null);

  const restyle = () => {
    try {
      const doc = frame.current?.contentDocument;
      if (!doc) return;
      doc.documentElement.dataset.explorerTheme = theme;
      if (!doc.getElementById('explorer-viewer-css')) {
        const st = doc.createElement('style');
        st.id = 'explorer-viewer-css';
        st.textContent = VIEWER_CSS;
        doc.head.appendChild(st);
        // Many cross-reference links in this manual export point at pages that were
        // never exported. Check before following one, and mark it instead of showing a 404.
        doc.addEventListener('click', (ev) => {
          const a = (ev.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
          if (!a || a.target === '_blank' || !a.closest('.main')) return;
          ev.preventDefault();
          fetch(a.href, { method: 'HEAD' })
            .then((r) => {
              if (r.ok) doc.defaultView?.location.assign(a.href);
              else if (r.headers.get('X-Explorer-Offline')) {
                // Offline and not in a job pack on this device: not a dead link, just not here.
                a.classList.add('explorer-away');
                a.title = 'Not downloaded to this device; needs the PC';
              } else {
                a.classList.add('explorer-dead');
                a.title = 'This page is not in the manual export';
              }
            })
            .catch(() => undefined);
        });
      }
      const m = /pages\/(\d+)\.html/.exec(doc.location.pathname);
      const here = m ? Number(m[1]) : null;
      setShown(here && here !== viewer?.page ? { page: here, title: doc.querySelector('h1')?.textContent ?? '' } : null);
    } catch {
      /* cross-origin or not ready: show the page as it is */
    }
  };
  useEffect(restyle, [theme]);

  if (!viewer) return null;
  return (
    <section className="viewer" aria-label="Manual page">
      <header>
        <div className="vt">
          <b>{shown ? shown.title || `Manual page ${shown.page}` : viewer.title}</b>
          <small>Service manual · page {shown?.page ?? viewer.page}</small>
        </div>
        <a
          className="vbtn"
          href={shown ? viewer.url.replace(/\d+\.html$/, `${shown.page}.html`) : viewer.url}
          target="_blank"
          rel="noreferrer"
          title="Open this page in a new tab"
        >
          New tab
        </a>
        <button className="vbtn" onClick={() => close(null)} aria-label="Close manual page" title="Close (Esc)">
          Close
        </button>
      </header>
      <iframe ref={frame} key={viewer.url} src={viewer.url} title={`Manual page ${viewer.page}`} onLoad={restyle} />
    </section>
  );
}
