/**
 * A thin light beam that continuously travels around an element's border,
 * using a rotating conic-gradient masked to just the border ring via
 * mask-composite. Purely decorative — mount as a positioned sibling inside a
 * `relative` parent that already has a border-radius.
 */
export function BorderBeam({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 rounded-[inherit] ${className ?? ""}`}
      style={{
        padding: "1.5px",
        WebkitMask: "linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0)",
        WebkitMaskComposite: "xor",
        maskComposite: "exclude",
        background:
          "conic-gradient(from var(--border-beam-angle), transparent 0deg, transparent 300deg, var(--color-accent-from) 330deg, var(--color-accent-to) 345deg, transparent 360deg)",
        animation: "border-beam-spin 3s linear infinite",
      }}
    />
  );
}
