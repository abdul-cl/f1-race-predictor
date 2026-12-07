import { scaleLinear } from "d3-scale";
import { useState } from "react";
import { Link } from "react-router";

import { Headline } from "../components/Headline";
import { usePageTitle } from "../components/ShareButton";
import { LapStory } from "../components/LapStory";
import { LineChart } from "../components/LineChart";
import { ErrorState, Loading, Page, ProbBar, Segmented, SectionTitle } from "../components/ui";
import type { ModelReport, TaskReport } from "../lib/api";
import { pct } from "../lib/format";
import { NARROW, TOUCH, useMedia } from "../lib/media";
import { useModelReport } from "../lib/queries";
import { lineStyle } from "../lib/slots";

type Task = "race" | "quali" | "race_pre";
const TASKS: Array<{ value: Task; label: string }> = [
  { value: "race", label: "Race, from the grid" },
  { value: "quali", label: "Qualifying" },
  { value: "race_pre", label: "Race, before qualifying" },
];
const BASELINE_NAMES: Record<string, string> = {
  grid: "Grid order (pole sitter wins)",
  logreg: "Simple win-or-lose model",
  linear: "Simpler version of Gridcast",
};

/** The chance a forecast typically gave to whoever actually won (higher is better). */
const typicalChance = (logloss: number) => Math.exp(-logloss);

export function ModelPage() {
  usePageTitle("How it works");
  const report = useModelReport();
  const [task, setTask] = useState<Task>("race");
  const r = report.data;
  const race = r?.tasks.race.overall;
  const grid = r?.tasks.race.baselines.grid?.overall;

  return (
    <Page>
      {/* the answer first: how often it's right, against the obvious guess */}
      <header className="max-w-4xl">
        <p className="text-lg text-asphalt-300">
          How it works. Gridcast is a neural network that ranks the whole field at once, then runs every race 20,000 times.
        </p>
        <Headline className="display mt-4 text-4xl sm:text-6xl xl:text-7xl">
          {race ? `Its favourite wins ${Math.round(race.winner_hit * 100)} races in 100` : "How it works"}
        </Headline>
        {race && r && (
          <p className="mt-6 max-w-3xl text-xl leading-snug text-asphalt-300 md:text-2xl">
            {grid ? `Whoever starts on pole wins ${Math.round(grid.winner_hit * 100)} in 100. ` : ""}
            That's across {race.events} races since {firstEval(r)}, each predicted by a model that had never seen it.
          </p>
        )}
      </header>

      <div className="mt-16 grid grid-cols-1 gap-20">
        <LapStory />

        {report.error && <ErrorState error={report.error} onRetry={() => report.refetch()} />}
        {!r && !report.error && <Loading />}
        {r && (
          <>
            <section>
              <SectionTitle note={`Every season since ${firstEval(r)} predicted by a model trained only on the seasons before it: ${r.tasks.race.overall.events} races and ${r.tasks.quali.overall.events} qualifying sessions it had never seen.`}>
                How well it has done
              </SectionTitle>
              <div className="mb-6">
                <Segmented label="Prediction" value={task} options={TASKS} onChange={setTask} />
              </div>
              <Scoreboard t={r.tasks[task]} task={task} />
            </section>

            <section className="grid grid-cols-1 gap-12 lg:grid-cols-2">
              <div>
                <SectionTitle note="The chance each method typically gave the driver who actually won. Higher is better.">
                  Season by season
                </SectionTitle>
                <SeasonChart t={r.tasks[task]} />
              </div>
              <div>
                <SectionTitle note="When the model says 30%, does it happen about 30% of the time? Dots on the diagonal mean yes.">
                  Are the odds honest?
                </SectionTitle>
                <Calibration t={r.tasks[task]} />
              </div>
            </section>

            <section className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <div>
                <SectionTitle note="How much worse the predictions get when one group of inputs is scrambled between drivers.">
                  What matters most
                </SectionTitle>
                <Importance t={r.tasks[task]} />
              </div>
              <Limits />
            </section>

            <section className="text-asphalt-300">
              <SectionTitle>About the model</SectionTitle>
              <dl className="grid gap-x-10 gap-y-5 text-[0.9375rem] sm:grid-cols-2 lg:grid-cols-3">
                <Fact k="What it learned from">
                  {r.data.events.race} race weekends, from {r.data.first_season} to round {r.data.latest.round} of {r.data.latest.season}
                </Fact>
                <Fact k="How it learns">
                  From the full finishing order of every race, plus who won and which cars retired
                </Fact>
                <Fact k="No hindsight">Every prediction uses only results from before that session</Fact>
                <Fact k="Data">
                  Results and qualifying from the Jolpica F1 API, practice laps from OpenF1, updated after every session
                </Fact>
                <Fact k="Last trained">{new Date(r.generated_at).toLocaleDateString(undefined, { dateStyle: "long" })}</Fact>
              </dl>
              <p className="mt-8">
                Want to see it react? Line the cars up yourself in the{" "}
                <Link to="/grid-lab" className="underline underline-offset-2 hover:text-paint">Grid Lab</Link>.
              </p>
            </section>
          </>
        )}
      </div>
    </Page>
  );
}

