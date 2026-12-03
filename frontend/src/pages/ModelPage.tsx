import { scaleLinear } from "d3-scale";
import { useState } from "react";
import { Link } from "react-router";

import { LineChart, SERIES } from "../components/LineChart";
import { ErrorState, Loading, Page, PageHeader, ProbBar, Segmented, SectionTitle } from "../components/ui";
import type { ModelReport, TaskReport } from "../lib/api";
import { pct } from "../lib/format";
import { useModelReport } from "../lib/queries";

type Task = "race" | "quali" | "race_pre";
const TASKS: Array<{ value: Task; label: string }> = [
  { value: "race", label: "Race, from the grid" },
  { value: "quali", label: "Qualifying" },
  { value: "race_pre", label: "Race, before qualifying" },
];
const BASELINE_NAMES: Record<string, string> = {
  grid: "Grid order (pole sitter wins)",
  logreg: "Win-or-not classifier (how version 1 worked)",
  linear: "Same ranking model, linear only",
};

export function ModelPage() {
  const report = useModelReport();
  const [task, setTask] = useState<Task>("race");
  const r = report.data;

  return (
    <Page>
      <PageHeader
        title="How it works"
        intro="Gridcast is a neural network that ranks a whole field of drivers at once. Here's what it looks at, how it turns that into odds, and how well that has worked on races it had never seen."
      />

      <div className="grid gap-16">
        <section className="grid gap-10 xl:grid-cols-[1fr_1.2fr]">
          <div className="space-y-4 text-[1.0625rem] leading-relaxed text-asphalt-300">
            <SectionTitle>The short version</SectionTitle>
            <p>
              Before each session, every driver is described by about 45 numbers: recent results and qualifying form, how their
              car has been going, how they compare with their teammate, their record at this circuit, practice pace when there is
              any, and for races, the starting grid.
            </p>
            <p>
              A shared network reads each driver's numbers, then an attention layer lets every driver's prediction depend on who
              else is in the field. A quick car stuck in traffic is a different story from a quick car with clear air.
            </p>
            <p>
              Three outputs come out the other end: how likely each driver is to win, an order for everyone else, and how likely
              each car is to retire. Then the race is run 20,000 times to turn that into the odds you see: win, podium, points and
              every finishing position.
            </p>
          </div>
          <Diagram />
        </section>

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

            <section className="grid gap-12 lg:grid-cols-2">
              <div>
                <SectionTitle note="Lower is better. It's the penalty for the probability given to whoever actually won: 0.69 means the winner was a coin flip, 2.3 means a 1-in-10 shot.">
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

            <section className="grid gap-12 lg:grid-cols-[1fr_1fr]">
              <div>
                <SectionTitle note="How much worse the predictions get when one group of inputs is scrambled between drivers.">
                  What matters most
                </SectionTitle>
                <Importance t={r.tasks[task]} />
              </div>
              <Limits />
            </section>

            <section className="text-asphalt-300">
              <SectionTitle>Under the bonnet</SectionTitle>
              <dl className="grid gap-x-10 gap-y-5 text-[0.9375rem] sm:grid-cols-2 lg:grid-cols-3">
                <Fact k="Training data">
                  {r.data.events.race} race weekends, {r.data.first_season} to {r.data.latest.season} round {r.data.latest.round}
                </Fact>
                <Fact k="Network">
                  Wide-and-deep set transformer in PyTorch, about {(r.tasks.race.live_model.params / 1000).toFixed(0)}k parameters, an
                  ensemble of {r.tasks.race.live_model.seeds}
                </Fact>
                <Fact k="Loss">Per-driver win log-loss + Plackett-Luce likelihood of the order + retirement log-loss</Fact>
                <Fact k="No peeking">
                  Every feature is computed only from sessions that had finished before the one being predicted
                </Fact>
                <Fact k="Data">
                  Jolpica F1 API (results since 1950) and OpenF1 (practice laps since 2023), refreshed after every session
                </Fact>
                <Fact k="Last trained">{new Date(r.generated_at).toLocaleDateString(undefined, { dateStyle: "long" })}</Fact>
              </dl>
              <p className="mt-8">
                The code is open: the features live in <code className="text-paint">backend/app/features.py</code> and the network in{" "}
                <code className="text-paint">backend/app/ml/model.py</code>. Try it yourself in the{" "}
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
  const rows = [
    { name: "Gridcast", m: t.overall, ours: true },
    ...Object.entries(t.baselines).map(([k, v]) => ({ name: BASELINE_NAMES[k] ?? k, m: v.overall, ours: false })),
  ];
  const what = task === "quali" ? "pole" : "the winner";
  const cols: Array<{ key: "winner_hit" | "winner_logloss" | "podium_overlap" | "brier"; label: string; fmt: (v: number) => string; lower: boolean }> = [
    { key: "winner_hit", label: `Favourite takes ${what}`, fmt: (v) => pct(v), lower: false },
    { key: "podium_overlap", label: task === "quali" ? "Top three called" : "Podium places called", fmt: (v) => pct(v), lower: false },
    { key: "winner_logloss", label: "Log-loss on " + what, fmt: (v) => v.toFixed(3), lower: true },
    { key: "brier", label: "Brier score", fmt: (v) => v.toFixed(3), lower: true },
  ];
  const best = Object.fromEntries(
    cols.map((c) => {
      const vals = rows.map((r) => r.m[c.key]);
      return [c.key, c.lower ? Math.min(...vals) : Math.max(...vals)];
    }),
  );
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-left">
        <thead>
          <tr className="text-sm text-asphalt-400">
            <th scope="col" className="pb-3 font-medium">Method</th>
            {cols.map((c) => (
              <th key={c.key} scope="col" className="pb-3 pl-4 text-right font-medium">
                {c.label}
                <span className="block text-xs font-normal text-asphalt-500">{c.lower ? "lower is better" : "higher is better"}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name} className="border-t border-asphalt-750">
              <th scope="row" className={`py-3 pr-4 font-medium ${r.ours ? "text-paint" : "text-asphalt-300"}`}>{r.name}</th>
              {cols.map((c) => (
                <td key={c.key} className={`tnum py-3 pl-4 text-right ${r.m[c.key] === best[c.key] ? "font-semibold text-purple" : ""}`}>
                  {c.fmt(r.m[c.key])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 text-sm text-asphalt-400">Purple marks the best method in each column.</p>
    </div>
  );
}

function SeasonChart({ t }: { t: TaskReport }) {
  const seasons = Object.keys(t.seasons).map(Number);
  const series = [
    { id: "gridcast", label: "Gridcast", data: t.seasons },
    ...Object.entries(t.baselines).filter(([k]) => k !== "linear").map(([k, v]) => ({ id: k, label: k === "grid" ? "Grid order" : "Win-or-not classifier", data: v.seasons })),
  ].map((s, i) => ({
    id: s.id,
    label: s.label,
    colour: SERIES[i],
    points: seasons.filter((y) => s.data[y]).map((y) => ({ x: y, y: s.data[y].winner_logloss })),
  }));
  return (
    <LineChart
      series={series}
      height={300}
      endLabels={false}
      title="Log-loss on the winner by season, lower is better"
      yLabel="Log-loss"
      formatY={(v) => v.toFixed(1)}
      xTick={(y) => `'${String(y).slice(2)}`}
      xLabel={(y) => `${y} season`}
    />
  );
}

function Calibration({ t }: { t: TaskReport }) {
  const [hover, setHover] = useState<number | null>(null);
  const size = 300;
  const m = 36;
  const s = scaleLinear().domain([0, 1]).range([0, size - m - 22]);
  const bins = t.calibration;
  return (
    <figure>
      <svg viewBox={`0 0 ${size} ${size}`} className="w-full max-w-[420px] rounded-lg" style={{ background: "#26292e" }} role="img"
        aria-label="Calibration: predicted win probability against how often it happened">
        <g transform={`translate(${m},8)`}>
          {[0, 0.25, 0.5, 0.75, 1].map((v) => (
            <g key={v}>
              <line x1={s(v)} x2={s(v)} y1={0} y2={s(1)} stroke="#3a3e45" />
              <line x1={0} x2={s(1)} y1={s(1) - s(v)} y2={s(1) - s(v)} stroke="#3a3e45" />
              <text x={s(v)} y={s(1) + 16} textAnchor="middle" className="fill-asphalt-400 text-[10px]">{Math.round(v * 100)}%</text>
              <text x={-6} y={s(1) - s(v)} dy="0.32em" textAnchor="end" className="fill-asphalt-400 text-[10px]">{Math.round(v * 100)}%</text>
            </g>
          ))}
          <line x1={0} y1={s(1)} x2={s(1)} y2={0} stroke="#8d939d" strokeWidth={1} />
          <polyline fill="none" stroke="#b36bff" strokeWidth={2}
            points={bins.map((b) => `${s(b.predicted)},${s(1) - s(b.observed)}`).join(" ")} />
          {bins.map((b, i) => (
            <g key={i} onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)} tabIndex={0}
              onFocus={() => setHover(i)} onBlur={() => setHover(null)}>
              <circle cx={s(b.predicted)} cy={s(1) - s(b.observed)} r={12} fill="transparent" />
              <circle cx={s(b.predicted)} cy={s(1) - s(b.observed)} r={4.5} fill="#b36bff" stroke="#26292e" strokeWidth={2} />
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
          "Horizontal: the model's win probability, grouped. Vertical: how often those drivers won. Hover a dot for the numbers."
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
        <li key={k} className="grid grid-cols-[minmax(0,11rem)_1fr_3.5rem] items-center gap-4 text-[0.9375rem]">
          <span className="truncate">{k}</span>
          <ProbBar value={v} max={max} best={i === 0} className="h-2" />
          <span className="tnum text-right text-sm text-asphalt-400">{v.toFixed(2)}</span>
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
        <li><span className="font-semibold text-paint">Upgrades, strategy and team orders.</span> It sees their effect only once they show up in results.</li>
        <li><span className="font-semibold text-paint">Rule resets.</span> At the start of 2014, 2017, 2022 and 2026 last year's form counts for much less, and early-season odds are wider.</li>
        <li><span className="font-semibold text-paint">Freak races.</span> A driver given 1% still wins 1 race in 100, and some days it's that one.</li>
      </ul>
    </div>
  );
}

/** Inputs, the shared encoder + attention, three heads, then 20,000 simulated races. */
function Diagram() {
  const box = "fill-asphalt-800 stroke-asphalt-600";
  return (
    <figure className="panel p-4 md:p-6">
      <svg viewBox="0 0 560 330" className="w-full" role="img"
        aria-label="Each driver's 45 inputs go through a shared encoder and an attention layer across the field, into three heads: win chance, finishing order and retirement risk. 20,000 simulated races turn those into probabilities.">
        <defs>
          <marker id="arr" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
            <path d="M0 0 8 4 0 8z" fill="#8d939d" />
          </marker>
        </defs>
        {[0, 1, 2, 3].map((i) => (
          <g key={i} transform={`translate(10,${20 + i * 46})`}>
            <rect width="118" height="36" rx="5" className={box} />
            <text x="12" y="23" className="fill-paint text-[12px]">{["Driver 1", "Driver 2", "Driver 3", "... 22 cars"][i]}</text>
          </g>
        ))}
        <text x="10" y="222" className="fill-asphalt-400 text-[11px]">45 numbers each: form, car,</text>
        <text x="10" y="236" className="fill-asphalt-400 text-[11px]">teammate, track, practice, grid</text>
        {[0, 1, 2, 3].map((i) => (
          <path key={i} d={`M130,${38 + i * 46} L168,${110}`} stroke="#6b717c" fill="none" markerEnd="url(#arr)" />
        ))}
        <rect x="170" y="70" width="128" height="80" rx="6" className={box} />
        <text x="234" y="100" textAnchor="middle" className="fill-paint text-[12px] font-semibold">Shared encoder</text>
        <text x="234" y="118" textAnchor="middle" className="fill-asphalt-300 text-[11px]">+ attention across</text>
        <text x="234" y="133" textAnchor="middle" className="fill-asphalt-300 text-[11px]">the whole field</text>
        {[
          { y: 30, t: "Win chance", s: "logistic, capped" },
          { y: 92, t: "Finishing order", s: "Plackett-Luce" },
          { y: 154, t: "Retirement risk", s: "per car" },
        ].map((h) => (
          <g key={h.t}>
            <path d={`M300,110 L344,${h.y + 22}`} stroke="#6b717c" fill="none" markerEnd="url(#arr)" />
            <rect x="346" y={h.y} width="130" height="44" rx="5" className={box} />
            <text x="358" y={h.y + 19} className="fill-paint text-[12px] font-semibold">{h.t}</text>
            <text x="358" y={h.y + 34} className="fill-asphalt-400 text-[11px]">{h.s}</text>
          </g>
        ))}
        <path d="M411,200 L411,236" stroke="#6b717c" fill="none" markerEnd="url(#arr)" />
        <rect x="300" y="240" width="250" height="70" rx="6" fill="#2a2d32" stroke="#b36bff" />
        <text x="425" y="268" textAnchor="middle" className="fill-paint text-[13px] font-semibold">20,000 simulated races</text>
        <text x="425" y="288" textAnchor="middle" className="fill-asphalt-300 text-[11px]">win, podium, points, every position</text>
      </svg>
    </figure>
  );
}
