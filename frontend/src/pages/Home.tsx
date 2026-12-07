import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link } from "react-router";

import Counter from "../components/bits/Counter";
import { ScrollVelocity } from "../components/bits/ScrollVelocity";
import VariableProximity from "../components/bits/VariableProximity";
import { StartingGrid, type Slot } from "../components/StartingGrid";
import { ErrorState, Headshot, Loading, Page, SectionTitle, TeamStripe } from "../components/ui";
import type { Overview, RacePrediction, Season } from "../lib/api";
import { argmax, longDate, pct, points, sessionTime, shortRaceName } from "../lib/format";
import { gsap, reducedMotion, useGSAP } from "../lib/motion";
import { useChampionship, useOverview, useRace, useSeason } from "../lib/queries";

// below the fold, so it loads after the rest of the page
const MiniRace = lazy(() => import("../components/race/MiniRace").then((m) => ({ default: m.MiniRace })));

export function Home() {
  const overview = useOverview();
  const next = overview.data?.next;
  const race = useRace(next?.season, next?.round);
  const season = useSeason(overview.data?.season);

  if (overview.error) return <Page><ErrorState error={overview.error} onRetry={() => overview.refetch()} /></Page>;
  // Not loading and no error doesn't mean there's data: a retry waits while the tab is in the background.
  const o = overview.data;
  if (!o) return <Page><Loading label="Loading the next race" /></Page>;

  return (
    <>
      {next ? <Hero o={o} race={race.data} /> : <SeasonOver o={o} season={season.data} />}
      {race.data && <Ticker race={race.data} />}
      <Page className="space-y-20 pt-16 md:pt-20">
        {/* once the season is over, the top of the page is the champion's */}
        {o.clinch && next && <Champion o={o} />}
        {o.last && <LastRace o={o} />}
        {season.data && <SeasonStrip season={season.data} />}
        {o.model && <TrackRecord o={o} />}
        {/* a toy, not a prediction, so it goes last */}
        <section>
          <SectionTitle
            note={
              <>
                Pick a circuit and watch five quick laps, with each car's pace set by the model's pecking order for that
                track. It's just for fun: the real odds are on the{" "}
                <Link to="/race" className="underline underline-offset-2 hover:text-paint">race page</Link>.
              </>
            }
          >
            Just for fun: five laps on any circuit
          </SectionTitle>
          <Suspense fallback={<div className="aspect-[16/9] animate-pulse rounded-xl bg-asphalt-850" />}>
            <MiniRace defaultCircuit={next?.circuit_id} />
          </Suspense>
        </section>
      </Page>
    </>
  );
}

