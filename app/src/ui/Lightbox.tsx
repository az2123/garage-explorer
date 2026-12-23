import { useEffect, useState } from "react";
import { useStore } from "../store";
import { PageLink } from "./bits";
import { pageUrl } from "../nav";

/** Full-screen manual diagram. Tap the image to zoom in and pan; tap again to fit. */
export function Lightbox() {
  const data = useStore((s) => s.data)!;
  const image = useStore((s) => s.image);
  const close = useStore((s) => s.openImage);
  const openPage = useStore((s) => s.openPage);
  const [zoomed, setZoomed] = useState(false);
  useEffect(() => setZoomed(false), [image?.url]);
  if (!image) return null;
  return (
    <div
      className="lightbox"
      role="dialog"
      aria-modal="true"
      aria-label={image?.scan ? "Scanned service record" : "Manual diagram"}
    >
      <header>
        <div className="vt">
          <b>{image.caption}</b>
          {image.scan ? (
            <small>Scanned service record · {image.scan}</small>
          ) : (
            <small>
              Service manual ·{" "}
              <PageLink
                page={image.page}
                onOpen={() => {
                  close(null);
                  openPage({
                    page: image.page,
                    url: pageUrl(data, image.page),
                    title: image.caption,
                  });
                }}
              >
                open page {image.page}
              </PageLink>
            </small>
          )}
        </div>
        <button
          className="vbtn"
          onClick={() => setZoomed(!zoomed)}
          aria-pressed={zoomed}
        >
          {zoomed ? "Fit" : "Zoom"}
        </button>
        <button
          className="vbtn"
          onClick={() => close(null)}
          aria-label="Close diagram"
          title="Close (Esc)"
        >
          Close
        </button>
      </header>
      <div
        className={`canvas ${zoomed ? "zoomed" : ""}`}
        onClick={(e) => e.target === e.currentTarget && close(null)}
      >
        <img
          src={image.url}
          alt={image.caption}
          onClick={() => setZoomed(!zoomed)}
        />
      </div>
    </div>
  );
}
