import { useSeason, useSeasons } from "../lib/queries";
import { Select } from "./ui";

/** Season + round dropdowns. Past rounds show the pre-race prediction next to the result. */
export function RacePicker({
  season,
  round,
  onChange,
  minSeason = 2014,
}: {
  season: number;
  round: number;
  onChange: (season: number, round: number) => void;
  minSeason?: number;
}) {
  const seasons = useSeasons();
  const sched = useSeason(season);
  const list = (seasons.data?.scheduled ?? [season]).filter((s) => s >= minSeason).sort((a, b) => b - a);
  const races = sched.data?.races ?? [];

  return (
    <div className="flex flex-wrap items-end gap-3">
      <Select
        label="Season"
        value={season}
        onChange={(v) => {
          const s = Number(v);
          onChange(s, s === seasons.data?.current ? round : 1);
        }}
      >
        {list.map((s) => (
          <option key={s} value={s}>{s}</option>
        ))}
      </Select>
      <Select label="Race" value={round} onChange={(v) => onChange(season, Number(v))}>
        {races.map((r) => (
          <option key={r.round} value={r.round} disabled={r.status === "upcoming"}>
            {r.round}. {r.race_name}
            {r.status === "next" ? " (next)" : r.status === "upcoming" ? " (later)" : ""}
          </option>
        ))}
      </Select>
    </div>
  );
}
