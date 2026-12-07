import { Fragment, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { Headline } from "../components/Headline";
import { Factors } from "../components/Factors";
import { Heatmap } from "../components/Heatmap";
import { NightTrack } from "../components/NightTrack";
import { RacePicker } from "../components/RacePicker";
import { SimField } from "../components/SimField";
import { DriverTag, ErrorState, Loading, Page, ProbBar, SectionTitle } from "../components/ui";
import type { RaceDriver, RacePrediction } from "../lib/api";
import { argmax, longDate, num, pct } from "../lib/format";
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

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] border-separate border-spacing-0 text-left">
        <caption className="sr-only">Predicted result for the {r.race_name}, sorted by chance to win</caption>
        <thead>
          <tr className="text-sm text-asphalt-400">
            <th scope="col" className="w-10 pb-3 font-medium">#</th>
            <th scope="col" className="pb-3 font-medium">Driver</th>
            <th scope="col" className="pb-3 text-right font-medium">{gridLabel}</th>
            <th scope="col" className="w-[13%] pb-3 pl-4 font-medium">Win</th>
            <th scope="col" className="w-[13%] pb-3 pl-4 font-medium">Podium</th>
            <th scope="col" className="hidden w-[13%] pb-3 pl-4 font-medium md:table-cell">Points</th>
            <th scope="col" className="hidden pb-3 pl-4 text-right font-medium sm:table-cell">Retires</th>
            <th scope="col" className="pb-3 pl-4 text-right font-medium">Avg. finish</th>
            {done && <th scope="col" className="pb-3 pl-4 text-right font-medium">Result</th>}
          </tr>
        </thead>
        <tbody>
          {d.map((x, i) => {
            const expandable = hasFactors && !!x.factors?.length;
            const isOpen = open === x.driver_id;
            return (
              <Fragment key={x.driver_id}>
                <tr
                  className={`group ${expandable ? "cursor-pointer" : ""}`}
                  onClick={() => expandable && setOpen(isOpen ? null : x.driver_id)}
                >
                  <td className="tnum border-t border-asphalt-800 py-3 text-lg font-bold text-asphalt-300">{i + 1}</td>
                  <td className="border-t border-asphalt-800 py-3 pr-3">
                    <span className="flex items-center gap-2">
                      <DriverTag driver={x} />
                      {expandable && (
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          aria-label={`${isOpen ? "Hide" : "Show"} why the model rates ${x.name} this way`}
                          className="ml-1 rounded px-1.5 text-asphalt-400 hover:text-paint"
                          onClick={(e) => {
                            e.stopPropagation();
                            setOpen(isOpen ? null : x.driver_id);
                          }}
                        >
                          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" className={`transition-transform ${isOpen ? "rotate-180" : ""}`}>
                            <path d="M2 4l4 4 4-4" stroke="currentColor" strokeWidth="1.8" fill="none" />
                          </svg>
                        </button>
                      )}
                    </span>
                  </td>
                  <td className="tnum border-t border-asphalt-800 py-3 text-right">{gridCell(x, r)}</td>
                  <ProbCell v={x.p_win} best={i === best.win} bar />
                  <ProbCell v={x.p_podium} best={i === best.podium} />
                  <ProbCell v={x.p_points} best={i === best.points} className="hidden md:table-cell" />
                  <td className={`tnum hidden border-t border-asphalt-800 py-3 pl-4 text-right sm:table-cell ${i === best.dnf ? "text-kerb" : "text-asphalt-300"}`}>
                    {pct(x.p_dnf)}
                  </td>
                  <td className="tnum border-t border-asphalt-800 py-3 pl-4 text-right">{num(x.exp_pos)}</td>
                  {done && <td className="border-t border-asphalt-800 py-3 pl-4 text-right"><ResultCell d={x} /></td>}
                </tr>
                {isOpen && x.factors && (
                  <tr>
                    <td />
                    <td colSpan={done ? 8 : 7} className="pb-5 pt-1">
                      <div className="panel max-w-2xl p-4">
                        <p className="mb-3 text-sm text-asphalt-300">
                          Why the model rates {x.family_name} where it does, compared with an average car in this race:
                        </p>
                        <Factors factors={x.factors} />
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      {hasFactors && <p className="mt-3 text-sm text-asphalt-400">Open a row to see what drives that driver's prediction.</p>}
    </div>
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
  return (
    <span className="tnum font-semibold">
      P{d.actual_pos}
      {tone && <span className={`ml-1.5 text-xs ${tone}`}>{delta > 0 ? "better" : "worse"}</span>}
    </span>
  );
}
