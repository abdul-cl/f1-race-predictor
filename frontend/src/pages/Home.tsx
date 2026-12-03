import { lazy, Suspense, useRef } from "react";
import { Link } from "react-router";

import Counter from "../components/bits/Counter";
import { ScrollVelocity } from "../components/bits/ScrollVelocity";
import VariableProximity from "../components/bits/VariableProximity";
import { StartingGrid, type Slot } from "../components/StartingGrid";
import { ErrorState, Headshot, Loading, Page, SectionTitle, TeamStripe } from "../components/ui";
import type { Overview, RacePrediction, Season } from "../lib/api";
import { argmax, longDate, pct, sessionTime, shortRaceName } from "../lib/format";
import { gsap, reducedMotion, useGSAP } from "../lib/motion";
import { useOverview, useRace, useSeason } from "../lib/queries";

// below the fold, so it loads after the rest of the page
const MiniRace = lazy(() => import("../components/race/MiniRace").then((m) => ({ default: m.MiniRace })));

export function Home() {
  const overview = useOverview();
  const next = overview.data?.next;
  const race = useRace(next?.season, next?.round);
  const season = useSeason(overview.data?.season);

  if (overview.isLoading) return <Page><Loading label="Loading the next race" /></Page>;
  if (overview.error) return <Page><ErrorState error={overview.error} onRetry={() => overview.refetch()} /></Page>;
  const o = overview.data!;

  return (
    <>
      {next ? <Hero o={o} race={race.data} /> : <Page><p className="text-lg">No race scheduled yet.</p></Page>}
      {race.data && <Ticker race={race.data} />}
      <Page className="space-y-20 pt-0 md:pt-0">
        <section className="pt-16">
          <SectionTitle
            note={
              <>
                Five quick laps on whichever circuit you pick, with each car's pace set by the model's pecking order for that
                track. For the actual odds, see the{" "}
                <Link to="/race" className="underline underline-offset-2 hover:text-paint">race page</Link>.
              </>
            }
          >
            Race on any circuit
          </SectionTitle>
          <Suspense fallback={<div className="aspect-[16/9] animate-pulse rounded-xl bg-asphalt-850" />}>
            <MiniRace defaultCircuit={next?.circuit_id} />
          </Suspense>
        </section>
        {o.clinch && <Champion o={o} />}
        {o.last && <LastRace o={o} />}
        {season.data && <SeasonStrip season={season.data} />}
        {o.model && <TrackRecord o={o} />}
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
      <div className="mx-auto grid max-w-[1240px] gap-12 px-5 pb-16 pt-12 md:pt-16 lg:grid-cols-[1.05fr_1fr] lg:gap-16">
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

          <dl className="mt-auto grid grid-cols-2 gap-x-6 gap-y-3 pt-12 text-sm sm:grid-cols-3">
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
          <div className="mb-4 flex items-center justify-between text-sm text-asphalt-400">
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
    <section className="pt-16">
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

function SeasonStrip({ season }: { season: Season }) {
  const rec = season.model_record;
  const sectionRef = useRef<HTMLElement>(null);
  const railRef = useRef<HTMLOListElement>(null);

  // wide screens: the section holds still and the season slides past sideways as you scroll down
  useGSAP(
    () => {
      const mm = gsap.matchMedia();
      mm.add("(min-width: 1024px) and (prefers-reduced-motion: no-preference)", () => {
        const rail = railRef.current;
        const section = sectionRef.current;
        if (!rail || !section) return;
        const distance = () => Math.max(0, rail.scrollWidth - (rail.parentElement?.clientWidth ?? 0));
        if (distance() < 40) return;
        gsap.to(rail, {
          x: () => -distance(),
          ease: "none",
          scrollTrigger: { trigger: section, start: "center center", end: () => `+=${distance()}`, scrub: 0.8, pin: true, invalidateOnRefresh: true },
        });
      });
      return () => mm.revert();
    },
    { scope: sectionRef, dependencies: [season.races.length] },
  );

  return (
    <section ref={sectionRef}>
      <SectionTitle
        note={
          rec
            ? `The model's pre-race favourite won ${rec.called} of ${rec.races} races, predicted with a model that hadn't seen a single ${season.season} result in training.`
            : undefined
        }
      >
        {season.season}, race by race
      </SectionTitle>
      <div className="-mx-5 overflow-x-auto px-5 pb-2 lg:overflow-hidden">
        <ol ref={railRef} className="flex min-w-max gap-2">
          {season.races.map((r) => (
            <li key={r.round}>
              <Link
                to={r.status === "completed" ? `/race/${season.season}/${r.round}` : "/race"}
                className={`flex h-[104px] w-[112px] flex-col justify-between rounded-md border p-2.5 text-sm transition-colors ${
                  r.status === "next" ? "border-paint" : "border-asphalt-750 hover:border-asphalt-500"
                } bg-asphalt-850`}
              >
                <span className="flex items-baseline justify-between text-asphalt-400">
                  <span className="tnum">R{r.round}</span>
                  {r.has_sprint && <span className="text-[0.7rem]">Sprint</span>}
                </span>
                <span className="truncate font-medium">{shortRaceName(r.race_name)}</span>
                {r.winner ? (
                  <span className="flex items-center gap-1.5">
                    <TeamStripe colour={r.winner.team.colour} className="h-4" />
                    <span className="font-bold">{r.winner.code}</span>
                    {r.model_pick?.correct && (
                      <span className="ml-auto h-2 w-2 rounded-full bg-purple" title="The model's favourite won" />
                    )}
                  </span>
                ) : (
                  <span className="text-asphalt-400">{r.status === "next" ? "Next" : "Upcoming"}</span>
                )}
              </Link>
            </li>
          ))}
        </ol>
      </div>
      <p className="mt-3 flex items-center gap-2 text-sm text-asphalt-400">
        <span className="h-2 w-2 rounded-full bg-purple" aria-hidden="true" /> The model's favourite won
      </p>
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
