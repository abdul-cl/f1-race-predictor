import { useEffect, useState } from "react";
import { Link } from "react-router";

import { SESSION_LABELS, shortRaceName, until } from "../lib/format";
import { useOverview } from "../lib/queries";

/** "Qualifying in 1d 4h" for the next session of the next race weekend. `compact` leaves the race's
 * name to the tooltip and the label read out, so it fits beside the desktop header's pages. */
export function NextSession({ compact = false }: { compact?: boolean }) {
  const { data } = useOverview();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  const next = data?.next;
  if (!next) return null;
  const order = ["fp1", "sprint_quali", "fp2", "fp3", "sprint", "quali", "race_start"] as const;
  const upcoming = order
    .map((k) => ({ k, t: next.sessions[k] }))
    .filter((s): s is { k: (typeof order)[number]; t: string } => !!s.t && new Date(s.t).getTime() > now)
    .sort((a, b) => new Date(a.t).getTime() - new Date(b.t).getTime())[0];
  const race = shortRaceName(next.race_name);
  const when = upcoming ? `${SESSION_LABELS[upcoming.k]} in ${until(upcoming.t, now)}` : "This weekend";
  return (
    <Link
      to="/race"
      aria-label={compact ? `${race}: ${when}` : undefined}
      title={compact ? `${race}: ${when}` : undefined}
      className={`flex items-center gap-2.5 rounded-md border border-asphalt-700 px-3 py-1.5 text-sm hover:border-asphalt-500 ${compact ? "whitespace-nowrap" : ""}`}
    >
      <span className="relative flex h-2 w-2" aria-hidden="true">
        <span className="absolute inline-flex h-full w-full rounded-full bg-kerb opacity-60 motion-safe:animate-ping" />
        <span className="relative inline-flex h-2 w-2 rounded-full bg-kerb" />
      </span>
      {!compact && <span className="text-asphalt-300">{race}</span>}
      <span className={`font-semibold ${upcoming ? "tnum" : ""}`}>{when}</span>
    </Link>
  );
}
