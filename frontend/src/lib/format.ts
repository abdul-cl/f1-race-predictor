// Formatting helpers. Probabilities read as a person would say them.

export function pct(p: number | null | undefined, opts: { digits?: number } = {}): string {
  if (p == null || Number.isNaN(p)) return "–";
  const v = p * 100;
  if (v > 0 && v < 0.5) return "<1%";
  if (v > 99.5 && v < 100) return ">99%";
  const digits = opts.digits ?? (v < 10 && v > 0 ? 1 : 0);
  const s = v.toFixed(digits);
  return `${s.endsWith(".0") ? s.slice(0, -2) : s}%`;
}

export function num(v: number | null | undefined, digits = 1): string {
  if (v == null || Number.isNaN(v)) return "–";
  return v.toFixed(digits);
}

export function points(v: number): string {
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

export function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
}

const dateFmt = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long" });
const shortDate = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const timeFmt = new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" });

export function longDate(iso: string | null | undefined): string {
  if (!iso) return "";
  return dateFmt.format(new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso));
}

export function dayMonth(iso: string | null | undefined): string {
  if (!iso) return "";
  return shortDate.format(new Date(iso.length === 10 ? `${iso}T12:00:00Z` : iso));
}

export function sessionTime(iso: string | null | undefined): string {
  if (!iso) return "";
  return timeFmt.format(new Date(iso));
}

export function until(iso: string | null | undefined, now = Date.now()): string | null {
  if (!iso) return null;
  const ms = new Date(iso).getTime() - now;
  if (ms <= 0) return null;
  const d = Math.floor(ms / 86_400_000);
  const h = Math.floor((ms % 86_400_000) / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

export function shortRaceName(name: string): string {
  return name.replace(" Grand Prix", " GP");
}

/** The index of the biggest value: that cell gets "purple" (best in column). */
export function argmax(values: number[]): number {
  let best = -1;
  let bi = -1;
  values.forEach((v, i) => {
    if (v > best) {
      best = v;
      bi = i;
    }
  });
  return bi;
}

export const SESSION_LABELS: Record<string, string> = {
  fp1: "Practice 1",
  fp2: "Practice 2",
  fp3: "Practice 3",
  sprint_quali: "Sprint qualifying",
  sprint: "Sprint",
  quali: "Qualifying",
  race_start: "Race",
};
