import { Fragment, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { Headline } from "../components/Headline";
import { Factors } from "../components/Factors";
import { Heatmap } from "../components/Heatmap";
import { NightTrack } from "../components/NightTrack";
import { RacePicker } from "../components/RacePicker";
import { ShareButton, usePageTitle } from "../components/ShareButton";
import { SimField } from "../components/SimField";
import { SpeedMap } from "../components/SpeedMap";
import { Chevron, DriverTag, ErrorState, Headshot, Loading, Page, ProbBar, RowStats, SectionTitle } from "../components/ui";
import type { RaceDriver, RacePrediction } from "../lib/api";
import { argmax, longDate, num, pct } from "../lib/format";
import { NARROW, useMedia } from "../lib/media";
import { useTowerIn } from "../lib/motion";
import { useOverview, useRace } from "../lib/queries";
import { raceStory } from "../lib/story";

export function RacePage() {
  const params = useParams();
  const navigate = useNavigate();
  const overview = useOverview();
  const fallback = overview.data?.next ?? overview.data?.last;
  const season = params.season ? Number(params.season) : fallback?.season;
  const round = params.round ? Number(params.round) : fallback?.round;
  const race = useRace(season, round);
  const told = race.data ? raceStory(race.data) : null;
  const shareTitle = race.data && told ? `${race.data.race_name}: ${told.headline}` : null;
  usePageTitle(shareTitle ?? "Race prediction");

  if (!season || !round) {
    return <Page>{overview.error ? <ErrorState error={overview.error} /> : <Loading />}</Page>;
  }
  const r = race.data;
  const story = r ? raceStory(r) : null;
  const winner = r?.mode === "completed" ? r.drivers.find((d) => d.actual_pos === 1)?.driver_id : undefined;
  return (
    <Page>
      {/* the answer first, then the 20,000 races it comes from, then the whole field */}
      <header className="relative isolate flex flex-col gap-8 lg:min-h-[52vh] lg:flex-row lg:items-start lg:justify-between">
        {/* this race's circuit at night behind the answer, fading out at its edges */}
        {r && (
          <NightTrack
            circuitId={r.circuit_id}
            drivers={r.drivers}
            className="absolute -top-24 right-[-12%] -z-10 hidden h-[150%] w-[80%] [mask-image:radial-gradient(ellipse_at_58%_50%,black_30%,transparent_70%)] md:block"
          />
        )}
        <div className="max-w-4xl">
          <p className="text-lg text-asphalt-300">
            {r ? <>{r.race_name}, {r.circuit_name}. {longDate(r.sessions?.race_start ?? r.date)}.</> : "Race prediction"}
          </p>
          <Headline className="display mt-4 text-4xl sm:text-6xl xl:text-7xl">{story?.headline ?? " "}</Headline>
          {story?.sub && <p className="mt-6 max-w-3xl text-xl leading-snug text-asphalt-300 md:text-2xl">{story.sub}</p>}
          {r && (
            <p className="mt-4 max-w-3xl text-asphalt-400">
              {r.mode === "completed" && r.model.note ? `${r.model.note}.` : (MODE_LINE[r.mode] ?? "")}
            </p>
          )}
          {shareTitle && <ShareButton className="mt-6" title={shareTitle} text={story?.sub} />}
        </div>
        {/* phones: the picker sits above the story, so the story runs straight into the dots */}
        <div className="order-first shrink-0 lg:order-last">
          <RacePicker season={season} round={round} onChange={(s, rd) => navigate(`/race/${s}/${rd}`)} />
        </div>
      </header>
      {race.error && <ErrorState error={race.error} onRetry={() => race.refetch()} />}
      {!r && !race.error && <Loading label="Simulating the race 20,000 times" />}
      {r && (
        <div className={race.isFetching && race.isPlaceholderData ? "opacity-60 transition-opacity" : "transition-opacity"}>
          <SimField key={`${r.season}-${r.round}`} entries={r.drivers} winner={winner} className="mt-14" />
          <section className="mt-20">
            <SectionTitle note={r.mode === "completed" ? "The odds before the race, next to what happened." : undefined}>
              The whole field
            </SectionTitle>
            <RaceTable r={r} />
          </section>
          <Why r={r} />
          {/* finished races keep the headline odds only, not every finishing position */}
          {r.drivers.some((d) => d.dist?.length) && (
            <section className="mt-20">
              <SectionTitle note="Each row adds up to 100%: every place the driver could finish, plus not finishing at all.">
                Where everyone could finish
              </SectionTitle>
              <Heatmap
                caption={`Chance of each finishing position, ${r.race_name}`}
                rows={r.drivers
                  .filter((d) => d.dist)
                  .map((d) => ({ driver: d, dist: d.dist!.map((p) => p), dnf: d.p_dnf, actual: d.actual_pos }))}
              />
            </section>
          )}
          <div className="mt-20">
            <SpeedMap circuitId={r.circuit_id} circuitName={r.circuit_name} />
          </div>
          {r.mode === "completed" && (
            <p className="mt-12 text-asphalt-400">
              <Link className="underline underline-offset-4 hover:text-paint" to="/how-it-works">See how often the model gets it right</Link>
            </p>
          )}
        </div>
      )}
    </Page>
  );
}

const MODE_LINE: Record<string, string> = {
  pre_quali: "Qualifying hasn't happened yet, so the model uses everything known so far: form, how fast each car has been over a lap and over a race, and any practice. The grid is the one it expects.",
  post_quali: "Qualifying is done, so the model starts every race from the real grid. Penalties announced later count once the result is in.",
  completed: "These are the odds the model published before the race.",
};

function RaceTable({ r }: { r: RacePrediction }) {
  const [open, setOpen] = useState<string | null>(null);
  // a phone shows the numbers that matter most, and a tap on a driver opens the rest
  const compact = useMedia(NARROW);
  const tower = useRef<HTMLDivElement>(null);
  useTowerIn(tower, "tbody > tr", [r.season, r.round]);
  const d = r.drivers;
  const best = {
    win: argmax(d.map((x) => x.p_win)),
    podium: argmax(d.map((x) => x.p_podium)),
    points: argmax(d.map((x) => x.p_points)),
    dnf: argmax(d.map((x) => x.p_dnf)),
  };
  const done = r.mode === "completed";
  const hasFactors = d.some((x) => x.factors?.length);
  const gridLabel = r.mode === "pre_quali" ? "Likely grid" : "Grid";
  const cols = done ? 9 : 8;

  return (
    <div ref={tower} className="overflow-x-auto">
      <table className="w-full border-separate border-spacing-0 text-left sm:min-w-[640px]">
        <caption className="sr-only">Predicted result for the {r.race_name}, sorted by chance to win</caption>
        <thead>
          <tr className="text-sm text-asphalt-400">
            <th scope="col" className="w-9 pb-3 font-medium sm:w-10">#</th>
            <th scope="col" className="pb-3 font-medium">Driver</th>
            <th scope="col" className="pb-3 text-right font-medium">{gridLabel}</th>
            <th scope="col" className="w-[22%] pb-3 pl-4 font-medium sm:w-[13%]">Win</th>
            <th scope="col" className="hidden w-[13%] pb-3 pl-4 font-medium sm:table-cell">Podium</th>
            <th scope="col" className="hidden w-[13%] pb-3 pl-4 font-medium md:table-cell">Points</th>
            <th scope="col" className="hidden pb-3 pl-4 text-right font-medium sm:table-cell">Retires</th>
            <th scope="col" className="hidden pb-3 pl-4 text-right font-medium sm:table-cell">Avg. finish</th>
            {done && <th scope="col" className="pb-3 pl-3 text-right font-medium sm:pl-4">Result</th>}
          </tr>
        </thead>
        <tbody>
          {d.map((x, i) => {
            const expandable = compact || !!x.factors?.length;
            const isOpen = open === x.driver_id;
            const toggle = () => expandable && setOpen(isOpen ? null : x.driver_id);
            return (
              <Fragment key={x.driver_id}>
                <tr className={`group ${expandable ? "cursor-pointer" : ""}`} onClick={toggle}>
                  <td className="tnum border-t border-asphalt-800 py-3 text-lg font-bold text-asphalt-300">{i + 1}</td>
                  <td className="border-t border-asphalt-800 py-3 pr-2 sm:pr-3">
                    <span className="flex items-center gap-1 sm:gap-2">
                      <DriverTag driver={x} short={compact} />
                      {expandable && (
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          aria-label={`${isOpen ? "Hide" : "Show"} ${compact ? "the rest of the numbers for" : "why the model rates"} ${x.name}`}
                          className="ml-0.5 rounded px-1.5 py-1 text-asphalt-400 hover:text-paint"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggle();
                          }}
                        >
                          <Chevron open={isOpen} />
                        </button>
                      )}
                    </span>
                  </td>
                  <td className="tnum border-t border-asphalt-800 py-3 text-right">{gridCell(x, r)}</td>
                  <ProbCell v={x.p_win} best={i === best.win} bar />
                  <ProbCell v={x.p_podium} best={i === best.podium} className="hidden sm:table-cell" />
                  <ProbCell v={x.p_points} best={i === best.points} className="hidden md:table-cell" />
                  <td className={`tnum hidden border-t border-asphalt-800 py-3 pl-4 text-right sm:table-cell ${i === best.dnf ? "text-kerb" : "text-asphalt-300"}`}>
                    {pct(x.p_dnf)}
                  </td>
                  <td className="tnum hidden border-t border-asphalt-800 py-3 pl-4 text-right sm:table-cell">{num(x.exp_pos)}</td>
                  {done && <td className="border-t border-asphalt-800 py-3 pl-3 text-right sm:pl-4"><ResultCell d={x} /></td>}
                </tr>
                {isOpen && (
                  <tr>
                    <td colSpan={cols} className="pb-5 pt-1 sm:pl-10">
                      <div className="panel max-w-2xl p-4">
                        {compact && (
                          <RowStats
                            items={[
                              { label: "Podium", value: pct(x.p_podium), best: i === best.podium },
                              { label: "Points", value: pct(x.p_points), best: i === best.points },
                              { label: "Retires", value: pct(x.p_dnf) },
                              { label: "Avg. finish", value: num(x.exp_pos) },
                            ]}
                          />
                        )}
                        {!!x.factors?.length && (
                          <>
                            <p className={`mb-3 text-sm text-asphalt-300 ${compact ? "mt-5 border-t border-asphalt-750 pt-4" : ""}`}>
                              Why the model rates {x.family_name} where it does, compared with an average car in this race:
                            </p>
                            <Factors factors={x.factors} who={x.family_name} />
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      {(compact || hasFactors) && (
        <p className="mt-3 text-sm text-asphalt-400">
          {compact
            ? `Tap a driver for the rest of their numbers${hasFactors ? " and what drives their prediction" : ""}.`
            : "Open a row to see what drives that driver's prediction."}
        </p>
      )}
    </div>
  );
}

/**
 * Before a race: the model's reasons for its top three, side by side. What lifts each of them, and
 * what holds them back, compared with an average car in this race. (Finished races keep the odds,
 * not the reasons.)
 */
function Why({ r }: { r: RacePrediction }) {
  const top = r.drivers.slice(0, 3);
  if (r.mode === "completed" || !top.length || !top.every((x) => x.factors?.length)) return null;
  return (
    <section className="mt-20">
      <SectionTitle note="What lifts each of the top three, and what holds them back, compared with an average car in this race.">
        Why the model rates them
      </SectionTitle>
      <div className="grid gap-5 md:grid-cols-3">
        {top.map((x) => (
          <div key={x.driver_id} className="panel p-5">
            <div className="flex items-center gap-3">
              <Headshot driver={x} size={44} />
              <div className="min-w-0">
                <p className="truncate font-semibold">{x.name}</p>
                <p className="tnum text-sm text-asphalt-400">{pct(x.p_win)} to win</p>
              </div>
            </div>
            <div className="mt-5">
              <Factors factors={x.factors!} who={x.family_name} compact />
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function gridCell(x: RaceDriver, r: RacePrediction) {
  if (r.mode === "pre_quali") return x.exp_grid ? num(x.exp_grid) : "–";
  if (x.grid === 0) return <span title="Starts from the pit lane">PL</span>;
  return x.grid ?? "–";
}

/** A chance, in purple when it's the best in its column (a "purple sector"); only the win column gets a bar. */
function ProbCell({ v, best, bar = false, className = "" }: { v: number; best: boolean; bar?: boolean; className?: string }) {
  return (
    <td className={`border-t border-asphalt-800 py-3 pl-4 ${className}`}>
      <span className={`tnum block text-[0.9375rem] font-semibold ${best ? "text-purple" : ""}`}>{pct(v)}</span>
      {bar && <ProbBar value={v} best={best} className="mt-1.5 max-w-[7rem]" />}
    </td>
  );
}

function ResultCell({ d }: { d: RaceDriver }) {
  if (d.actual_pos == null) return <span className="text-kerb" title={d.actual_status ?? undefined}>DNF</span>;
  const delta = d.exp_pos - d.actual_pos;
  const tone = delta >= 2 ? "text-green" : delta <= -2 ? "text-kerb" : "";
  // a phone has room for a timing-screen arrow, not the word
  return (
    <span className="tnum whitespace-nowrap font-semibold">
      P{d.actual_pos}
      {tone && (
        <span className={`ml-1 text-xs sm:ml-1.5 ${tone}`}>
          <span aria-hidden="true" className="sm:hidden">{delta > 0 ? "▲" : "▼"}</span>
          <span className="sr-only sm:not-sr-only">{delta > 0 ? "better" : "worse"}</span>
        </span>
      )}
    </span>
  );
}
