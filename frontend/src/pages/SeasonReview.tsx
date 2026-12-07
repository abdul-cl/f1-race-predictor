import { useRef } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { Headline } from "../components/Headline";
import { LineChart } from "../components/LineChart";
import { ShareButton, usePageTitle } from "../components/ShareButton";
import { ErrorState, Loading, Page, SectionTitle, Select } from "../components/ui";
import type { SeasonStory } from "../lib/api";
import { shortRaceName } from "../lib/format";
import { useTowerIn } from "../lib/motion";
import { useSeasons, useSeasonStory } from "../lib/queries";
import { lineStyle, SLOTS } from "../lib/slots";

const in100 = (p: number) => {
  const n = Math.round(p * 100);
  return p > 0 && n === 0 ? "less than 1" : String(n);
};

/** Keeps "37 in 100" on one line. */
const NBSP = String.fromCharCode(0xa0);
const together = (t: string) => t.replaceAll(" in 100", `${NBSP}in${NBSP}100`);

/** The season review's headline and the line under it, from the replay. */
function tell(s: SeasonStory) {
  const champ = s.contenders.find((c) => c.driver_id === s.champion);
  const who = champ?.name ?? s.champion;
  const first = s.steps[0]?.odds[s.champion] ?? 0;
  const settled = s.beats.find((b) => b.kind === "settled");
  const now = s.beats.find((b) => b.kind === "now");
  const sub = `${who} was ${in100(first)} in 100 before the first race.${settled ? ` ${settled.text}` : now ? ` ${now.text}` : ""}`;
  return { headline: `${s.season}: how sure was the model?`, sub };
}

/**
 * The season replayed. Before the first race and after every one, the model played out the rest of
 * the year thousands of times from the real standings at that point, with a version that never saw
 * that season's results; lined up, its answers show the title fight the way it lived it. The replays
 * are saved ahead of time (backend: app/story.py).
 */
export function SeasonReview() {
  const params = useParams();
  const navigate = useNavigate();
  const seasons = useSeasons();
  const season = params.season ? Number(params.season) : seasons.data?.current;
  const q = useSeasonStory(season);
  const s = q.data;
  const told = s ? tell(s) : null;
  usePageTitle(told ? told.headline : season ? `The ${season} season, replayed` : "Season review");

  if (!season) return <Page>{seasons.error ? <ErrorState error={seasons.error} /> : <Loading />}</Page>;
  return (
    <Page>
      <header className="flex flex-col gap-8 lg:flex-row lg:items-start lg:justify-between">
        <div className="max-w-4xl">
          <p className="text-lg text-asphalt-300">The {season} season, replayed.</p>
          <Headline className="display mt-4 text-4xl sm:text-6xl xl:text-7xl">{told?.headline ?? `${season}: how sure was the model?`}</Headline>
          {told && <p className="mt-6 max-w-3xl text-xl leading-snug text-asphalt-300 md:text-2xl">{together(told.sub)}</p>}
          {told && <ShareButton className="mt-6" title={told.headline} text={told.sub} />}
        </div>
        <div className="order-first shrink-0 lg:order-last">
          <Select label="Season" value={season} onChange={(v) => navigate(`/season/${v}`)}>
            {(seasons.data?.simulator_seasons ?? [season]).slice().reverse().map((y) => (
              <option key={y} value={y}>{y}</option>
            ))}
          </Select>
        </div>
      </header>
      {q.error && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {!s && !q.error && <Loading label="Replaying the season" />}
      {s && (
        <div className="mt-16 space-y-20">
          <Odds s={s} />
          <Turns s={s} />
          {s.upsets.length > 0 && <Upsets s={s} />}
          <section className="flex flex-wrap gap-3 border-t border-asphalt-750 pt-10">
            <Link to={`/simulator?season=${s.season}`} className="btn btn-primary">Replay it yourself from any round</Link>
            <Link to={`/championship/${s.season}`} className="btn btn-ghost">The final standings</Link>
          </section>
        </div>
      )}
    </Page>
  );
}

function Odds({ s }: { s: SeasonStory }) {
  const names = Object.fromEntries(s.steps.filter((x) => x.after).map((x) => [x.after, x.race_name ?? `Round ${x.after}`]));
  // the three biggest contenders solid, the rest dashed
  const series = s.contenders.slice(0, SLOTS).map((c, i) => ({
    id: c.driver_id,
    label: c.code,
    ...lineStyle(i),
    points: s.steps.map((x) => ({ x: x.after, y: x.odds[c.driver_id] ?? 0 })),
  }));
  return (
    <section>
      <SectionTitle
        note={`How often each driver won the title when the model played out the rest of the year ${s.n_sims.toLocaleString()} times, before the first race and after every one, with a version that never saw ${s.season}'s results.`}
      >
        The title, race by race
      </SectionTitle>
      <LineChart
        series={series}
        height={360}
        title={`Title chances after every round of ${s.season}`}
        yLabel="Chance of the title"
        formatY={(v) => `${Math.round(v * 100)}%`}
        xTick={(x) => (x === 0 ? "Start" : `R${x}`)}
        xLabel={(x) => (x === 0 ? "Before the first race" : `After round ${x}, the ${names[x] ?? ""}`)}
      />
    </section>
  );
}

/** The turning points, in order, each pinned to the round it came after. */
function Turns({ s }: { s: SeasonStory }) {
  const names = Object.fromEntries(s.steps.map((x) => [x.after, x.race_name]));
  const tower = useRef<HTMLElement>(null);
  useTowerIn(tower, "ol > li", [s.season]);
  const tone: Record<string, string> = {
    start: "bg-paint text-asphalt-900",
    lead: "bg-purple text-white",
    swing: "bg-green text-asphalt-900",
    wobble: "bg-kerb text-white",
    settled: "chequer-mark text-asphalt-900",
    now: "bg-pit text-asphalt-900",
  };
  return (
    <section ref={tower}>
      <SectionTitle>Turning points</SectionTitle>
      {/* the badges sit centred on the line (32px padding + 1px border + half a badge), inside the column */}
      <ol className="relative ml-6 space-y-8 border-l border-asphalt-700 pl-8">
        {s.beats.map((b) => (
          <li key={`${b.kind}-${b.after}`} className="relative">
            <span
              aria-hidden="true"
              className={`tnum absolute -left-[50.5px] top-0 grid h-9 w-9 place-items-center rounded-full text-xs font-bold ring-4 ring-asphalt-900 ${tone[b.kind]}`}
            >
              {b.after === 0 ? "0" : `R${b.after}`}
            </span>
            <p className="text-sm text-asphalt-400">{b.after === 0 ? "Before the first race" : `After round ${b.after}, the ${shortRaceName(names[b.after] ?? "")}`}</p>
            <p className="mt-1 max-w-2xl text-xl leading-snug">{together(b.text)}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** The three races the model saw least coming. */
function Upsets({ s }: { s: SeasonStory }) {
  return (
    <section>
      <SectionTitle note="The races where the model gave the eventual winner the smallest chance beforehand.">The upsets</SectionTitle>
      <ul className="grid gap-5 md:grid-cols-3">
        {s.upsets.map((u) => (
          <li key={u.round} className="panel p-5">
            <p className="text-sm text-asphalt-400">Round {u.round}, {shortRaceName(u.race_name ?? "")}</p>
            <p className="display mt-3 text-3xl leading-none">{in100(u.p_win)} in 100</p>
            <p className="mt-3 text-asphalt-300">
              {u.winner_name} won it from there. {together(`${u.favourite_name} was the favourite at ${in100(u.favourite_p_win)} in 100.`)}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
