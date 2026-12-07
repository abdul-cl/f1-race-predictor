import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";

import SplitFlapText from "../components/bits/SplitFlapText";
import { LineChart, SERIES } from "../components/LineChart";
import { DriverTag, ErrorState, Headshot, Loading, Page, PageHeader, ProbBar, SectionTitle, Select, TeamStripe } from "../components/ui";
import type { Championship as Champ, StandingDriver } from "../lib/api";
import { argmax, pct, points, shortRaceName } from "../lib/format";
import { useChampionship, useSeason, useSeasons } from "../lib/queries";

export function Championship() {
  const params = useParams();
  const navigate = useNavigate();
  const seasons = useSeasons();
  const season = params.season ? Number(params.season) : seasons.data?.current;
  const champ = useChampionship(season);
  const sched = useSeason(season);

  if (!season) return <Page>{seasons.error ? <ErrorState error={seasons.error} /> : <Loading />}</Page>;
  const c = champ.data;
  const isCurrent = season === seasons.data?.current;
  const raceNames = Object.fromEntries((sched.data?.races ?? []).map((r) => [r.round, shortRaceName(r.race_name)]));

  return (
    <Page>
      <PageHeader
        title={`${season} championship`}
        aside={
          <Select label="Season" value={season} onChange={(v) => navigate(`/championship/${v}`)}>
            {(seasons.data?.seasons ?? [season]).slice().reverse().map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </Select>
        }
      />
      {champ.error && <ErrorState error={champ.error} onRetry={() => champ.refetch()} />}
      {!c && !champ.error && <Loading label="Adding up the points" />}
      {c && (
        <div className="space-y-16">
          {c.clinch.drivers ? <Closed c={c} isCurrent={isCurrent} /> : <LiveOdds c={c} />}
          <div className="grid gap-12 lg:grid-cols-[1.4fr_1fr]">
            <DriverStandings c={c} />
            <TeamStandings c={c} />
          </div>
          <Progress key={c.season} c={c} raceNames={raceNames} />
        </div>
      )}
    </Page>
  );
}

/** The title is mathematically decided: predictions are closed, the simulator is open. */
function Closed({ c, isCurrent }: { c: Champ; isCurrent: boolean }) {
  const d = c.clinch.drivers!;
  const champ = c.standings.drivers.find((x) => x.driver_id === d.winner);
  const spare = d.races_to_spare;
  const [first, second] = c.standings.drivers;
  const gapNow = first && second ? first.points - second.points : d.margin;
  const left = c.rounds_total - c.rounds_done;
  const surname = (champ?.family_name ?? d.winner_name?.split(" ").pop() ?? "").toUpperCase();
  const verdict = isCurrent ? "has already won it" : `won the ${c.season} title`;
  return (
    <section aria-labelledby="closed-title" className="panel overflow-hidden">
      <div
        aria-hidden="true"
        className="h-5"
        style={{
          backgroundImage: "conic-gradient(var(--color-paint) 25%, var(--color-asphalt-900) 0 50%, var(--color-paint) 0 75%, var(--color-asphalt-900) 0)",
          backgroundSize: "20px 20px",
        }}
      />
      <div className="grid gap-10 p-6 md:grid-cols-[auto_1fr] md:p-10">
        {champ && <Headshot driver={champ} size={128} />}
        {/* wide screens: the verdict on the left, the way into the simulator on the right */}
        <div className="xl:grid xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] xl:items-center xl:gap-14">
          <div>
          <p className="inline-flex items-center gap-2 rounded-full border border-kerb/60 px-3 py-1 text-sm text-kerb">
            <span className="h-1.5 w-1.5 rounded-full bg-kerb" aria-hidden="true" />
            {isCurrent ? "Title predictions are closed for this season" : "Season complete"}
          </p>
          <h2 id="closed-title" className="mt-6">
            <span className="sr-only">{d.winner_name} {verdict}</span>
            {/* the champion's name clatters onto a timing board, the way the screens at the track show it */}
            <SplitFlapText
              aria-hidden="true"
              text={surname}
              loop={false}
              padTo={0}
              charset="alpha"
              flipsPerChar={9}
              stagger={0.07}
              fontSize="clamp(30px, 6.2vw, 5rem)"
              gap={5}
              tileRadius={6}
              tileColor="#2a2d32"
              textColor="#f1f0ea"
              style={{ fontFamily: "inherit" }}
            />
            <span aria-hidden="true" className="display mt-4 block text-3xl md:text-5xl">{verdict}</span>
          </h2>
          <p className="mt-4 max-w-2xl text-lg text-asphalt-300">
            {spare > 0
              ? `It was settled at the ${d.clinched_at}, with ${spare} ${spare === 1 ? "race" : "races"} still to run. `
              : `It went down to the final round, the ${d.clinched_at}. `}
            {left > 0
              ? `${first?.name} is ${points(gapNow)} points clear of ${second?.name} with ${left} ${left === 1 ? "race" : "races"} left, more than anyone can still score.`
              : `${first?.name} finished ${points(gapNow)} points ahead of ${second?.name}.`}
          </p>
          </div>

          <div className="mt-8 border-t border-asphalt-700 pt-8 xl:mt-0 xl:border-l xl:border-t-0 xl:pl-14 xl:pt-0">
            <h3 className="text-xl font-bold" style={{ fontStretch: "112%" }}>
              {isCurrent ? "There's nothing left to predict, but you're free to try our simulator" : "Want to see how else it could have gone?"}
            </h3>
            <p className="mt-2 max-w-2xl text-asphalt-300">
              Rewind any season since 2014 to any round, change the points system or a team's pace, and let the model play
              out the rest of the year thousands of times.{" "}
              {isCurrent && "Start it from the summer break and see how likely this title really was."}
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link to={`/simulator?season=${c.season}`} className="btn btn-primary">Open the season simulator</Link>
              {isCurrent && <Link to="/race" className="btn btn-ghost">Predict the next race instead</Link>}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function LiveOdds({ c }: { c: Champ }) {
  const odds = c.live_odds;
  if (!odds) return null;
  const best = argmax(odds.drivers.map((d) => d.p_title));
  return (
    <section>
      <SectionTitle note={`From ${odds.n_sims.toLocaleString()} simulations of the remaining races, starting at round ${odds.from_round}.`}>
        Who wins the title
      </SectionTitle>
      <ul className="max-w-3xl space-y-3">
        {odds.drivers.filter((d) => d.p_title >= 0.001).map((d, i) => (
          <li key={d.driver_id} className="grid grid-cols-[minmax(0,14rem)_1fr_4rem] items-center gap-4">
            <DriverTag driver={d} />
            <ProbBar value={d.p_title} best={i === best} className="h-2" />
            <span className={`tnum text-right font-semibold ${i === best ? "text-purple" : ""}`}>{pct(d.p_title)}</span>
          </li>
        ))}
      </ul>
      <Link to={`/simulator?season=${c.season}`} className="btn btn-ghost mt-6">Change the assumptions in the simulator</Link>
    </section>
  );
}

function DriverStandings({ c }: { c: Champ }) {
  return (
    <section>
      <SectionTitle note={`After ${c.rounds_done} of ${c.rounds_total} rounds.`}>Drivers</SectionTitle>
      <table className="w-full text-left">
        <thead>
          <tr className="text-sm text-asphalt-400">
            <th scope="col" className="w-10 pb-2 font-medium">Pos</th>
            <th scope="col" className="pb-2 font-medium">Driver</th>
            <th scope="col" className="pb-2 text-right font-medium">Wins</th>
            <th scope="col" className="hidden pb-2 text-right font-medium sm:table-cell">Podiums</th>
            <th scope="col" className="pb-2 text-right font-medium">Points</th>
          </tr>
        </thead>
        <tbody>
          {c.standings.drivers.map((d: StandingDriver, i) => (
            <tr key={d.driver_id} className="border-t border-asphalt-750">
              <td className="tnum py-2.5 text-asphalt-400">{i + 1}</td>
              <td className="py-2.5"><DriverTag driver={d} showTeam={false} /></td>
              <td className="tnum py-2.5 text-right">{d.wins || ""}</td>
              <td className="tnum hidden py-2.5 text-right sm:table-cell">{d.podiums || ""}</td>
              <td className={`tnum py-2.5 text-right font-semibold ${i === 0 ? "text-purple" : ""}`}>{points(d.points)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function TeamStandings({ c }: { c: Champ }) {
  const max = Math.max(1, ...c.standings.constructors.map((t) => t.points));
  return (
    <section>
      <SectionTitle note={c.clinch.constructors ? "Decided." : undefined}>Constructors</SectionTitle>
      <ol className="space-y-3">
        {c.standings.constructors.map((t, i) => (
          <li key={t.id} className="grid grid-cols-[1.5rem_minmax(0,9rem)_1fr_3.5rem] items-center gap-3">
            <span className="tnum text-asphalt-400">{i + 1}</span>
            <span className="flex items-center gap-2 truncate">
              <TeamStripe colour={t.colour} className="h-5" />
              <span className="truncate font-medium">{t.name}</span>
            </span>
            <ProbBar value={t.points} max={max} best={i === 0} />
            <span className="tnum text-right font-semibold">{points(t.points)}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Points after every round. Up to six drivers at once, each keeping the line colour they were
 * given for as long as they stay on the chart. The driver buttons double as the legend. */
function Progress({ c, raceNames }: { c: Champ; raceNames: Record<number, string> }) {
  const drivers = c.standings.drivers;
  const rounds = c.standings.progression.progression;
  const top = drivers.slice(0, SERIES.length).map((d, slot) => ({ id: d.driver_id, slot }));
  const [picked, setPicked] = useState(top);
  const [full, setFull] = useState(false); // someone tried to add a seventh driver
  const isTop = picked.length === top.length && top.every((t) => picked.some((p) => p.id === t.id));
  useEffect(() => {
    if (!full) return;
    const t = window.setTimeout(() => setFull(false), 4000);
    return () => window.clearTimeout(t);
  }, [full]);

  const toggle = (id: string) => {
    const on = picked.some((p) => p.id === id);
    if (on) {
      if (picked.length > 1) setPicked(picked.filter((p) => p.id !== id));
      setFull(false);
      return;
    }
    if (picked.length >= SERIES.length) {
      setFull(true);
      return;
    }
    const used = new Set(picked.map((p) => p.slot));
    setPicked([...picked, { id, slot: SERIES.findIndex((_, i) => !used.has(i)) }]);
  };

  const series = drivers
    .filter((d) => picked.some((p) => p.id === d.driver_id))
    .map((d) => ({
      id: d.driver_id,
      label: d.code,
      colour: SERIES[picked.find((p) => p.id === d.driver_id)!.slot],
      points: rounds.map((r) => ({ x: r.round, y: r.drivers[d.driver_id] ?? 0 })),
    }));

  return (
    <section>
      <SectionTitle note="Points after each round. Pick up to six drivers to compare, and hover the chart for the totals.">
        How the title fight unfolded
      </SectionTitle>
      <div className="mb-2 flex flex-wrap items-center gap-1.5" role="group" aria-label="Drivers on the chart">
        {drivers.map((d) => {
          const p = picked.find((x) => x.id === d.driver_id);
          return (
            <button
              key={d.driver_id}
              type="button"
              aria-pressed={!!p}
              onClick={() => toggle(d.driver_id)}
              aria-label={`${d.name}, ${points(d.points)} points`}
              title={`${d.name}, ${points(d.points)} points`}
              className={`flex items-center gap-2 rounded-md border px-2 py-1 text-sm transition-colors ${
                p ? "border-asphalt-500 bg-asphalt-800 text-paint" : "border-asphalt-750 text-asphalt-400 hover:border-asphalt-600 hover:text-paint"
              }`}
            >
              <TeamStripe colour={d.team.colour} className="h-4" />
              <span className="font-semibold">{d.code}</span>
              {p && <span aria-hidden="true" className="h-[3px] w-4 rounded-full" style={{ background: SERIES[p.slot] }} />}
            </button>
          );
        })}
        {!isTop && (
          <button type="button" onClick={() => setPicked(top)} className="ml-1 px-2 py-1 text-sm text-asphalt-400 underline underline-offset-2 hover:text-paint">
            Back to the top six
          </button>
        )}
      </div>
      <p aria-live="polite" className="mb-3 min-h-5 text-sm text-asphalt-300">
        {full ? "Six drivers at a time. Tap one of the highlighted drivers to take them off first." : ""}
      </p>
      <LineChart
        series={series}
        legend={false}
        title={`${c.season} championship points by round: ${series.map((s) => s.label).join(", ")}`}
        yLabel="Points"
        xTick={(r) => `R${r}`}
        xLabel={(r) => `Round ${r}${raceNames[r] ? `, ${raceNames[r]}` : ""}`}
      />
    </section>
  );
}
