import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { Headline } from "../components/Headline";
import { LitName } from "../components/LitName";
import { LineChart, LineKey } from "../components/LineChart";
import { ShareButton, usePageTitle } from "../components/ShareButton";
import { SimField } from "../components/SimField";
import { DriverTag, ErrorState, Loading, Page, ProbBar, SectionTitle, Select, TeamStripe } from "../components/ui";
import type { Championship as Champ, DriverCard, StandingDriver } from "../lib/api";
import { points, shortRaceName } from "../lib/format";
import { TOUCH, useMedia } from "../lib/media";
import { useTowerIn } from "../lib/motion";
import { useChampionship, useSeason, useSeasons } from "../lib/queries";
import { inHundred } from "../lib/story";
import { lineStyle, SLOTS } from "../lib/slots";

export function Championship() {
  const params = useParams();
  const navigate = useNavigate();
  const seasons = useSeasons();
  const season = params.season ? Number(params.season) : seasons.data?.current;
  const champ = useChampionship(season);
  const sched = useSeason(season);
  const isCurrent = season === seasons.data?.current;
  const c = champ.data;
  const told = c ? tellTitle(c, isCurrent) : null;
  const team = c ? tellTeam(c, isCurrent, told?.who?.team.id) : null;
  usePageTitle(told ? `The ${season} championship: ${told.headline}` : season ? `The ${season} championship` : "Championship");

  if (!season) return <Page>{seasons.error ? <ErrorState error={seasons.error} /> : <Loading />}</Page>;
  const raceNames = Object.fromEntries((sched.data?.races ?? []).map((r) => [r.round, shortRaceName(r.race_name)]));

  return (
    <Page>
      {/* the answer first: who has won it, or who is most likely to */}
      <header className="flex flex-col gap-8 lg:flex-row lg:items-start lg:justify-between">
        <div className="max-w-4xl">
          <p className="text-lg text-asphalt-300">
            The {season} championship{c ? `, after ${c.rounds_done} of ${c.rounds_total} rounds` : ""}.
          </p>
          {told?.who ? (
            <>
              <h1 className="sr-only">{told.headline}</h1>
              <div className="mt-5">
                <LitName
                  key={`${c?.season}-${told.who.driver_id}`}
                  text={told.who.family_name}
                  colour={told.who.team.colour}
                  label={`Light up ${told.who.family_name}'s name again`}
                  className="text-[clamp(2.75rem,14vw,7.5rem)]"
                  delay={0.2}
                  duration={1.05}
                  chequer={!!c?.clinch.drivers}
                />
              </div>
              <Headline as="h2" delay={1.05} className="display mt-6 text-3xl text-asphalt-300 sm:text-5xl xl:text-6xl">{told.rest ?? ""}</Headline>
            </>
          ) : (
            <Headline className="display mt-4 text-4xl sm:text-6xl xl:text-7xl">{told?.headline ?? " "}</Headline>
          )}
          {told?.sub && <p className="mt-6 max-w-3xl text-xl leading-snug text-asphalt-300 md:text-2xl">{told.sub}</p>}
          {/* the constructors' champion, in the same light, just after */}
          {team && (
            <div className="mt-10">
              <LitName
                key={`${c?.season}-${team.id}`}
                text={team.name}
                colour={team.colour}
                label={`Light up ${team.name} again`}
                className="text-[clamp(1.9rem,7vw,3.75rem)]"
                delay={told?.who ? 1.6 : 0.3}
                duration={0.8}
                thin
              />
              <p className="mt-4 max-w-3xl text-lg leading-snug text-asphalt-300 md:text-xl">{team.line}</p>
            </div>
          )}
          <div className="mt-8 flex flex-wrap gap-3">
            {told && <ShareButton title={`The ${season} championship: ${told.headline}`} text={team?.line} />}
            {season >= 2014 && <Link to={`/season/${season}`} className="btn btn-ghost">How sure was the model? The season replayed</Link>}
          </div>
        </div>
        <div className="order-first shrink-0 lg:order-last">
          <Select label="Season" value={season} onChange={(v) => navigate(`/championship/${v}`)}>
            {(seasons.data?.seasons ?? [season]).slice().reverse().map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </Select>
        </div>
      </header>
      {champ.error && <ErrorState error={champ.error} onRetry={() => champ.refetch()} />}
      {!c && !champ.error && <Loading label="Adding up the points" />}
      {c && (
        <div className="mt-14 space-y-20">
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

/** The title in two sentences: decided, or out of 100 simulated seasons. `who` and `rest` split the
 *  headline for the timing board: who it is, then the rest of the sentence. */
function tellTitle(c: Champ, isCurrent: boolean): { headline: string; sub: string; who?: DriverCard; rest?: string } {
  const [first, second] = c.standings.drivers;
  const left = c.rounds_total - c.rounds_done;
  const gap = first && second ? points(first.points - second.points) : "";
  const d = c.clinch.drivers;
  if (d) {
    const champ = c.standings.drivers.find((x) => x.driver_id === d.winner);
    const surname = champ?.family_name ?? d.winner_name ?? "";
    const settled = d.races_to_spare > 0
      ? `Settled at the ${d.clinched_at} with ${d.races_to_spare} ${d.races_to_spare === 1 ? "race" : "races"} to spare.`
      : `It went down to the final round, the ${d.clinched_at}.`;
    const now = left > 0
      ? `${first?.name} leads ${second?.name} by ${gap} points with ${left} ${left === 1 ? "race" : "races"} left, more than anyone can still score.`
      : `${first?.name} finished ${gap} points ahead of ${second?.name}.`;
    const rest = `${isCurrent && left > 0 ? "has won" : "won"} the ${c.season} title`;
    return { headline: `${surname} ${rest}`, sub: `${settled} ${now}`, who: champ, rest };
  }
  const odds = c.live_odds;
  if (!odds || !odds.drivers.length) {
    return { headline: `The ${c.season} championship`, sub: first && second ? `${first.name} leads ${second.name} by ${gap} points.` : "" };
  }
  const counts = inHundred(odds.drivers.map((x) => x.p_title));
  const lead = odds.drivers[0];
  const rest = `wins the title ${counts[0]} times in 100`;
  return {
    headline: `${lead.family_name} ${rest}`,
    sub: first && second ? `${first.name} leads ${second.name} by ${gap} points with ${left} ${left === 1 ? "race" : "races"} left.` : "",
    who: lead,
    rest,
  };
}

/** The constructors' title in a sentence: who won it and where it was sealed, or while it's open, who
 *  wins it most often in the simulations (or who leads, when there are no simulations). */
function tellTeam(c: Champ, isCurrent: boolean, driversTeam?: string): { id: string; name: string; colour: string; line: string } | null {
  const teams = c.standings.constructors;
  const [first, second] = teams;
  if (!first) return null;
  const left = c.rounds_total - c.rounds_done;
  const k = c.clinch.constructors;
  if (k) {
    const t = teams.find((x) => x.id === k.winner) ?? first;
    const too = driversTeam === t.id ? " too" : "";
    const sealed =
      k.races_to_spare > 0
        ? `sealed at the ${k.clinched_at} with ${k.races_to_spare} ${k.races_to_spare === 1 ? "race" : "races"} to spare`
        : `settled at the final round, the ${k.clinched_at}`;
    const after = left === 0 && second ? ` They finished ${points(first.points - second.points)} points ahead of ${second.name}.` : "";
    return { ...t, line: `${t.name} ${isCurrent && left > 0 ? "have won" : "took"} the constructors' title${too}, ${sealed}.${after}` };
  }
  const odds = c.live_odds?.constructors;
  if (odds?.length) {
    const lead = odds[0];
    const t = teams.find((x) => x.id === lead.id) ?? lead;
    return { id: t.id, name: t.name, colour: t.colour, line: `${t.name} win the constructors' title ${inHundred(odds.map((x) => x.p_title))[0]} times in 100.` };
  }
  return { ...first, line: second ? `${first.name} lead the constructors' standings by ${points(first.points - second.points)} points.` : "" };
}

/** The title is mathematically decided: predictions are closed, the simulator is open. */
function Closed({ c, isCurrent }: { c: Champ; isCurrent: boolean }) {
  return (
    <section className="grid gap-6 border-y border-asphalt-750 py-8 md:grid-cols-[minmax(0,1fr)_auto] md:items-center md:gap-12">
      <div>
        <h2 className="text-xl font-bold" style={{ fontStretch: "112%" }}>
          {isCurrent ? "Nothing left to predict this year" : "How else could it have gone?"}
        </h2>
        <p className="mt-2 max-w-3xl text-asphalt-300">
          Rewind any season since 2014 to any round, change the points system or a team's pace, and let the model play out
          the rest of the year thousands of times.{isCurrent ? " Start it from the summer break and see how likely this title really was." : ""}
        </p>
      </div>
      <div className="flex flex-wrap gap-3">
        <Link to={`/simulator?season=${c.season}`} className="btn btn-primary">Open the season simulator</Link>
        {isCurrent && <Link to="/race" className="btn btn-ghost">See the race predictions</Link>}
      </div>
    </section>
  );
}

/** Still open: the title as 100 simulated seasons, piled by champion. */
function LiveOdds({ c }: { c: Champ }) {
  const odds = c.live_odds;
  if (!odds) return null;
  return (
    <section>
      <SimField
        key={c.season}
        entries={odds.drivers.map((d) => ({ ...d, p_win: d.p_title }))}
        what="seasons"
        count={odds.n_sims.toLocaleString()}
        max={6}
      />
      <Link to={`/simulator?season=${c.season}`} className="btn btn-ghost mt-8">Change the assumptions in the simulator</Link>
    </section>
  );
}

function DriverStandings({ c }: { c: Champ }) {
  const tower = useRef<HTMLElement>(null);
  useTowerIn(tower, "tbody > tr", [c.season]);
  return (
    <section ref={tower}>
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
            <tr key={d.driver_id} className="border-t border-asphalt-800">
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
  const tower = useRef<HTMLElement>(null);
  useTowerIn(tower, "ol > li", [c.season]);
  return (
    <section ref={tower}>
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
  const touch = useMedia(TOUCH);
  const drivers = c.standings.drivers;
  const rounds = c.standings.progression.progression;
  const top = drivers.slice(0, SLOTS).map((d, slot) => ({ id: d.driver_id, slot }));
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
    if (picked.length >= SLOTS) {
      setFull(true);
      return;
    }
    const used = new Set(picked.map((p) => p.slot));
    setPicked([...picked, { id, slot: [...Array(SLOTS).keys()].find((i) => !used.has(i))! }]);
  };

  const series = drivers
    .filter((d) => picked.some((p) => p.id === d.driver_id))
    .map((d) => ({
      id: d.driver_id,
      label: d.code,
      ...lineStyle(picked.find((p) => p.id === d.driver_id)!.slot),
      points: rounds.map((r) => ({ x: r.round, y: r.drivers[d.driver_id] ?? 0 })),
    }));

  return (
    <section>
      <SectionTitle note={`Points after each round. Pick up to six drivers to compare, and ${touch ? "tap or slide along" : "hover over"} the chart for the totals.`}>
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
              {p && <LineKey {...lineStyle(p.slot)} />}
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