function Hero({ o, race }: { o: Overview; race?: RacePrediction }) {
  const next = o.next!;
  const drivers = race?.drivers ?? [];
  const fav = drivers[0];
  const post = race?.mode === "post_quali";
  const ordered = [...drivers].sort((a, b) =>
    post ? (a.grid ?? 99) - (b.grid ?? 99) : (a.exp_grid ?? a.exp_pos) - (b.exp_grid ?? b.exp_pos),
  );
  const bestWin = argmax(ordered.map((d) => d.p_win));
  const slots: Slot[] = ordered.map((d, i) => ({ driver: d, valueLabel: pct(d.p_win), best: i === bestWin }));
  const isFinale = next.round === next.n_rounds;
  const sessions = next.sessions;
  const heroRef = useRef<HTMLElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const lampsRef = useRef<HTMLSpanElement>(null);

  // Lights out: five red lights come on one by one, go out, and the field launches onto the grid.
  // Played once per visit; skipped entirely with "reduce motion".
  useGSAP(
    () => {
      if (!slots.length || !gridRef.current || reducedMotion() || sessionStorage.getItem("gc-lights")) return;
      sessionStorage.setItem("gc-lights", "1");
      const items = gridRef.current.querySelectorAll('[role="listitem"]');
      const lamps = lampsRef.current?.querySelectorAll("[data-lamp]") ?? [];
      const tl = gsap.timeline({ delay: 0.2 });
      tl.set(items, { autoAlpha: 0, y: 18 });
      lamps.forEach((lamp, i) =>
        tl.to(lamp, { backgroundColor: "#ff2a1f", boxShadow: "0 0 12px 2px rgba(255,42,31,0.6)", duration: 0.05 }, 0.1 + i * 0.26),
      );
      tl.to(lamps, { backgroundColor: "#3a1513", boxShadow: "0 0 0 0 rgba(0,0,0,0)", duration: 0.05 }, "+=0.5");
      tl.to(items, { autoAlpha: 1, y: 0, duration: 0.55, ease: "power4.out", stagger: 0.03 }, "<");
    },
    { dependencies: [slots.length], scope: heroRef },
  );

  return (
    <section ref={heroRef} className="border-b border-asphalt-750">
      <div className="wrap grid gap-12 pb-16 pt-12 md:pt-16 lg:grid-cols-[1.05fr_1fr] lg:gap-16">
        <div className="flex flex-col">
          <p className="text-asphalt-300">
            Round {next.round} of {next.n_rounds}
            {isFinale ? ", the season finale" : ""}
          </p>
          <h1 className="display mt-3 text-5xl sm:text-6xl xl:text-7xl">
            <VariableProximity
              label={next.race_name}
              containerRef={heroRef}
              radius={130}
              falloff="gaussian"
              fromFontVariationSettings="'wdth' 112, 'wght' 760"
              toFontVariationSettings="'wdth' 125, 'wght' 900"
            />
          </h1>
          <p className="mt-4 text-lg text-asphalt-300">
            {next.circuit_name}, {next.locality}. Race on {longDate(sessions.race_start ?? next.date)}.
          </p>

          {fav ? (
            <p className="mt-10 max-w-xl text-2xl font-semibold leading-snug md:text-[1.75rem]">
              {fav.name} is the favourite:{" "}
              <span className="text-purple">
                <Counter value={Math.round(fav.p_win * 100)} suffix="%" fontSize="inherit" />
              </span>{" "}
              to win and <Counter value={Math.round(fav.p_podium * 100)} suffix="%" fontSize="inherit" /> to finish on the
              podium.
            </p>
          ) : (
            <div className="mt-10 h-16 max-w-xl rounded bg-asphalt-850" />
          )}
          <p className="mt-4 max-w-xl text-asphalt-300">
            {post
              ? "Qualifying is done, so this uses the real starting grid."
              : "Qualifying hasn't happened yet, so this is the grid the model expects."}{" "}
            Every number updates as each session finishes.
          </p>

          <div className="mt-8 flex flex-wrap gap-3">
            <Link to="/race" className="btn btn-primary">See the full prediction</Link>
            <Link to="/grid-lab" className="btn btn-ghost">Set your own grid</Link>
          </div>

          <dl className="mt-auto grid grid-cols-2 gap-x-6 gap-y-4 pt-12 text-base sm:grid-cols-3">
            {(["fp1", "fp2", "fp3", "sprint_quali", "sprint", "quali", "race_start"] as const)
              .filter((k) => sessions[k])
              .map((k) => {
                const past = new Date(sessions[k]!).getTime() < Date.now();
                return (
                  <div key={k} className={past ? "text-asphalt-500" : ""}>
                    <dt className="text-asphalt-400">{LABEL[k]}</dt>
                    <dd className="tnum font-medium">{sessionTime(sessions[k])}</dd>
                  </div>
                );
              })}
          </dl>
        </div>

        <div ref={gridRef}>
          <div className="mb-4 flex items-center justify-between text-base text-asphalt-400">
            <span className="flex items-center gap-3">
              {post ? "Starting grid" : "Expected grid"}
              <span ref={lampsRef} aria-hidden="true" className="flex gap-1">
                {[0, 1, 2, 3, 4].map((i) => (
                  <span key={i} data-lamp className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: "#3a1513" }} />
                ))}
              </span>
            </span>
            <span>Chance to win</span>
          </div>
          {slots.length ? (
            <StartingGrid slots={slots} label={`${post ? "Starting" : "Expected"} grid with each driver's chance to win`} />
          ) : (
            <Loading label="Running 20,000 races" />
          )}
        </div>
      </div>
    </section>
  );
}

