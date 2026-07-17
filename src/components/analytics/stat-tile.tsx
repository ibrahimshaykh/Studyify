import { Card } from "@/components/ui/card";
import { BorderBeam } from "@/components/magicui/border-beam";
import { NumberTicker } from "@/components/magicui/number-ticker";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex++;
  }
  return `${value.toFixed(1)} ${units[unitIndex]}`;
}

export function StatTile({
  label,
  value,
  unit,
}: {
  label: string;
  value: number;
  unit?: "bytes";
}) {
  return (
    <Card className="group relative flex flex-col gap-1 overflow-hidden p-4 transition-transform duration-200 hover:-translate-y-0.5">
      {/* Accent gradient hairline along the top edge, revealed on hover --
          the dashboard's quiet echo of the landing page's gradient identity. */}
      <span
        aria-hidden="true"
        className="absolute inset-x-0 top-0 h-0.5 bg-accent-gradient opacity-0 transition-opacity duration-200 group-hover:opacity-100"
      />
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="text-2xl font-semibold">
        {/* Byte values are formatted strings, so only plain counts tick. */}
        {unit === "bytes" ? formatBytes(value) : <NumberTicker value={value} />}
      </p>
      {/* Beam colors come from --color-accent-from/-to (theme tokens). */}
      <BorderBeam />
    </Card>
  );
}
