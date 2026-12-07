import { Fragment, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";

import { Headline } from "../components/Headline";
import { Heatmap } from "../components/Heatmap";
import { RacePicker } from "../components/RacePicker";
import { ShareButton, usePageTitle } from "../components/ShareButton";
import { SimField } from "../components/SimField";
import { SpeedMap } from "../components/SpeedMap";
import { Chevron, DriverTag, ErrorState, Loading, Page, ProbBar, RowStats, SectionTitle } from "../components/ui";
import type { QualiDriver, QualiPrediction } from "../lib/api";
import { argmax, longDate, num, pct } from "../lib/format";
import { NARROW, useMedia } from "../lib/media";
import { useTowerIn } from "../lib/motion";
import { useOverview, useQuali } from "../lib/queries";
import { qualiStory } from "../lib/story";

export function QualiPage() {
  const params = useParams();
  const navigate = useNavigate();
  const overview = useOverview();
  const fallback = overview.data?.next ?? overview.data?.last;
  const season = params.season ? Number(params.season) : fallback?.season;
  const round = params.round ? Number(params.round) : fallback?.round;
  const q = useQuali(season, round);
  const told = q.data ? qualiStory(q.data) : null;
  const shareTitle = q.data && told ? `${q.data.race_name} qualifying: ${told.headline}` : null;
  usePageTitle(shareTitle ?? "Qualifying prediction");

  if (!season || !round) return <Page>{overview.error ? <ErrorState error={overview.error} /> : <Loading />}</Page>;
  const d = q.data;
  const story = d ? qualiStory(d) : null;
  const pole = d?.mode === "completed" ? d.drivers.find((x) => x.actual_pos === 1)?.driver_id : undefined;
  return (
    <Page>
      {/* the answer first, then the sessions it comes from, then the whole field */}
      <header className="flex flex-col gap-8 lg:flex-row lg:items-start lg:justify-between">
        <div className="max-w-4xl">
          <p className="text-lg text-asphalt-300">
            {d ? <>{d.race_name} qualifying. {longDate(d.sessions?.quali ?? d.date)}.</> : "Qualifying prediction"}
          </p>
          <Headline className="display mt-4 text-4xl sm:text-6xl xl:text-7xl">{story?.headline || " "}</Headline>
          {story?.sub && <p className="mt-6 max-w-3xl text-xl leading-snug text-asphalt-300 md:text-2xl">{story.sub}</p>}
          {d && <p className="mt-4 max-w-3xl text-asphalt-400">{modeText(d)}</p>}
          {shareTitle && <ShareButton className="mt-6" title={shareTitle} text={story?.sub} />}
        </div>
        <div className="order-first shrink-0 lg:order-last">
          <RacePicker season={season} round={round} onChange={(s, r) => navigate(`/qualifying/${s}/${r}`)} />
        </div>
      </header>
      {q.error && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {!d && !q.error && <Loading label="Simulating qualifying" />}
      {d && (
        <div className={q.isFetching && q.isPlaceholderData ? "opacity-60 transition-opacity" : "transition-opacity"}>
          <SimField
            key={`${d.season}-${d.round}`}
            entries={d.drivers.map((x) => ({ ...x, p_win: x.p_pole }))}
            winner={pole}
            what="qualifying sessions"
            won="pole"
            className="mt-14"
          />
          <section className="mt-20">
            <SectionTitle note={d.mode === "completed" ? "The odds before qualifying, next to the real result." : undefined}>
              The whole field
            </SectionTitle>
            <QualiTable q={d} />
          </section>
          {d.drivers[0]?.dist && (
            <section className="mt-20">
              <SectionTitle note="Each row adds up to 100%.">Where everyone could qualify</SectionTitle>
              <Heatmap caption={`Chance of each qualifying position, ${d.race_name}`} rows={d.drivers.map((x) => ({ driver: x, dist: x.dist! }))} />
            </section>
          )}
          <div className="mt-20">
            <SpeedMap circuitId={d.circuit_id} circuitName={d.circuit_name} />
          </div>
        </div>
      )}
    </Page>
  );
}

function modeText(d: QualiPrediction) {
  if (d.mode === "completed") return d.model.note ? `${d.model.note}.` : "These are the model's odds from before the session.";
  if (d.mode === "practice")
    return `Includes this weekend's practice pace (${(d.practice_sessions ?? []).map((s) => s.toUpperCase()).join(", ")}). Practice times are a strong clue, but teams hide their pace, so the model weighs them against recent form.`;
  return "No practice has run yet, so this rests on recent qualifying form, the car's pace, and each driver's record at this circuit. It sharpens after each practice session.";
}

function QualiTable({ q }: { q: QualiPrediction }) {
  const d = q.drivers;
  const done = q.mode === "completed";
  const hasFp = d.some((x) => x.fp_gap_pct != null);
  const best = { pole: argmax(d.map((x) => x.p_pole)), top3: argmax(d.map((x) => x.p_top3)), q3: argmax(d.map((x) => x.p_q3)) };
  const fastestFp = hasFp ? Math.min(...d.map((x) => x.fp_gap_pct ?? 99)) : null;
  // a phone shows pole and the result, and a tap on a driver opens the rest
  const compact = useMedia(NARROW);
  const [open, setOpen] = useState<string | null>(null);
  const tower = useRef<HTMLDivElement>(null);
  useTowerIn(tower, "tbody > tr", [q.season, q.round]);
  const cols = 5 + (hasFp ? 1 : 0) + 1 + (done ? 1 : 0);

  return (
    <div ref={tower} className="overflow-x-auto">
      <table className="w-full border-separate border-spacing-0 text-left sm:min-w-[600px]">
        <caption className="sr-only">Predicted qualifying for the {q.race_name}</caption>
        <thead>
          <tr className="text-sm text-asphalt-400">
            <th scope="col" className="w-9 pb-3 font-medium sm:w-10">#</th>
            <th scope="col" className="pb-3 font-medium">Driver</th>
            <th scope="col" className="w-[24%] pb-3 pl-4 font-medium sm:w-[14%]">Pole</th>
            <th scope="col" className="hidden w-[14%] pb-3 pl-4 font-medium sm:table-cell">Top three</th>
            <th scope="col" className="hidden w-[14%] pb-3 pl-4 font-medium sm:table-cell">Reaches Q3</th>
            {hasFp && <th scope="col" className="hidden pb-3 pl-4 text-right font-medium sm:table-cell">Practice gap</th>}
            <th scope="col" className={`pb-3 pl-4 text-right font-medium ${done ? "hidden sm:table-cell" : ""}`}>Avg. position</th>
            {done && <th scope="col" className="pb-3 pl-3 text-right font-medium sm:pl-4">Result</th>}
          </tr>
        </thead>
        <tbody>
          {d.map((x, i) => {
            const isOpen = compact && open === x.driver_id;
            const toggle = () => compact && setOpen(isOpen ? null : x.driver_id);
            return (
              <Fragment key={x.driver_id}>
                <tr className={compact ? "cursor-pointer" : ""} onClick={toggle}>
                  <td className="tnum border-t border-asphalt-800 py-3 text-lg font-bold text-asphalt-300">{i + 1}</td>
                  <td className="border-t border-asphalt-800 py-3 pr-2 sm:pr-3">
                    <span className="flex items-center gap-1">
                      <DriverTag driver={x} short={compact} />
                      {compact && (
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          aria-label={`${isOpen ? "Hide" : "Show"} the rest of the numbers for ${x.name}`}
                          className="ml-0.5 rounded px-1.5 py-1 text-asphalt-400"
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
                  <Prob v={x.p_pole} best={i === best.pole} bar />
                  <Prob v={x.p_top3} best={i === best.top3} className="hidden sm:table-cell" />
                  <Prob v={x.p_q3} best={i === best.q3} className="hidden sm:table-cell" />
                  {hasFp && (
                    <td className={`tnum hidden border-t border-asphalt-800 py-3 pl-4 text-right sm:table-cell ${x.fp_gap_pct === fastestFp ? "text-purple" : "text-asphalt-300"}`}>
                      {fpCell(x)}
                    </td>
                  )}
                  <td className={`tnum border-t border-asphalt-800 py-3 pl-4 text-right ${done ? "hidden sm:table-cell" : ""}`}>{num(x.exp_pos)}</td>
                  {done && (
                    <td className="tnum border-t border-asphalt-800 py-3 pl-3 text-right font-semibold sm:pl-4">
                      {x.actual_pos ? `P${x.actual_pos}` : "–"}
                    </td>
                  )}
                </tr>
                {isOpen && (
                  <tr>
                    <td colSpan={cols} className="pb-5 pt-1">
                      <div className="panel p-4">
                        <RowStats
                          items={[
                            { label: "Top three", value: pct(x.p_top3), best: i === best.top3 },
                            { label: "Reaches Q3", value: pct(x.p_q3), best: i === best.q3 },
                            ...(hasFp ? [{ label: "Practice gap", value: fpCell(x), best: x.fp_gap_pct === fastestFp }] : []),
                            { label: "Avg. position", value: num(x.exp_pos) },
                          ]}
                        />
                      </div>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      {compact && <p className="mt-3 text-sm text-asphalt-400">Tap a driver for the rest of their numbers.</p>}
      {hasFp && <p className="mt-3 text-sm text-asphalt-400">Practice gap: best lap this weekend compared with the fastest car, in percent.</p>}
    </div>
  );
}

function fpCell(x: QualiDriver) {
  if (x.fp_gap_pct == null) return "–";
  return x.fp_gap_pct === 0 ? "fastest" : `+${x.fp_gap_pct.toFixed(2)}%`;
}

/** A chance, in purple when it's the best in its column; only the pole column gets a bar. */
function Prob({ v, best, bar = false, className = "" }: { v: number; best: boolean; bar?: boolean; className?: string }) {
  return (
    <td className={`border-t border-asphalt-800 py-3 pl-4 ${className}`}>
      <span className={`tnum block text-[0.9375rem] font-semibold ${best ? "text-purple" : ""}`}>{pct(v)}</span>
      {bar && <ProbBar value={v} best={best} className="mt-1.5 max-w-[7rem]" />}
    </td>
  );
}
