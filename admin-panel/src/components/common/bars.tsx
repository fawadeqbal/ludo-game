import { format } from "@/lib/format";

const share = (n: number, total: number) => (total > 0 ? format.percent(n / total) : "—");

/** The biggest parts of a whole, as bars with their number and share. */
export function Bars({ title, items }: { title: string; items: { label: string; value: number }[] }) {
  const total = items.reduce((a, b) => a + b.value, 0);
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <div>
      <p className="mb-2 text-xs font-medium text-muted">{title}</p>
      {items.length ? (
        <ul className="space-y-2">
          {items.slice(0, 8).map((i) => (
            <li key={i.label}>
              <div className="mb-0.5 flex items-baseline justify-between gap-2 text-sm">
                <span className="truncate">{i.label}</span>
                <span className="shrink-0 text-xs text-text-2 tabular-nums">
                  {format.number(i.value)} · {share(i.value, total)}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-surface-2">
                <div className="h-full rounded-full bg-[var(--chart-1)]" style={{ width: `${(i.value / max) * 100}%` }} />
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">No data yet</p>
      )}
    </div>
  );
}
