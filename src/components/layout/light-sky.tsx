/**
 * Light-mode only: a fully coloured pastel sky (no plain white, which is
 * harsh on the eyes) -- rose, lavender, sky and peach blooms over a soft
 * lilac-to-blush base. Shared by the landing page and the dashboard so both
 * light themes match.
 */
export function LightSky({ className = "" }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none fixed inset-0 dark:hidden ${className}`}
      style={{
        background:
          "radial-gradient(55% 50% at 12% 8%, #fecdd3 0%, transparent 70%), radial-gradient(50% 45% at 88% 14%, #ddd6fe 0%, transparent 70%), radial-gradient(55% 50% at 86% 88%, #bae6fd 0%, transparent 70%), radial-gradient(50% 45% at 10% 90%, #fed7aa 0%, transparent 70%), radial-gradient(40% 35% at 50% 100%, #fbcfe8 0%, transparent 70%), linear-gradient(160deg, #fdf2f8 0%, #f5f3ff 45%, #eff6ff 75%, #fff7ed 100%)",
      }}
    />
  );
}