/** After the last race, until the next calendar is out: the champion, the season in numbers, and
 *  the final standings parked on the grid (the champion on pole). */
function SeasonOver({ o, season }: { o: Overview; season?: Season }) {
  const champ = useChampionship(o.season);
  const heroRef = useRef<HTMLElement>(null);
  const standings = champ.data?.standings.drivers ?? [];
  const [leader, second] = standings;
  const team = champ.data?.standings.constructors[0];
  const champion = o.clinch?.champion ?? leader;
  const title = o.clinch;
  const rounds = champ.data?.rounds_done ?? 0;
  const winners = new Set((season?.races ?? []).flatMap((r) => (r.winner ? [r.winner.driver_id] : []))).size;
  const record = season?.model_record;
  const slots: Slot[] = standings.map((d, i) => ({ driver: d, valueLabel: points(d.points), best: i === 0 }));

  // The cars roll onto the grid once per visit (index.css stills it for "reduce motion").
  const [animate] = useState(() => !sessionStorage.getItem("gc-final"));
  useEffect(() => {
    if (slots.length) sessionStorage.setItem("gc-final", "1");
  }, [slots.length]);

  if (champ.data && !rounds) {
    return (
      <section className="border-b border-asphalt-750">
        <div className="wrap pb-16 pt-12 md:pt-16">
          <h1 className="display text-5xl sm:text-6xl">The {o.season} season starts soon</h1>
          <p className="mt-4 max-w-2xl text-lg text-asphalt-300">
            Odds go up as soon as the first race is on the calendar. Until then, replay a past season in the simulator.
          </p>
          <Link to="/simulator" className="btn btn-primary mt-8">Replay a season</Link>
        </div>
      </section>
    );
  }

  const spare = title?.races_to_spare ?? 0;
  const facts: Array<{ label: string; value: string; note?: string }> = [
    { label: "Races", value: rounds ? String(rounds) : "" },
    { label: "Different winners", value: winners ? String(winners) : "" },
    { label: "Title decided", value: title?.clinched_at ? shortRaceName(title.clinched_at) : "",
      note: spare > 0 ? `${spare} ${spare === 1 ? "race" : "races"} early` : "At the final round" },
    { label: "Champion's podiums", value: leader && rounds ? `${leader.podiums} of ${rounds}` : "" },
    { label: "Constructors' champion", value: team?.name ?? "" },
    { label: "Model's favourite won", value: record ? `${record.called} of ${record.races} races` : "" },
  ];
  const TOP = 10; // the rest are a click away on the championship page

  return (
    <section ref={heroRef} className="border-b border-asphalt-750">
      <div className="wrap grid gap-12 pb-16 pt-12 md:pt-16 lg:grid-cols-[1.05fr_1fr] lg:gap-16">
        <div>
          <p className="text-asphalt-300">{rounds ? `All ${rounds} rounds of ${o.season} are done` : `The ${o.season} season is over`}</p>
          {champion ? (
            <>
              <h1 className="display mt-3 text-5xl sm:text-6xl xl:text-7xl">
                <VariableProximity
                  label={champion.name}
                  containerRef={heroRef}
                  radius={130}
                  falloff="gaussian"
                  fromFontVariationSettings="'wdth' 112, 'wght' 760"
                  toFontVariationSettings="'wdth' 125, 'wght' 900"
                />
              </h1>
              <p className="mt-4 flex items-center gap-3 text-lg text-asphalt-300">
                <TeamStripe colour={champion.team.colour} className="h-5" />
                {o.season} world champion with {champion.team.name}
              </p>
            </>
          ) : (
            <div className="mt-3 h-24 max-w-xl rounded bg-asphalt-850" />
          )}

          {leader && second ? (
            <p className="mt-10 max-w-xl text-2xl font-semibold leading-snug md:text-[1.75rem]">
              {leader.wins} {leader.wins === 1 ? "win" : "wins"} from {rounds} races, and {points(leader.points - second.points)}{" "}
              points clear of {second.name} by the end.
            </p>
          ) : (
            <div className="mt-10 h-16 max-w-xl rounded bg-asphalt-850" />
          )}
          <p className="mt-4 max-w-xl text-asphalt-300">
            {team && champion
              ? team.id === champion.team.id
                ? `${team.name} took the constructors' title too. `
                : `${team.name} won the constructors' title. `
              : ""}
            Odds for {o.season + 1} go up as soon as its first race is on the calendar.
          </p>

          <div className="mt-8 flex flex-wrap gap-3">
            <Link to="/simulator" className="btn btn-primary">Replay a season</Link>
            <Link to="/grid-lab" className="btn btn-ghost">Set your own grid</Link>
          </div>
        </div>

        <div>
          <div className="mb-4 flex items-center justify-between text-base text-asphalt-400">
            <span className="flex items-center gap-3">
              Final standings
              {/* the chequered flag, where race week has the start lights */}
              <span
                aria-hidden="true"
                className="h-3 w-6 rounded-[2px] ring-1 ring-paint/25"
                style={{ background: "repeating-conic-gradient(var(--color-paint) 0 25%, transparent 0 50%) 0 0 / 6px 6px" }}
              />
            </span>
            <span>Points</span>
          </div>
          {slots.length ? (
            <StartingGrid slots={slots.slice(0, TOP)} animate={animate} label={`Final ${o.season} drivers' standings, top ${TOP}, with points`} />
          ) : champ.error ? (
            <ErrorState error={champ.error} onRetry={() => champ.refetch()} />
          ) : (
            <Loading label="Adding up the points" />
          )}
          {standings.length > TOP && (
            <Link to="/championship" className="mt-5 inline-block text-asphalt-300 underline underline-offset-4 hover:text-paint">
              See all {standings.length} drivers in the final standings
            </Link>
          )}
        </div>

        <dl className="grid grid-cols-2 gap-x-6 gap-y-6 border-t border-asphalt-750 pt-8 sm:grid-cols-3 lg:col-span-2 xl:grid-cols-6">
          {facts.filter((f) => f.value).map((f) => (
            <div key={f.label}>
              <dt className="text-asphalt-400">{f.label}</dt>
              <dd className="tnum mt-1 text-xl font-semibold">{f.value}</dd>
              {f.note && <dd className="text-sm text-asphalt-400">{f.note}</dd>}
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

/** The next race's odds on a trackside-board band that speeds up as you scroll. */
function Ticker({ race }: { race: RacePrediction }) {
  const line = (
    <span className="inline-flex items-center">
      {race.drivers.slice(0, 12).map((d) => (
        <span key={d.driver_id} className="mx-7 inline-flex items-center gap-3">
          <span aria-hidden="true" className="inline-block h-[0.8em] w-[0.22em] -skew-x-12 rounded-[1px]" style={{ background: d.team.colour }} />
          <span>{d.code}</span>
          <span className="text-asphalt-400">{pct(d.p_win)}</span>
        </span>
      ))}
    </span>
  );
  return (
    <div className="overflow-hidden border-b border-asphalt-750 bg-asphalt-950/40 py-4" aria-label={`Chance to win the ${race.race_name}`}>
      <ScrollVelocity texts={[line]} velocity={28} numCopies={3} fadeEdges skewWithVelocity={6} className="display text-2xl md:text-3xl" />
    </div>
  );
}

const LABEL: Record<string, string> = {
  fp1: "Practice 1", fp2: "Practice 2", fp3: "Practice 3", sprint_quali: "Sprint qualifying",
  sprint: "Sprint", quali: "Qualifying", race_start: "Race",
};

function Champion({ o }: { o: Overview }) {
  const c = o.clinch!;
  return (
    <section>
      <div className="panel relative overflow-hidden p-6 md:p-10">
        <div aria-hidden="true" className="absolute inset-y-0 left-0 w-1.5" style={{ background: c.champion.team.colour }} />
        <div className="flex flex-col gap-8 md:flex-row md:items-center">
          <Headshot driver={c.champion} size={112} />
          <div className="flex-1">
            <p className="text-asphalt-300">{o.season} drivers' champion</p>
            <h2 className="display mt-2 text-4xl md:text-5xl">{c.champion.name}</h2>
            <p className="mt-3 max-w-2xl text-lg text-asphalt-300">
              {c.races_to_spare > 0
                ? `Settled at the ${c.clinched_at} with ${c.races_to_spare} ${c.races_to_spare === 1 ? "race" : "races"} to spare. ${c.margin} points clear of ${c.runner_up_name}.`
                : `Decided at the final round, ${c.margin} points ahead of ${c.runner_up_name}.`}
              {c.constructors?.winner_name ? ` ${c.constructors.winner_name} won the constructors' title.` : ""}
            </p>
          </div>
          <div className="flex flex-col gap-3">
            <Link to="/simulator" className="btn btn-primary">Replay a season in the simulator</Link>
            <Link to="/championship" className="btn btn-ghost">Final standings</Link>
          </div>
        </div>
      </div>
    </section>
  );
}

function LastRace({ o }: { o: Overview }) {
  const l = o.last!;
  const call = l.model_call;
  const pick = call ? l.podium.find((d) => d.driver_id === call.pick) : undefined;
  return (
    <section>
      <SectionTitle note={`Round ${l.round}, ${longDate(l.date)}`}>Last time out: {l.race_name}</SectionTitle>
      <div className="grid gap-6 md:grid-cols-[1.3fr_1fr]">
        <ol className="space-y-2">
          {l.podium.map((d, i) => (
            <li key={d.driver_id} className="panel flex items-center gap-4 px-4 py-3">
              <span className="display w-7 text-3xl text-asphalt-400">{i + 1}</span>
              <Headshot driver={d} size={40} />
              <span className="min-w-0">
                <span className="block font-semibold">{d.name}</span>
                <span className="block text-sm text-asphalt-400">{d.team.name}</span>
              </span>
            </li>
          ))}
        </ol>
        {call && (
          <div className="panel flex flex-col justify-center gap-1 p-5" style={{ borderLeft: `3px solid var(--color-${call.correct ? "purple" : "pit"})` }}>
            <p className="font-semibold">{call.correct ? "Called it." : "Missed this one."}</p>
            <p className="text-asphalt-300">
              Before the race the model's favourite was {pick?.name ?? call.pick.replace(/_/g, " ")} at {pct(call.p_win)}.
              {!call.correct && call.winner_p_win != null && ` It gave the winner ${pct(call.winner_p_win)}.`}
            </p>
            <Link to={`/race/${l.season}/${l.round}`} className="mt-2 text-sm text-asphalt-300 underline underline-offset-2 hover:text-paint">
              Prediction against the result
            </Link>
          </div>
        )}
      </div>
    </section>
  );
}

/** The season as one ribbon: a slice per race in the winner's team colour, with a dot under it when
 *  the model's favourite won. Hover or focus a slice for the details; click it for the race. */
function SeasonStrip({ season }: { season: Season }) {
  const rec = season.model_record;
  const races = season.races;
  const ref = useRef<HTMLElement>(null);
  const wins = new Map<string, { name: string; colour: string; wins: number }>();
  for (const r of races) {
    if (!r.winner) continue;
    const t = r.winner.team;
    const cur = wins.get(t.id) ?? { name: t.name, colour: t.colour, wins: 0 };
    cur.wins += 1;
    wins.set(t.id, cur);
  }
  const teams = [...wins.values()].sort((a, b) => b.wins - a.wins);

  // the slices rise in, left to right, the first time the section scrolls into view
  useGSAP(
    () => {
      if (reducedMotion()) return;
      gsap.from("[data-slice]", {
        scaleY: 0,
        transformOrigin: "bottom center",
        duration: 0.6,
        ease: "power3.out",
        stagger: 0.025,
        scrollTrigger: { trigger: ref.current, start: "top 80%", once: true },
      });
    },
    { scope: ref, dependencies: [races.length] },
  );

  return (
    <section ref={ref}>
      <SectionTitle
        note={
          rec
            ? `The model's pre-race favourite won ${rec.called} of ${rec.races} races, predicted with a model that hadn't seen a single ${season.season} result in training.`
            : undefined
        }
      >
        {season.season}, race by race
      </SectionTitle>

      <ol className="mt-8 grid gap-[3px]" style={{ gridTemplateColumns: `repeat(${races.length}, minmax(0, 1fr))` }}>
        {races.map((r, i) => {
          const pick = r.model_pick;
          // the card opens towards the middle of the page, so it never hangs off either edge
          const third = (i + 0.5) / races.length;
          const place = third < 1 / 3 ? "left-0" : third > 2 / 3 ? "right-0" : "left-1/2 -translate-x-1/2";
          const said = r.winner
            ? `${r.winner.name} won.${pick ? ` The model's favourite, ${pick.code} at ${pct(pick.p_win)}, ${pick.correct ? "won" : "didn't"}.` : ""}`
            : r.status === "next" ? "Next race." : "Still to come.";
          return (
            <li key={r.round} className="group relative">
              <Link
                to={r.status === "completed" ? `/race/${season.season}/${r.round}` : "/race"}
                aria-label={`Round ${r.round}, ${r.race_name}: ${said}`}
                className="block rounded-[3px] outline-none focus-visible:ring-2 focus-visible:ring-paint focus-visible:ring-offset-4 focus-visible:ring-offset-asphalt-900"
              >
                <span
                  data-slice
                  className={`block h-10 rounded-[3px] transition-[filter,translate] duration-150 group-hover:-translate-y-0.5 group-hover:brightness-110 md:h-14 ${
                    r.winner ? "" : r.status === "next" ? "border-2 border-paint" : "border border-asphalt-750 bg-asphalt-850"
                  }`}
                  style={r.winner ? { background: r.winner.team.colour } : undefined}
                />
                <span className="mt-2 hidden truncate text-center text-xs font-semibold tracking-wide text-asphalt-300 xl:block">
                  {r.winner?.code ?? " "}
                </span>
                <span aria-hidden="true" className="mt-2 flex h-2 justify-center">
                  {r.winner && pick && (
                    <span className={`h-2 w-2 rounded-full ${pick.correct ? "bg-purple" : "border border-asphalt-500"}`} />
                  )}
                </span>
              </Link>
              <div
                aria-hidden="true"
                className={`pointer-events-none absolute bottom-full z-20 mb-3 hidden w-64 rounded-lg md:block border border-asphalt-750 bg-asphalt-900 p-4 text-sm opacity-0 shadow-xl transition-opacity duration-150 group-focus-within:opacity-100 group-hover:opacity-100 ${place}`}
              >
                <p className="text-asphalt-400">Round {r.round}{r.has_sprint ? ", with a sprint" : ""}</p>
                <p className="text-base font-semibold">{shortRaceName(r.race_name)}</p>
                {r.winner ? (
                  <>
                    <p className="mt-3 flex items-center gap-2">
                      <TeamStripe colour={r.winner.team.colour} className="h-4" />
                      {r.winner.name} won
                    </p>
                    {pick && (
                      <p className="mt-1 text-asphalt-300">
                        Favourite: {pick.code} at <span className="tnum">{pct(pick.p_win)}</span>. {pick.correct ? "Called it." : "Missed."}
                      </p>
                    )}
                  </>
                ) : (
                  <p className="mt-3 text-asphalt-300">{r.status === "next" ? "Next race" : "Still to come"}</p>
                )}
              </div>
            </li>
          );
        })}
      </ol>

      <div className="mt-6 flex flex-wrap items-center justify-between gap-x-10 gap-y-4 text-sm text-asphalt-300">
        <p className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <span className="text-asphalt-400">Wins</span>
          {teams.map((t) => (
            <span key={t.name} className="flex items-center gap-2">
              <TeamStripe colour={t.colour} className="h-4" />
              {t.name} <span className="tnum font-semibold text-paint">{t.wins}</span>
            </span>
          ))}
        </p>
        <p className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <span className="flex items-center gap-2">
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-purple" /> Favourite won
          </span>
          <span className="flex items-center gap-2">
            <span aria-hidden="true" className="h-2 w-2 rounded-full border border-asphalt-500" /> Favourite lost
          </span>
        </p>
      </div>
    </section>
  );
}

function TrackRecord({ o }: { o: Overview }) {
  const m = o.model!.overall;
  const grid = o.model!.baselines.grid;
  const ref = useRef<HTMLElement>(null);
  useGSAP(
    () => {
      if (reducedMotion()) return;
      gsap.from("[data-bar]", {
        scaleX: 0,
        transformOrigin: "left center",
        duration: 1.1,
        ease: "power3.out",
        stagger: 0.12,
        scrollTrigger: { trigger: ref.current, start: "top 80%", once: true },
      });
    },
    { scope: ref },
  );
  return (
    <section ref={ref} className="grid gap-10 md:grid-cols-[1fr_1.1fr] md:items-center">
      <div>
        <SectionTitle>Track record</SectionTitle>
        <p className="text-lg text-asphalt-300">
          Every race since 2014 was predicted by a model trained only on earlier seasons, the way it would have run live.
          Across {m.events} races its favourite won {pct(m.winner_hit)} of the time
          {grid ? `, against ${pct(grid.winner_hit)} for "whoever starts on pole"` : ""}.
        </p>
        <Link to="/how-it-works" className="btn btn-ghost mt-6">How the model works</Link>
      </div>
      <div className="panel space-y-5 p-6">
        <Compare label="Favourite wins" model={m.winner_hit} base={grid?.winner_hit} />
        <Compare label="Podium places called" model={m.podium_overlap} base={grid?.podium_overlap} />
      </div>
    </section>
  );
}

function Compare({ label, model, base }: { label: string; model: number; base?: number }) {
  // purple marks whichever is actually better, even when that isn't us
  return (
    <div>
      <p className="mb-2 font-medium">{label}</p>
      <div className="space-y-2 text-sm">
        <Row name="Gridcast" v={model} best={base == null || model >= base} />
        {base != null && <Row name="Grid order" v={base} best={base > model} />}
      </div>
    </div>
  );
}

function Row({ name, v, best = false }: { name: string; v: number; best?: boolean }) {
  return (
    <div className="grid grid-cols-[minmax(0,11rem)_1fr_3rem] items-center gap-3">
      <span className="truncate text-asphalt-300">{name}</span>
      <span data-bar className="h-3 rounded-r-[3px]" style={{ width: `${v * 100}%`, background: best ? "var(--color-purple)" : "var(--color-asphalt-500)" }} />
      <span className="tnum text-right">{pct(v)}</span>
    </div>
  );
}
