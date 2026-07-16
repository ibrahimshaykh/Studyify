import { Card } from "@/components/ui/card";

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
  const display = unit === "bytes" ? formatBytes(value) : String(value);
  return (
    <Card className="flex flex-col gap-1 p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="text-2xl font-semibold">{display}</p>
    </Card>
  );
}
