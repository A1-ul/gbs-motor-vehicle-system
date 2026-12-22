import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { X, ZoomIn, ZoomOut, RotateCcw, Download, ExternalLink } from 'lucide-react';

const ImagePreviewContext = createContext({
  openPreview: () => {},
  closePreview: () => {}
});

export function useImagePreview() {
  return useContext(ImagePreviewContext);
}

/**
 * GBS Global Click-to-Preview Image Lightbox (CP-069):
 * Enables clicking ANY picture anywhere in the application to view it cleanly in a full-screen
 * zoomable preview modal (with zoom in/out, reset, download, open in new tab & Escape close),
 * while preserving exact page scroll position and respecting explicit [data-no-preview="true"].
 */
export function GlobalImagePreviewProvider({ children }) {
  const [preview, setPreview] = useState(null); // { src, alt, title }
  const [zoom, setZoom] = useState(1);

  const openPreview = useCallback(({ src, alt = '', title = '' }) => {
    if (!src) return;
    setZoom(1);
    setPreview({
      src,
      alt: alt || title || 'Image Preview',
      title: title || alt || 'GBS System Image Preview'
    });
  }, []);

  const closePreview = useCallback(() => {
    setPreview(null);
    setZoom(1);
  }, []);

  // Global delegated click listener: clicking any rendered <img> opens preview unless opted out
  useEffect(() => {
    const handleImageClick = (event) => {
      const target = event.target;
      if (!target || target.tagName !== 'IMG') return;
      if (target.getAttribute('data-no-preview') === 'true') return;
      if (target.closest('[data-image-lightbox="true"]')) return;

      // Skip tiny decorative icons (< 28px) or images inside explicit navigation buttons/links if desired
      const rect = target.getBoundingClientRect();
      if (rect.width < 28 && rect.height < 28) return;

      // If image sits inside an interactive <button> or <a> (like profile dropdown button), do NOT hijack the button's action
      // unless the image explicitly carries data-previewable="true".
      const interactiveParent = target.closest('button, a');
      if (interactiveParent && target.getAttribute('data-previewable') !== 'true') {
        return;
      }

      const src = target.currentSrc || target.getAttribute('src');
      if (!src) return;

      event.preventDefault();
      event.stopPropagation();
      openPreview({
        src,
        alt: target.getAttribute('alt') || '',
        title: target.getAttribute('title') || target.getAttribute('alt') || ''
      });
    };

    document.addEventListener('click', handleImageClick, true);
    return () => document.removeEventListener('click', handleImageClick, true);
  }, [openPreview]);

  // Keyboard shortcuts while lightbox is open
  useEffect(() => {
    if (!preview) return undefined;
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closePreview();
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        setZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))));
      } else if (e.key === '-') {
        e.preventDefault();
        setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))));
      } else if (e.key === '0') {
        e.preventDefault();
        setZoom(1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [preview, closePreview]);

  return (
    <ImagePreviewContext.Provider value={{ openPreview, closePreview }}>
      {children}

      {preview && (
        <div
          data-image-lightbox="true"
          role="dialog"
          aria-modal="true"
          aria-label={`Image Preview: ${preview.title}`}
          onClick={closePreview}
          className="fixed inset-0 z-[100] bg-black/90 backdrop-blur-sm flex flex-col items-center justify-between p-4 sm:p-6"
        >
          {/* Top Toolbar */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-5xl flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-xl bg-[#2A060B]/95 border border-[#D49A2A]/50 text-white shadow-2xl"
          >
            <div className="min-w-0">
              <div className="text-sm font-bold text-[#FCE8B2] truncate">{preview.title}</div>
              <div className="text-[11px] text-[#EAD7C0]/80">
                Zoom: {Math.round(zoom * 100)}% · Press Esc to close · Click outside to dismiss
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                aria-label="Zoom Out"
                title="Zoom Out (-)"
                className="p-2 rounded-lg bg-white/10 hover:bg-[#D49A2A] hover:text-[#28050A] transition"
              >
                <ZoomOut className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setZoom(1)}
                aria-label="Reset Zoom"
                title="Reset Zoom (0)"
                className="p-2 rounded-lg bg-white/10 hover:bg-[#D49A2A] hover:text-[#28050A] transition"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))))}
                aria-label="Zoom In"
                title="Zoom In (+)"
                className="p-2 rounded-lg bg-white/10 hover:bg-[#D49A2A] hover:text-[#28050A] transition"
              >
                <ZoomIn className="w-4 h-4" />
              </button>
              <a
                href={preview.src}
                download
                aria-label="Download Image"
                title="Download Image"
                className="p-2 rounded-lg bg-white/10 hover:bg-[#D49A2A] hover:text-[#28050A] transition"
              >
                <Download className="w-4 h-4" />
              </a>
              <a
                href={preview.src}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Open Full Image"
                title="Open Original"
                className="p-2 rounded-lg bg-white/10 hover:bg-[#D49A2A] hover:text-[#28050A] transition"
              >
                <ExternalLink className="w-4 h-4" />
              </a>
              <button
                type="button"
                onClick={closePreview}
                aria-label="Close Image Preview"
                title="Close (Esc)"
                className="p-2 rounded-lg bg-[#8B1422] hover:bg-red-600 text-white transition ml-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Zoomable Image Canvas */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex-1 w-full max-w-6xl overflow-auto flex items-center justify-center my-4"
          >
            <img
              src={preview.src}
              alt={preview.alt}
              data-no-preview="true"
              style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }}
              className="max-h-[76vh] max-w-full object-contain rounded-xl shadow-2xl border border-[#D49A2A]/40 transition-transform duration-150"
            />
          </div>

          <div className="text-xs text-[#FCE8B2]/80">
            GBS Image Preview Viewer — Click anywhere outside or press <strong>Esc</strong> to return
          </div>
        </div>
      )}
    </ImagePreviewContext.Provider>
  );
}
