/**
 * A thin light beam that continuously travels around an element's border.
 * The ring shape comes from a mask-composite XOR (content-box cut out of the
 * full box, leaving only the 1.5px padding ring); the traveling light comes
 * from an oversized square child painted ONCE with a conic gradient and then
 * spun with a transform animation. Transform animations run entirely on the
 * compositor -- unlike the previous approach (animating a registered
 * @property inside the background gradient), which forced a full CPU repaint
 * of the host element every animation frame and visibly janked page
 * scrolling when several beams were on screen.
 *
 * Purely decorative -- mount as a positioned sibling inside a `relative`
 * parent that already has a border-radius. The spinning child is a square
 * sized at 200% of the parent's width, which fully covers the ring at every
 * rotation angle for any parent wider than ~60% of its height (all current
 * usages are wide cards).
 */
export function BorderBeam({
  className,
  duration = 7,
}: {
  className?: string;
  /** Seconds per full revolution. Slower reads calmer and more premium. */
  duration?: number;
}) {
  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit] ${className ?? ""}`}
      style={{
        padding: "1.5px",
        WebkitMask: "linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)",
        WebkitMaskComposite: "xor",
        maskComposite: "exclude",
      }}
    >
      <div
        style={{
          position: "absolute",
          left: "50%",
          top: "50%",
          width: "200%",
          aspectRatio: "1 / 1",
          // A long comet: gradual accent build-up over ~70deg with a bright
          // near-white tip just before it fades, instead of the old short
          // 60deg flick.
          background:
            "conic-gradient(from 0deg, transparent 0deg, transparent 250deg, color-mix(in srgb, var(--color-accent-from) 45%, transparent) 290deg, var(--color-accent-from) 320deg, var(--color-accent-to) 344deg, color-mix(in srgb, var(--color-accent-to) 55%, white) 354deg, transparent 360deg)",
          animation: `border-beam-rotate ${duration}s linear infinite`,
        }}
      />
    </div>
  );
}