function firstEval(r: ModelReport) {
  return Object.keys(r.tasks.race.seasons)[0];
}

function Fact({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="font-semibold text-paint">{k}</dt>
      <dd className="mt-1">{children}</dd>
    </div>
  );
}

function Scoreboard({ t, task }: { t: TaskReport; task: Task }) {
  const compact = useMedia(NARROW);
  const rows = [
    { name: "Gridcast", m: t.overall, ours: true },
    ...Object.entries(t.baselines).map(([k, v]) => ({ name: BASELINE_NAMES[k] ?? k, m: v.overall, ours: false })),
  ];
  const what = task === "quali" ? "pole" : "the winner";
  const cols: Array<{ key: string; label: string; get: (m: TaskReport["overall"]) => number }> = [
    { key: "hit", label: what === "pole" ? "Favourite takes pole" : "Favourite wins", get: (m) => m.winner_hit },
    { key: "podium", label: task === "quali" ? "Top three called" : "Podium places called", get: (m) => m.podium_overlap },
    { key: "chance", label: `Typical chance given to ${what === "pole" ? "the pole sitter" : "the winner"}`, get: (m) => typicalChance(m.winner_logloss) },
  ];
  const best = Object.fromEntries(cols.map((c) => [c.key, Math.max(...rows.map((r) => c.get(r.m)))]));
  if (compact) {
    // a phone: each measure on its own, every method a bar against it, so nothing runs off the screen
    return (
      <div>
        <div className="space-y-7">
          {cols.map((c) => (
            <div key={c.key}>
              <p className="font-semibold">{c.label}</p>
              <ul className="mt-3 space-y-2.5">
                {rows.map((r) => {
                  const v = c.get(r.m);
                  const top = v === best[c.key];
                  return (
                    <li key={r.name} className="grid grid-cols-[minmax(0,1fr)_5.5rem_3rem] items-center gap-3 text-sm">
                      <span className={`truncate ${r.ours ? "font-medium text-paint" : "text-asphalt-300"}`}>{r.name}</span>
                      <ProbBar value={v} best={top} />
                      <span className={`tnum text-right ${top ? "font-semibold text-purple" : ""}`}>{pct(v)}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
        <p className="mt-5 text-sm text-asphalt-400">Higher is better in every measure. Purple marks the best method in each.</p>
      </div>
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-left">
        <thead>
          <tr className="text-sm text-asphalt-400">
            <th scope="col" className="pb-3 font-medium">Method</th>
            {cols.map((c) => (
              <th key={c.key} scope="col" className="pb-3 pl-4 text-right font-medium">
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name} className="border-t border-asphalt-800">
              <th scope="row" className={`py-3 pr-4 font-medium ${r.ours ? "text-paint" : "text-asphalt-300"}`}>{r.name}</th>
              {cols.map((c) => (
                <td key={c.key} className={`tnum py-3 pl-4 text-right ${c.get(r.m) === best[c.key] ? "font-semibold text-purple" : ""}`}>
                  {pct(c.get(r.m))}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 text-sm text-asphalt-400">Higher is better in every column. Purple marks the best method in each.</p>
    </div>
  );
}

function SeasonChart({ t }: { t: TaskReport }) {
  const seasons = Object.keys(t.seasons).map(Number);
  const series = [
    { id: "gridcast", label: "Gridcast", data: t.seasons },
    ...Object.entries(t.baselines).filter(([k]) => k !== "linear").map(([k, v]) => ({ id: k, label: k === "grid" ? "Grid order" : "Simple win-or-lose model", data: v.seasons })),
  ].map((s, i) => ({
    id: s.id,
    label: s.label,
    ...lineStyle(i),
    points: seasons.filter((y) => s.data[y]).map((y) => ({ x: y, y: typicalChance(s.data[y].winner_logloss) })),
  }));
  return (
    <LineChart
      series={series}
      height={300}
      endLabels={false}
      title="Chance typically given to the eventual winner, by season"
      yLabel="Chance given to the winner"
      formatY={(v) => `${Math.round(v * 100)}%`}
      xTick={(y) => `'${String(y).slice(2)}`}
      xLabel={(y) => `${y} season`}
    />
  );
}

function Calibration({ t }: { t: TaskReport }) {
  const [hover, setHover] = useState<number | null>(null);
  const touch = useMedia(TOUCH);
  const size = 300;
  const m = 36;
  const s = scaleLinear().domain([0, 1]).range([0, size - m - 22]);
  const bins = t.calibration;
  return (
    <figure>
      <svg viewBox={`0 0 ${size} ${size}`} className="w-full max-w-[28rem] rounded-lg bg-chart" role="img"
        aria-label="Calibration: predicted win probability against how often it happened">
        <g transform={`translate(${m},8)`}>
          {[0, 0.25, 0.5, 0.75, 1].map((v) => (
            <g key={v}>
              <line x1={s(v)} x2={s(v)} y1={0} y2={s(1)} className="stroke-chart-grid" />
              <line x1={0} x2={s(1)} y1={s(1) - s(v)} y2={s(1) - s(v)} className="stroke-chart-grid" />
              <text x={s(v)} y={s(1) + 16} textAnchor="middle" className="fill-asphalt-400 text-[10px]">{Math.round(v * 100)}%</text>
              <text x={-6} y={s(1) - s(v)} dy="0.32em" textAnchor="end" className="fill-asphalt-400 text-[10px]">{Math.round(v * 100)}%</text>
            </g>
          ))}
          <line x1={0} y1={s(1)} x2={s(1)} y2={0} className="stroke-asphalt-400" strokeWidth={1} />
          <polyline fill="none" className="stroke-purple" strokeWidth={2}
            points={bins.map((b) => `${s(b.predicted)},${s(1) - s(b.observed)}`).join(" ")} />
          {bins.map((b, i) => (
            <g key={i} tabIndex={0} className="cursor-pointer outline-none"
              onPointerEnter={(e) => e.pointerType === "mouse" && setHover(i)}
              onPointerLeave={(e) => e.pointerType === "mouse" && setHover(null)}
              onClick={() => setHover((h) => (h === i ? null : i))}
              onFocus={() => setHover(i)} onBlur={() => setHover(null)}>
              <circle cx={s(b.predicted)} cy={s(1) - s(b.observed)} r={12} fill="transparent" />
              <circle cx={s(b.predicted)} cy={s(1) - s(b.observed)} r={4.5} className="fill-purple stroke-chart" strokeWidth={2} />
            </g>
          ))}
        </g>
      </svg>
      <figcaption className="mt-3 min-h-[3rem] text-sm text-asphalt-400">
        {hover != null ? (
          <>
            <span className="tnum font-semibold text-paint">{pct(bins[hover].observed)}</span> of the {bins[hover].count.toLocaleString()} drivers given
            {" "}{pct(bins[hover].lo)} to {pct(bins[hover].hi)} actually won (average prediction {pct(bins[hover].predicted)}).
          </>
        ) : (
          `Horizontal: the model's win probability, grouped. Vertical: how often those drivers won. ${touch ? "Tap" : "Hover over"} a dot for the numbers.`
        )}
      </figcaption>
    </figure>
  );
}

function Importance({ t }: { t: TaskReport }) {
  const rows = Object.entries(t.importance).filter(([, v]) => v > 0.001).sort((a, b) => b[1] - a[1]);
  const max = Math.max(...rows.map(([, v]) => v), 0.01);
  return (
    <ul className="space-y-3">
      {rows.map(([k, v], i) => (
        <li key={k} className="grid grid-cols-[minmax(0,11rem)_1fr] items-center gap-4 text-[0.9375rem]">
          <span className="truncate">{k}</span>
          <ProbBar value={v} max={max} best={i === 0} className="h-2" />
        </li>
      ))}
    </ul>
  );
}

function Limits() {
  return (
    <div>
      <SectionTitle>What it can't know</SectionTitle>
      <ul className="space-y-3 text-[0.9375rem] text-asphalt-300">
        <li><span className="font-semibold text-paint">Weather.</span> Rain reshuffles races, and the model has no forecast. The Grid Lab's conditions dial is a what-if, not a weather model.</li>
        <li><span className="font-semibold text-paint">Grid penalties before they're official.</span> Until the race result is in, the qualifying order stands in for the grid.</li>
        <li><span className="font-semibold text-paint">Upgrades, strategy and team orders.</span> It sees an upgrade only once it shows up in lap times, in practice or qualifying, and strategy and team orders only once they show up in results.</li>
        <li><span className="font-semibold text-paint">Rule resets.</span> At the start of 2014, 2017, 2022 and 2026 last year's form counts for much less, and early-season odds are wider.</li>
        <li><span className="font-semibold text-paint">Freak races.</span> A driver given 1% still wins 1 race in 100, and some days it's that one.</li>
      </ul>
    </div>
  );
}
