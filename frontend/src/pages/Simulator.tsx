import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";

import { Headline } from "../components/Headline";
import { usePageTitle } from "../components/ShareButton";
import { LineChart } from "../components/LineChart";
import { SimField } from "../components/SimField";
import { DriverTag, ErrorState, Loading, Page, ProbBar, Segmented, SectionTitle, Select, TeamStripe } from "../components/ui";
import type { SimOptions, SimRequest, SimResult } from "../lib/api";
import { argmax, pct, points, shortRaceName } from "../lib/format";
import { useSeasons, useSimOptions, useSimulate } from "../lib/queries";
import { keepSlots, SERIES } from "../lib/slots";
import { inHundred } from "../lib/story";

const SIMS = [
  { value: 2000, label: "2,000" },
  { value: 10000, label: "10,000" },
  { value: 20000, label: "20,000" },
];
// lines on the title-fight chart: the top three, one per line colour. Dashes already mean "simulated"
// here, so the dashed fourth-to-sixth lines other charts use (LineChart's slots) aren't available
const LINES = SERIES.length;
const CHAOS = [
  { value: 1, label: "Normal" },
  { value: 1.4, label: "Unpredictable" },
  { value: 2, label: "Chaos" },
];

export function Simulator() {
  usePageTitle("Season simulator");
  const [params, setParams] = useSearchParams();
  const seasons = useSeasons();
  const season = Number(params.get("season")) || seasons.data?.current;
  const options = useSimOptions(season);
  const sim = useSimulate();
  // every run starts out empty, so hold on to the last answer: it stays on screen, dimmed, while the
  // next one is worked out, rather than the page collapsing to a spinner and jumping
  const [last, setLast] = useState<SimResult | null>(null);
  useEffect(() => {
    if (sim.data) setLast(sim.data);
  }, [sim.data]);

  const [fromRound, setFromRound] = useState<number | null>(null);
  const [system, setSystem] = useState("actual");
  const [nSims, setNSims] = useState(10000);
  const [chaos, setChaos] = useState(1);
  const [sprints, setSprints] = useState(true);
  const [teamAdj, setTeamAdj] = useState<Record<string, number>>({});
  const [showTeams, setShowTeams] = useState(false);

  // reset the controls when the season changes, starting from the halfway point
  useEffect(() => {
    if (!options.data || options.data.season !== season) return;
    const o = options.data;
    const fromParam = Number(params.get("from"));
    const half = Math.max(1, Math.min(o.last_completed_round + 1, Math.ceil(o.n_rounds / 2)));
    setFromRound(fromParam && fromParam <= o.last_completed_round + 1 ? fromParam : half);
    setTeamAdj({});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [options.data?.season]);

  const body: SimRequest | null = useMemo(
    () =>
      season && fromRound
        ? { season, from_round: fromRound, n_sims: nSims, points_system: system, include_sprints: sprints, chaos, team_adjust: teamAdj, driver_adjust: {} }
        : null,
    [season, fromRound, nSims, system, sprints, chaos, teamAdj],
  );

  // run once automatically for every new season / starting point
  useEffect(() => {
    if (body && options.data?.season === season) sim.mutate(body);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [season, fromRound, options.data?.season]);

  if (!season) return <Page>{seasons.error ? <ErrorState error={seasons.error} /> : <Loading />}</Page>;
  const o = options.data;
  // a different season's answer doesn't carry over: that one waits for its own first run
  const result = sim.data ?? (last?.season === season ? last : null);
  const told = result && o ? tellSim(result, o) : null;

  return (
    <Page>
      {/* the answer to the season on screen, rewritten after every run */}
      <header className="max-w-4xl" aria-live="polite">
        <p className="text-lg text-asphalt-300">
          Season simulator. Pick a season and a round: everything before it really happened, and the model plays out the rest
          thousands of times.
        </p>
        <Headline className="display mt-4 text-4xl sm:text-6xl xl:text-7xl">{told?.headline ?? "Replay any season"}</Headline>
        {told?.sub && <p className="mt-6 max-w-3xl text-xl leading-snug text-asphalt-300 md:text-2xl">{told.sub}</p>}
      </header>
      {options.error && <ErrorState error={options.error} onRetry={() => options.refetch()} />}
      {o && fromRound && (
        <>
          <Controls
            o={o}
            seasons={seasons.data?.simulator_seasons ?? [season]}
            season={season}
            onSeason={(s) => setParams({ season: String(s) })}
            fromRound={fromRound}
            setFromRound={setFromRound}
            system={system}
            setSystem={setSystem}
            nSims={nSims}
            setNSims={setNSims}
            chaos={chaos}
            setChaos={setChaos}
            sprints={sprints}
            setSprints={setSprints}
            teamAdj={teamAdj}
            setTeamAdj={setTeamAdj}
            showTeams={showTeams}
            setShowTeams={setShowTeams}
            running={sim.isPending}
            onRun={() => body && sim.mutate(body)}
          />
          {sim.error && <ErrorState error={sim.error} />}
          {result ? (
            <div className={sim.isPending ? "opacity-60 transition-opacity" : "transition-opacity"} aria-busy={sim.isPending}>
              <Results r={result} o={o} />
            </div>
          ) : (
            sim.isPending && <Loading label={`Simulating ${nSims.toLocaleString()} seasons`} />
          )}
        </>
      )}
      {!o && !options.error && <Loading />}
    </Page>
  );
}

function Controls(p: {
  o: SimOptions; seasons: number[]; season: number; onSeason: (s: number) => void;
  fromRound: number; setFromRound: (n: number) => void; system: string; setSystem: (s: string) => void;
  nSims: number; setNSims: (n: number) => void; chaos: number; setChaos: (n: number) => void;
  sprints: boolean; setSprints: (b: boolean) => void; teamAdj: Record<string, number>;
  setTeamAdj: (a: Record<string, number>) => void; showTeams: boolean; setShowTeams: (b: boolean) => void;
  running: boolean; onRun: () => void;
}) {
  const { o } = p;
  const maxFrom = Math.min(o.n_rounds, o.last_completed_round + 1);
  const fromRace = o.rounds.find((r) => r.round === p.fromRound);
  const hasSprints = o.rounds.some((r) => r.sprint);
  const adjusted = Object.values(p.teamAdj).some((v) => v !== 0);

  return (
    <section aria-label="Simulation settings" className="mb-14 mt-12 border-y border-asphalt-750 py-6 md:py-8">
      <div className="grid gap-6 md:grid-cols-[auto_1fr]">
        <Select label="Season" value={p.season} onChange={(v) => p.onSeason(Number(v))}>
          {p.seasons.slice().reverse().map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </Select>
        <label className="flex flex-col gap-1.5 text-sm">
          <span className="text-asphalt-400">
            Start simulating from round <span className="tnum font-semibold text-paint">{p.fromRound}</span>
            {fromRace ? `, ${fromRace.race_name}` : ""}
          </span>
          <input
            type="range"
            min={1}
            max={maxFrom}
            value={p.fromRound}
            onChange={(e) => p.setFromRound(Number(e.target.value))}
            className="w-full accent-purple"
            aria-valuetext={`Round ${p.fromRound}${fromRace ? `, ${fromRace.race_name}` : ""}`}
          />
          <span className="flex justify-between text-xs text-asphalt-500">
            <span>Before round 1</span>
            <span>Round {maxFrom}</span>
          </span>
        </label>
      </div>

      <div className="mt-6 flex flex-wrap items-end gap-x-6 gap-y-4">
        <Select label="Points system" value={p.system} onChange={p.setSystem}>
          {o.points_systems.map((s) => (
            <option key={s.id} value={s.id}>{s.label}</option>
          ))}
        </Select>
        <div className="flex flex-col gap-1.5 text-sm">
          <span className="text-asphalt-400">Simulated seasons</span>
          <Segmented label="Number of simulated seasons" value={p.nSims} options={SIMS} onChange={p.setNSims} />
        </div>
        <div className="flex flex-col gap-1.5 text-sm">
          <span className="text-asphalt-400">Races</span>
          <Segmented label="How unpredictable races are" value={p.chaos} options={CHAOS} onChange={p.setChaos} />
        </div>
        {hasSprints && p.system === "actual" && (
          <label className="flex items-center gap-2 pb-2 text-sm">
            <input type="checkbox" checked={p.sprints} onChange={(e) => p.setSprints(e.target.checked)} className="h-4 w-4 accent-purple" />
            Count sprint races
          </label>
        )}
        <button type="button" className="btn btn-ghost" aria-expanded={p.showTeams} onClick={() => p.setShowTeams(!p.showTeams)}>
          {adjusted ? "Team pace (adjusted)" : "Adjust team pace"}
        </button>
        <button type="button" className="btn btn-primary ml-auto" onClick={p.onRun} disabled={p.running}>
          {p.running ? "Simulating..." : "Run the simulation"}
        </button>
      </div>

      {p.showTeams && (
        <div className="mt-6 border-t border-asphalt-700 pt-6">
          <p className="mb-4 max-w-2xl text-sm text-asphalt-400">
            Make a car faster or slower for the rest of the season. +1 is roughly a car moving two or three places up the
            pecking order; +2 turns a midfield car into a front-runner.
          </p>
          <div className="grid gap-x-8 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
            {o.constructors.map((t) => {
              const v = p.teamAdj[t.id] ?? 0;
              return (
                <label key={t.id} className="grid grid-cols-[minmax(0,8rem)_1fr_2.5rem] items-center gap-3 text-sm">
                  <span className="flex items-center gap-2 truncate"><TeamStripe colour={t.colour} className="h-4" />{t.name}</span>
                  <input
                    type="range"
                    min={-2}
                    max={2}
                    step={0.25}
                    value={v}
                    onChange={(e) => p.setTeamAdj({ ...p.teamAdj, [t.id]: Number(e.target.value) })}
                    className="accent-purple"
                    aria-valuetext={v === 0 ? "No change" : `${v > 0 ? "Faster" : "Slower"} by ${Math.abs(v).toFixed(2)}`}
                  />
                  <span className={`tnum text-right ${v > 0 ? "text-green" : v < 0 ? "text-kerb" : "text-asphalt-500"}`}>
                    {v > 0 ? "+" : ""}{v === 0 ? "0" : v.toFixed(2).replace(/0$/, "")}
                  </span>
                </label>
              );
            })}
          </div>
          {adjusted && (
            <button type="button" className="mt-4 text-sm text-asphalt-400 underline underline-offset-2 hover:text-paint" onClick={() => p.setTeamAdj({})}>
              Reset all teams
            </button>
          )}
        </div>
      )}
    </section>
  );
}

/** The simulated season in two sentences, in the same numbers the dots show: out of 100 seasons. */
function tellSim(r: SimResult, o: SimOptions): { headline: string; sub: string } {
  const fav = r.drivers[0];
  if (!fav) return { headline: "Replay any season", sub: "" };
  const counts = inHundred(r.drivers.map((d) => d.p_title));
  const n = (id: string) => counts[r.drivers.findIndex((d) => d.driver_id === id)] ?? 0;
  const from = o.rounds.find((x) => x.round === r.from_round);
  const start = r.from_round === 1 ? "Played out from before a single race" : `Played out from round ${r.from_round}${from ? `, the ${from.race_name}` : ""}`;
  let real = "";
  if (r.actual) {
    const champ = r.drivers.find((d) => d.driver_id === r.actual!.champion);
    if (champ) {
      const c = n(champ.driver_id);
      real = champ.driver_id === fav.driver_id
        ? " That's who really won it."
        : ` In reality ${champ.name} won it, ${c ? `${c} in 100` : "less than 1 in 100"} here.`;
    }
  }
  return {
    headline: `${fav.family_name} wins the ${r.season} title ${n(fav.driver_id)} times in 100`,
    sub: `${start}, ${r.n_sims.toLocaleString()} times.${real}`,
  };
}

function Results({ r, o }: { r: SimResult; o: SimOptions }) {
  const actual = r.actual;
  const bestT = argmax(r.constructors.map((t) => t.p_title));
  const raceNames = Object.fromEntries(o.rounds.map((x) => [x.round, shortRaceName(x.race_name)]));
  const top = r.drivers.slice(0, LINES);
  // each driver keeps their colour from run to run, whatever order the new run puts them in; worked
  // out as each new run arrives (React's "adjust state when a prop changes"), so no frame shows old colours
  const ids = top.map((d) => d.driver_id);
  const [slots, setSlots] = useState(() => keepSlots(null, ids, LINES));
  const [slotsFor, setSlotsFor] = useState(r);
  if (slotsFor !== r) {
    setSlotsFor(r);
    setSlots(keepSlots(slots, ids, LINES));
  }
  const series = top.map((d) => ({
    id: d.driver_id,
    label: d.code,
    colour: SERIES[slots.slot[d.driver_id]],
    points: r.progression.real[d.driver_id]?.map((p) => ({ x: p.round, y: p.points })) ?? [],
    projected: r.progression.simulated[d.driver_id]?.map((p) => ({ x: p.round, y: p.p50, lo: p.p10, hi: p.p90 })) ?? [],
  }));

  return (
    <div className="space-y-20">
      <section>
        <SimField
          key={`${r.season}-${r.from_round}-${r.n_sims}-${r.points_system}`}
          entries={r.drivers.map((d) => ({ ...d, p_win: d.p_title }))}
          winner={actual?.champion}
          won="champion"
          what="seasons"
          count={r.n_sims.toLocaleString()}
        />
        <p className="mt-3 text-sm text-asphalt-400">{r.model}</p>
        {r.points_system !== "actual" && (
          <p className="mt-2 max-w-2xl text-sm text-asphalt-400">
            Points before round {r.from_round} are re-scored with the{" "}
            {o.points_systems.find((s) => s.id === r.points_system)?.label} system too.
          </p>
        )}
      </section>

      <section className="max-w-3xl">
        <SectionTitle>Constructors' title</SectionTitle>
        <OddsList rows={r.constructors.filter((t) => t.p_title >= 0.001).slice(0, 8).map((t, i) => ({
          key: t.id,
          label: <span className="flex items-center gap-2"><TeamStripe colour={t.colour} />{t.name}</span>,
          p: t.p_title, best: i === bestT, real: actual?.constructor === t.id,
        }))} />
      </section>

      <section>
        <SectionTitle note="Middle 50% of simulated seasons as the thick bar, 90% as the thin line, the median as a notch.">
          Final points, simulated
        </SectionTitle>
        <PointsRanges r={r} />
      </section>

      {r.simulated_races.length > 1 && (
        <section>
          <SectionTitle note="Solid lines are real points. Dashed lines are the simulated median; the shaded band holds 80% of simulated seasons.">
            The title fight from here
          </SectionTitle>
          <LineChart
            series={series}
            title={`Simulated ${r.season} points progression from round ${r.from_round}`}
            yLabel="Points"
            xTick={(x) => `R${x}`}
            xLabel={(x) => `Round ${x}${raceNames[x] ? `, ${raceNames[x]}` : ""}`}
          />
        </section>
      )}
    </div>
  );
}

function OddsList({ rows }: { rows: Array<{ key: string; label: React.ReactNode; p: number; best: boolean; real: boolean }> }) {
  return (
    <ul className="space-y-3">
      {rows.map((row) => (
        <li key={row.key} className="grid grid-cols-[minmax(0,13rem)_1fr_4rem] items-center gap-4">
          <span className="min-w-0">
            {row.label}
            {row.real && <span className="mt-0.5 block pl-3.5 text-xs text-purple">Won it for real</span>}
          </span>
          <ProbBar value={row.p} best={row.best} className="h-2" />
          <span className={`tnum text-right font-semibold ${row.best ? "text-purple" : ""}`}>{pct(row.p)}</span>
        </li>
      ))}
    </ul>
  );
}

function PointsRanges({ r }: { r: SimResult }) {
  const rows = r.drivers.slice(0, 10);
  const max = Math.max(...rows.map((d) => Math.max(d.pct[4], r.actual?.final[d.driver_id] ?? 0)), 1);
  const sx = (v: number) => `${(v / max) * 100}%`;
  return (
    <div className="space-y-2.5">
      {rows.map((d) => {
        const real = r.actual?.final[d.driver_id];
        return (
          <div key={d.driver_id} className="grid grid-cols-[minmax(0,6rem)_1fr_8.5rem] items-center gap-4">
            <DriverTag driver={d} showName={false} />
            <div className="relative h-5" title={`${d.code}: 90% of seasons between ${Math.round(d.pct[0])} and ${Math.round(d.pct[4])} points`}>
              <span className="absolute top-1/2 h-px -translate-y-1/2 bg-asphalt-400" style={{ left: sx(d.pct[0]), width: `calc(${sx(d.pct[4])} - ${sx(d.pct[0])})` }} />
              <span className="absolute top-1/2 h-2.5 -translate-y-1/2 rounded-[3px] bg-paint/70" style={{ left: sx(d.pct[1]), width: `calc(${sx(d.pct[3])} - ${sx(d.pct[1])})` }} />
              <span className="absolute top-1/2 h-4 w-0.5 -translate-y-1/2 bg-paint" style={{ left: sx(d.pct[2]) }} />
              {real != null && (
                <span
                  className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rotate-45 bg-purple ring-2 ring-asphalt-900"
                  style={{ left: sx(real) }}
                  title={`Real final total: ${points(real)}`}
                />
              )}
            </div>
            <span className="tnum whitespace-nowrap text-right text-sm text-asphalt-300">
              {Math.round(d.pct[2])}
              {real != null ? <span className="text-asphalt-500"> real {Math.round(real)}</span> : " pts"}
            </span>
          </div>
        );
      })}
      {r.actual && (
        <p className="flex items-center gap-2 pt-2 text-sm text-asphalt-400">
          <span className="inline-block h-2.5 w-2.5 rotate-45 bg-purple" aria-hidden="true" /> Real final points
        </p>
      )}
    </div>
  );
}
