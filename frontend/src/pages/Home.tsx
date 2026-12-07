import { lazy, type ReactNode, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";

import { Headline } from "../components/Headline";
import { usePageTitle } from "../components/ShareButton";
import { NightTrack } from "../components/NightTrack";
import { SimField } from "../components/SimField";
import { StartingGrid, type Slot } from "../components/StartingGrid";
import { ErrorState, Headshot, Loading, Page, SectionTitle, TeamStripe } from "../components/ui";
import type { Overview, RaceDriver, RacePrediction, ScheduleRace, Season } from "../lib/api";
import { argmax, dayMonth, longDate, pct, points, sessionTime, shortRaceName } from "../lib/format";
import { tick, TOUCH, useMedia } from "../lib/media";
import { gsap, reducedMotion, useGSAP } from "../lib/motion";
import { useChampionship, useOverview, useRace, useSeason } from "../lib/queries";
import { useTracks } from "../components/race/useTracks";
import { raceStory } from "../lib/story";

// below the fold, so it loads after the rest of the page
const MiniRace = lazy(() => import("../components/race/MiniRace").then((m) => ({ default: m.MiniRace })));

export function Home() {
  usePageTitle(null); // the site's own title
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
      <Countdown o={o} />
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

/** The top of the homepage: the circuit at night on a long exposure, with the headline over it. */
function Opener({ circuitId, drivers, kicker, headline, caption, children }: {
  circuitId?: string | null; drivers?: RaceDriver[]; kicker: ReactNode; headline: string; caption: string; children?: ReactNode;
}) {
  return (
    // data-intro-land: the first-visit intro flies its circuit into this one (see Intro)
    <div data-intro-land className="relative isolate overflow-hidden border-b border-asphalt-750">
      <NightTrack circuitId={circuitId} drivers={drivers} className="absolute inset-y-[-12%] right-[-18%] -z-10 w-[110%] md:right-[-6%] md:w-[78%]" />
      {/* so the words stay readable, the left and the bottom fall away into the night */}
      <div
        aria-hidden="true"
        className="absolute inset-0 -z-10 bg-[linear-gradient(90deg,var(--color-asphalt-900)_15%,transparent_60%),linear-gradient(0deg,var(--color-asphalt-900)_4%,transparent_50%)]"
      />
      <div className="wrap flex min-h-[70vh] flex-col justify-end pb-14 pt-28">
        <p className="text-lg text-asphalt-300">{kicker}</p>
        <Headline className="display mt-4 max-w-6xl text-5xl sm:text-7xl xl:text-8xl">{headline}</Headline>
        {children}
      </div>
      <p className="wrap absolute inset-x-0 bottom-4 hidden text-right text-xs text-asphalt-500 md:block">{caption}</p>
    </div>
  );
}

/** Race week: the answer, the 20,000 races it comes from, and the grid they start from. */
function Hero({ o, race }: { o: Overview; race?: RacePrediction }) {
  const next = o.next!;
  const drivers = race?.drivers ?? [];
  const post = race?.mode === "post_quali";
  const ordered = [...drivers].sort((a, b) =>
    post ? (a.grid ?? 99) - (b.grid ?? 99) : (a.exp_grid ?? a.exp_pos) - (b.exp_grid ?? b.exp_pos),
  );
  const bestWin = argmax(ordered.map((d) => d.p_win));
  const slots: Slot[] = ordered.map((d, i) => ({ driver: d, valueLabel: pct(d.p_win), best: i === bestWin }));
  const isFinale = next.round === next.n_rounds;
  const sessions = next.sessions;
  const story = race ? raceStory(race) : null;

  return (
    <section className="border-b border-asphalt-750">
      <Opener
        circuitId={next.circuit_id}
        drivers={race?.drivers}
        kicker={<>Round {next.round} of {next.n_rounds}{isFinale ? ", the season finale" : ""}: the {next.race_name}, {longDate(sessions.race_start ?? next.date)}.</>}
        headline={story?.headline ?? next.race_name}
        caption={`${next.circuit_name} at night: each light is a car, lapping at the pace the model gives it here.`}
      >
        {story?.sub && <p className="mt-6 max-w-2xl text-xl leading-snug text-asphalt-300 md:text-2xl">{story.sub}</p>}
      </Opener>
      <div className="wrap grid gap-12 pb-16 pt-12 lg:grid-cols-[1.05fr_1fr] lg:gap-16">
        <div className="flex flex-col">
          {race && <SimField key={`${race.season}-${race.round}`} entries={race.drivers} max={4} tight />}
          <p className="mt-6 max-w-xl text-asphalt-400">
            {post
              ? "Qualifying is done, so every race starts from the real grid."
              : "Qualifying hasn't happened yet, so every race starts from the grid the model expects."}{" "}
            The numbers update as each session finishes.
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

        <div>
          <div className="mb-4 flex items-center justify-between text-base text-asphalt-400">
            <span>{post ? "Starting grid" : "Expected grid"}</span>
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

/**
 * How long until the lights go out: in race week the race itself, between seasons the next season's
 * opener (from its calendar, or as announced until that's out). A band of its own under the top of
 * the page, ticking like a timing screen; when the moment's passed, it's gone.
 */
function Countdown({ o }: { o: Overview }) {
  const target = o.next
    ? { when: o.next.sessions?.race_start ?? o.next.date, lead: `Lights out at the ${shortRaceName(o.next.race_name)} in`, race: o.next.race_name, announced: false, year: false }
    : o.opener
      ? { when: o.opener.race_start ?? o.opener.date, lead: `Lights out for ${o.opener.season} in`, race: o.opener.race_name, announced: o.opener.announced, year: true }
      : null;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const at = target?.when ? new Date(target.when.length === 10 ? `${target.when}T12:00:00Z` : target.when).getTime() : NaN;
  if (!target || !(at > now)) return null;
  const s = Math.floor((at - now) / 1000);
  const days = Math.floor(s / 86400);
  const units: Array<[number, string]> = [
    [days, days === 1 ? "day" : "days"],
    [Math.floor(s / 3600) % 24, "hrs"],
    [Math.floor(s / 60) % 60, "min"],
    [s % 60, "sec"],
  ];
  const when = new Date(at).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", ...(target.year ? { year: "numeric" } : {}) });
  return (
    <section aria-label="Countdown to the next race" className="border-b border-asphalt-750 bg-asphalt-950/40">
      <div className="wrap flex flex-col gap-3 py-6 md:flex-row md:items-center md:gap-10 md:py-7">
        <p className="flex items-center gap-2.5 text-asphalt-300 md:w-64 md:shrink-0">
          <span className="relative flex h-2 w-2" aria-hidden="true">
            <span className="absolute inline-flex h-full w-full rounded-full bg-kerb opacity-60 motion-safe:animate-ping" />
            <span className="relative inline-flex h-2 w-2 rounded-full bg-kerb" />
          </span>
          {target.lead}
        </p>
        {/* the clock: each number rolls in as it changes, like a timing screen */}
        <p className="flex items-baseline gap-4 sm:gap-7" aria-hidden="true">
          {units.map(([v, label], i) => (
            <span key={label} className="flex items-baseline gap-1.5">
              <span key={v} className="tick-in tnum display text-3xl sm:text-4xl">{i === 0 ? v : String(v).padStart(2, "0")}</span>
              <span className="text-sm text-asphalt-400">{label}</span>
            </span>
          ))}
        </p>
        <p className="sr-only">
          {days} {days === 1 ? "day" : "days"} to the {target.race}.
        </p>
        <p className="text-asphalt-300 md:ml-auto md:text-right">
          {target.race}, {when}
          {target.announced && <span className="block text-sm text-asphalt-500">Date as announced. Times follow with the calendar.</span>}
        </p>
      </div>
    </section>
  );
}

/** After the last race, until the next calendar is out: the champion, the season in numbers, and
 *  the final standings parked on the grid (the champion on pole). */
function SeasonOver({ o, season }: { o: Overview; season?: Season }) {
  const champ = useChampionship(o.season);
  const lastRace = useRace(o.last?.season, o.last?.round); // its circuit and field light up the top of the page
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
    <section className="border-b border-asphalt-750">
      <Opener
        circuitId={o.last?.circuit_id}
        drivers={lastRace.data?.drivers}
        kicker={rounds ? `All ${rounds} rounds of ${o.season} are done` : `The ${o.season} season is over`}
        headline={champion?.name ?? `The ${o.season} season`}
        caption={o.last ? `${o.last.circuit_name}, the last race, at night: each light is a car, lapping at the pace the model gave it there.` : ""}
      >
        {champion && (
          <p className="mt-5 flex items-center gap-3 text-xl text-asphalt-300">
            <TeamStripe colour={champion.team.colour} className="h-6" />
            {o.season} world champion with {champion.team.name}
          </p>
        )}
      </Opener>
      <div className="wrap grid gap-12 pb-16 pt-12 lg:grid-cols-[1.05fr_1fr] lg:gap-16">
        <div>
          {leader && second ? (
            <p className="max-w-xl text-2xl font-semibold leading-snug md:text-[1.75rem]">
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
            <Link to={`/season/${o.season}`} className="btn btn-primary">How sure was the model?</Link>
            <Link to="/simulator" className="btn btn-ghost">Replay a season</Link>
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

/** The last race told the same way as the next one: what happened, against the 20,000 races the model ran. */
function LastRace({ o }: { o: Overview }) {
  const l = o.last!;
  const race = useRace(l.season, l.round);
  const r = race.data?.mode === "completed" ? race.data : undefined;
  const story = r ? raceStory(r) : null;
  const winner = r?.drivers.find((d) => d.actual_pos === 1)?.driver_id;
  return (
    <section>
      <p className="text-lg text-asphalt-300">
        Last time out: the {l.race_name}, round {l.round}. {longDate(l.date)}.
      </p>
      <h2 className="display mt-4 text-4xl md:text-5xl xl:text-6xl">{story?.headline ?? `${l.podium[0]?.family_name ?? ""} won`}</h2>
      {story?.sub && <p className="mt-5 max-w-3xl text-xl leading-snug text-asphalt-300 md:text-2xl">{story.sub}</p>}
      {r && <SimField key={`${r.season}-${r.round}`} entries={r.drivers} winner={winner} className="mt-10" />}

      <ol className="mt-12 grid gap-x-10 gap-y-4 sm:grid-cols-3" aria-label="Podium">
        {l.podium.map((d, i) => (
          <li key={d.driver_id} className="flex items-center gap-4 border-t border-asphalt-750 pt-4">
            <span className="display w-8 text-4xl text-asphalt-400">{i + 1}</span>
            <Headshot driver={d} size={44} />
            <span className="min-w-0">
              <span className="block font-semibold">{d.name}</span>
              <span className="block text-sm text-asphalt-400">{d.team.name}</span>
            </span>
          </li>
        ))}
      </ol>
      <Link to={`/race/${l.season}/${l.round}`} className="btn btn-ghost mt-10">See the whole race</Link>
    </section>
  );
}

/**
 * The season as one ribbon: a slice per race in the winner's team colour, with a dot under it when the
 * model's favourite won. With a mouse, hover or focus a slice for the details and click it for the race.
 * On a phone a slice is far too thin to tap, so the ribbon becomes a scrubber instead: run a thumb along
 * it and a row of race cards underneath follows, one card per race, big enough to read and to tap. The
 * cards swipe too, and the ribbon follows them.
 */
function SeasonStrip({ season }: { season: Season }) {
  const rec = season.model_record;
  const races = season.races;
  const ref = useRef<HTMLElement>(null);
  const deck = useRef<HTMLOListElement>(null);
  const touch = useMedia(TOUCH);
  const tracks = useTracks();
  const wins = new Map<string, { name: string; colour: string; wins: number }>();
  for (const r of races) {
    if (!r.winner) continue;
    const t = r.winner.team;
    const cur = wins.get(t.id) ?? { name: t.name, colour: t.colour, wins: 0 };
    cur.wins += 1;
    wins.set(t.id, cur);
  }
  const teams = [...wins.values()].sort((a, b) => b.wins - a.wins);
  // each card carries its circuit's outline
  const shapes = useMemo(() => {
    const out: Record<string, Shape> = {};
    for (const r of races) {
      const t = tracks.data?.[r.circuit_id];
      if (t && !out[r.circuit_id]) out[r.circuit_id] = { d: `M${t.points.map(([x, y]) => `${x} ${y}`).join("L")}Z`, w: t.width, h: t.height };
    }
    return out;
  }, [tracks.data, races]);

  // on a phone, the race the cards are on: the next one, or else the last one run
  const [sel, setSel] = useState(() => {
    const next = races.findIndex((r) => r.status === "next");
    return next >= 0 ? next : races.reduce((last, r, i) => (r.status === "completed" ? i : last), 0);
  });
  const selRef = useRef(sel);
  const choose = (i: number) => {
    if (i === selRef.current) return;
    selRef.current = i;
    setSel(i);
    tick();
  };
  // bring a race's card to the middle of the row
  const show = (i: number, smooth: boolean) => {
    const row = deck.current;
    const card = row?.children[i] as HTMLElement | undefined;
    if (!row || !card) return;
    row.scrollTo({ left: card.offsetLeft - (row.clientWidth - card.offsetWidth) / 2, behavior: smooth ? "smooth" : "auto" });
  };
  useLayoutEffect(() => {
    if (touch) show(selRef.current, false);
  }, [touch]);
  // the light laps the middle card's circuit once the cards are on screen, and again for each new card
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const row = deck.current;
    if (!touch || !row || reducedMotion()) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setSeen(true), { threshold: 0.6 });
    io.observe(row);
    return () => io.disconnect();
  }, [touch]);
  // swiping the cards: whichever card is nearest the middle is the race the ribbon marks
  const settle = useRef(0);
  const onSwipe = () => {
    cancelAnimationFrame(settle.current);
    settle.current = requestAnimationFrame(() => {
      const row = deck.current;
      if (!row) return;
      const mid = row.scrollLeft + row.clientWidth / 2;
      let best = 0;
      let gap = Infinity;
      Array.from(row.children).forEach((c, i) => {
        const card = c as HTMLElement;
        const d = Math.abs(card.offsetLeft + card.offsetWidth / 2 - mid);
        if (d < gap) [gap, best] = [d, i];
      });
      choose(best);
    });
  };
  // running a thumb along the ribbon: the race under it comes up in the cards
  const scrubbing = useRef(false);
  const scrub = (e: React.PointerEvent<HTMLElement>, smooth: boolean) => {
    const box = e.currentTarget.getBoundingClientRect();
    const i = Math.max(0, Math.min(races.length - 1, Math.floor(((e.clientX - box.left) / box.width) * races.length)));
    choose(i);
    show(i, smooth);
  };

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

      <ol
        aria-hidden={touch || undefined}
        className="mt-8 grid gap-[3px]"
        style={{ gridTemplateColumns: `repeat(${races.length}, minmax(0, 1fr))`, touchAction: touch ? "pan-y" : undefined }}
        onPointerDown={(e) => {
          if (!touch) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          scrubbing.current = true;
          scrub(e, true);
        }}
        onPointerMove={(e) => touch && scrubbing.current && scrub(e, false)}
        onPointerUp={() => (scrubbing.current = false)}
        onPointerCancel={() => (scrubbing.current = false)}
      >
        {races.map((r, i) => {
          const pick = r.model_pick;
          const slice = (
            <>
              <span
                data-slice
                className={`block h-12 rounded-[3px] transition-[filter,translate,opacity] duration-200 md:h-14 ${
                  r.winner ? "" : r.status === "next" ? "border-2 border-paint" : "border border-asphalt-750 bg-asphalt-850"
                } ${touch ? (i === sel ? "-translate-y-1.5 brightness-110" : "opacity-50") : "group-hover:-translate-y-0.5 group-hover:brightness-110"}`}
                style={r.winner ? { background: r.winner.team.colour } : undefined}
              />
              <span className="mt-2 hidden truncate text-center text-xs font-semibold tracking-wide text-asphalt-300 xl:block">
                {r.winner?.code ?? " "}
              </span>
              <span aria-hidden="true" className="mt-2 flex h-2 justify-center">
                {r.winner && pick && (
                  <span className={`h-2 w-2 rounded-full ${pick.correct ? "bg-purple" : "border border-asphalt-500"}`} />
                )}
              </span>
            </>
          );
          if (touch) {
            return (
              <li key={r.round} className="relative">
                {slice}
                {i === sel && <span aria-hidden="true" className="absolute inset-x-0 -bottom-2 mx-auto h-0.5 w-full rounded-full bg-paint" />}
              </li>
            );
          }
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
                {slice}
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

      {touch && (
        <ol ref={deck} onScroll={onSwipe} aria-label={`The ${season.season} races`} className="deck mt-7 flex snap-x snap-mandatory gap-3 overflow-x-auto py-1">
          {races.map((r, i) => (
            <RaceCard key={r.round} race={r} season={season.season} on={i === sel} lap={seen && i === sel} shape={shapes[r.circuit_id]} />
          ))}
        </ol>
      )}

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

interface Shape {
  d: string;
  w: number;
  h: number;
}

/** One race, on a phone: where and when, who won it in their team's colours, and whether the model saw it coming. */
function RaceCard({ race: r, season, on, lap, shape }: { race: ScheduleRace; season: number; on: boolean; lap: boolean; shape?: Shape }) {
  const pick = r.model_pick;
  const colour = r.winner?.team.colour;
  const later = r.status === "upcoming";
  const body = (
    <>
      <span aria-hidden="true" className="absolute inset-x-0 top-0 h-1" style={{ background: colour ?? "var(--color-asphalt-750)" }} />
      {shape && (
        <svg
          aria-hidden="true"
          viewBox={`0 0 ${shape.w} ${shape.h}`}
          className="absolute right-4 top-6 h-20 w-28"
          style={colour ? { filter: `drop-shadow(0 0 5px ${colour})` } : undefined}
        >
          <path d={shape.d} fill="none" stroke={colour ?? "var(--color-asphalt-500)"} strokeWidth={2.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </svg>
      )}
      {shape && lap && (
        // the card's race, run again: a light does one lap of the circuit as the card comes to the middle
        <svg aria-hidden="true" viewBox={`0 0 ${shape.w} ${shape.h}`} className="pointer-events-none absolute right-4 top-6 h-20 w-28" style={{ filter: "drop-shadow(0 0 4px #ffffff)" }}>
          <circle r={shape.w * 0.024} fill="#ffffff" opacity={0}>
            <animateMotion dur="1.7s" fill="freeze" path={shape.d} calcMode="paced" />
            <animate attributeName="opacity" values="0;1;1;0" keyTimes="0;0.06;0.84;1" dur="1.7s" fill="freeze" />
          </circle>
        </svg>
      )}
      <p className="text-sm text-asphalt-400">Round {r.round}</p>
      <p className="display mt-1 max-w-[58%] text-2xl leading-none">{shortRaceName(r.race_name)}</p>
      <p className="mt-2 text-sm text-asphalt-400">
        {dayMonth(r.date)}
        {r.has_sprint ? ", with a sprint" : ""}
      </p>
      {r.winner ? (
        <>
          <div className="mt-6 flex items-center gap-3">
            <Headshot driver={r.winner} size={48} />
            <div className="min-w-0">
              <p className="truncate text-lg font-semibold leading-tight">{r.winner.name}</p>
              <p className="mt-0.5 flex items-center gap-1.5 text-sm text-asphalt-400">
                <TeamStripe colour={r.winner.team.colour} className="h-3" />
                {r.winner.team.name}
              </p>
            </div>
          </div>
          {pick && (
            <p className="mt-4 flex items-center gap-2 text-sm text-asphalt-300">
              <span aria-hidden="true" className={`h-2 w-2 shrink-0 rounded-full ${pick.correct ? "bg-purple" : "border border-asphalt-500"}`} />
              {pick.correct ? `The favourite won it: ${pick.code} at ${pct(pick.p_win)}` : `The favourite was ${pick.code} at ${pct(pick.p_win)}`}
            </p>
          )}
        </>
      ) : (
        <p className="mt-6 text-lg font-semibold">{r.status === "next" ? "Next race" : "Odds come out in race week"}</p>
      )}
      {!later && (
        <span className="mt-auto pt-5 text-sm font-semibold underline underline-offset-4">
          {r.status === "completed" ? "See the race" : "See the prediction"}
        </span>
      )}
    </>
  );
  const look = `panel relative flex h-full flex-col overflow-hidden p-5 transition-[opacity,scale] duration-300 ease-flag ${on ? "" : "scale-[0.94] opacity-45"}`;
  return (
    <li className="w-[var(--card)] shrink-0 snap-center">
      {later ? (
        <div className={look}>{body}</div>
      ) : (
        <Link to={r.status === "completed" ? `/race/${season}/${r.round}` : "/race"} className={look}>
          {body}
        </Link>
      )}
    </li>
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
