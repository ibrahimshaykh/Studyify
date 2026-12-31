import { getDocument, GlobalWorkerOptions, TextLayer, type RenderTask } from "pdfjs-dist";
import { layerRotation } from "./layer-rotation";

// The worker file ships inside pdfjs-dist; the bundler emits it as an asset from this URL reference.
if (typeof window !== "undefined" && !GlobalWorkerOptions.workerSrc) {
  GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
}

/** A drawn page's text-layer items and, index for index, the span each was laid out in. */
export type RenderedPage = { items: string[]; spans: HTMLElement[] };

export type PdfDoc = {
  numPages: number;
  /** Each page's height / width as drawn (rotation applied), index 0 = page 1: pages of one PDF can differ in size. */
  pageAspectRatios: number[];
  /** Draws page `pageNumber` at `width` CSS px into `canvas`, and its selectable text into `textLayer`. */
  renderPage(pageNumber: number, canvas: HTMLCanvasElement, textLayer: HTMLElement, width: number): Promise<RenderedPage>;
};

/** The only module that touches pdfjs-dist, so the chat page can load it lazily (and tests can fake it). */
export function loadPdf(url: string): { promise: Promise<PdfDoc>; destroy(): void } {
  const loading = getDocument({ url });
  // pdf.js refuses two concurrent renders into one canvas: a resize re-render cancels the previous one.
  const active = new WeakMap<HTMLCanvasElement, RenderTask>();

  const promise = loading.promise.then(async (doc): Promise<PdfDoc> => {
    const pageAspectRatios = await Promise.all(
      Array.from({ length: doc.numPages }, async (_, i) => {
        const { width, height } = (await doc.getPage(i + 1)).getViewport({ scale: 1 });
        return height / width;
      }),
    );
    return {
      numPages: doc.numPages,
      pageAspectRatios,
      async renderPage(pageNumber, canvas, textLayer, width) {
        const page = await doc.getPage(pageNumber);
        const viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width });
        const dpr = window.devicePixelRatio || 1;

        active.get(canvas)?.cancel();
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        const task = page.render({ canvas, viewport, transform: dpr === 1 ? undefined : [dpr, 0, 0, dpr, 0, 0] });
        active.set(canvas, task);
        await task.promise;

        textLayer.replaceChildren();
        // TextLayer sizes itself and its spans from these CSS variables (pdf.js's viewer sets them on the page).
        textLayer.style.setProperty("--total-scale-factor", String(viewport.scale));
        textLayer.style.setProperty("--scale-round-x", "1px");
        textLayer.style.setProperty("--scale-round-y", "1px");
        const layer = new TextLayer({ textContentSource: page.streamTextContent(), container: textLayer, viewport });
        await layer.render();
        // The layer is laid out in the page's unrotated frame; turn it onto the drawn (rotated) canvas.
        textLayer.style.transformOrigin = "0 0";
        textLayer.style.transform = layerRotation(viewport.rotation);
        return { items: [...layer.textContentItemsStr], spans: [...layer.textDivs] };
      },
    };
  });

  return { promise, destroy: () => void loading.destroy() };
}
