import { useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { Headline } from "../components/Headline";
import { ShareButton, usePageTitle } from "../components/ShareButton";
import { ErrorState, Headshot, Loading, Page, SectionTitle, Select, TeamStripe } from "../components/ui";
import type { CircuitForm, DriverDetail } from "../lib/api";
import { num, ordinal, points } from "../lib/format";
import { useTowerIn } from "../lib/motion";
import { useDriver, useSeasons } from "../lib/queries";
import { useWidth } from "../lib/useWidth";

/**
 * One driver's season: where they finished against what the model expected of them before every
 * race, how they did against their teammate, and the circuits they've been best and worst at.
 */
export function DriverPage() {
  const params = useParams();
  const navigate = useNavigate();
  const seasons = useSeasons();
  const season = params.season ? Number(params.season) : seasons.data?.current;
  const q = useDriver(season, params.driverId);
  const d = q.data;
  usePageTitle(d ? `${d.driver.name}, ${d.season}` : "Driver");

  if (!season) return <Page>{seasons.error ? <ErrorState error={seasons.error} /> : <Loading />}</Page>;
  if (q.error) return <Page><ErrorState error={q.error} onRetry={() => q.refetch()} /></Page>;
  if (!d) return <Page><Loading label="Adding up the season" /></Page>;
  const x = d.driver;
  const line = `${ordinal(d.position)} in the ${d.season} championship with ${points(x.points)} points: ${x.wins} ${x.wins === 1 ? "win" : "wins"}, ${x.podiums} ${x.podiums === 1 ? "podium" : "podiums"} and ${x.poles} ${x.poles === 1 ? "pole" : "poles"}.`;
  return (
    <Page>
      <header className="flex flex-col gap-8 lg:flex-row lg:items-start lg:justify-between">
        <div className="max-w-4xl">
          <p className="flex items-center gap-2.5 text-lg text-asphalt-300">
            <TeamStripe colour={x.team.colour} className="h-5" />
            {x.team.name}
            {x.number ? `, car ${x.number}` : ""}. The {d.season} season.
          </p>
          <div className="mt-5 flex items-center gap-5">
            <span className="rounded-full p-[3px]" style={{ background: x.team.colour, boxShadow: `0 0 28px ${x.team.colour}66` }}>
              <Headshot driver={x} size={84} />
            </span>
          </div>
          <Headline className="display mt-6 text-4xl sm:text-6xl xl:text-7xl">{x.name}</Headline>
          <p className="mt-6 max-w-3xl text-xl leading-snug text-asphalt-300 md:text-2xl">{line}</p>
          <ShareButton className="mt-6" title={`${x.name}: the ${d.season} season`} text={line} />
        </div>
        <div className="order-first shrink-0 lg:order-last">
          <Select label="Season" value={season} onChange={(v) => navigate(`/driver/${x.driver_id}/${v}`)}>
            {d.seasons.slice().reverse().map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </Select>
        </div>
      </header>

      <div className="mt-16 space-y-20">
        <Expectations d={d} />
        {d.teammate && <Teammate d={d} />}
        {(d.circuits.best.length > 0 || d.circuits.worst.length > 0) && <Circuits d={d} />}
        <p className="text-asphalt-400">
          <Link className="underline underline-offset-4 hover:text-paint" to={`/drivers/${d.season}`}>Every driver in {d.season}</Link>
        </p>
      </div>
    </Page>
  );
}

/**
 * Every race of the season: where the model expected them to finish before it started (the ring) and
 * where they did (the dot), joined in green when they beat it and red when they fell short. Point at
 * it, or tap or slide a finger along it, to read a race.
 */
function Expectations({ d }: { d: DriverDetail }) {
  const colour = d.driver.team.colour;
  const rounds = d.rounds;
  const [at, setAt] = useState<number | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  // drawn at the size it's shown, so the labels and marks stay readable on a phone
  const [box, width] = useWidth<HTMLElement>(920);
  const narrow = width < 560;
  const field = Math.max(20, ...rounds.map((r) => Math.max(r.pos ?? 0, Math.ceil(r.model?.exp_pos ?? 0))));
  const W = Math.max(300, Math.round(width));
  const H = narrow ? 280 : 320;
  const dot = narrow ? 4.5 : 6.5;
  const cross = narrow ? 4.5 : 6;
  const L = 40;
  const R = 12;
  const T = 14;
  const dnfY = H - 22;
  const B = dnfY - 30;
  const x = (i: number) => L + ((i + 0.5) / rounds.length) * (W - L - R);
  const y = (pos: number) => T + ((pos - 1) / (field - 1)) * (B - T);
  const judged = rounds.filter((r) => r.model && r.pos != null);
  const beat = judged.filter((r) => r.pos! < r.model!.exp_pos - 0.5).length;
  const read = (e: React.PointerEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const fx = ((e.clientX - box.left) / box.width) * W;
    setAt(Math.max(0, Math.min(rounds.length - 1, Math.floor(((fx - L) / (W - L - R)) * rounds.length))));
  };
  const r = at != null ? rounds[at] : null;
  return (
    <section>
      <SectionTitle
        note={
          judged.length
            ? `Finished ahead of what the model expected in ${beat} of ${judged.length} races. The ring is where it expected ${d.driver.family_name} to finish before each race, the dot is where they did.`
            : "Where they finished in every race."
        }
      >
        Race by race, against the model
      </SectionTitle>
      <figure ref={box}>
        <svg
          ref={svg}
          viewBox={`0 0 ${W} ${H}`}
          className="block h-auto w-full rounded-lg bg-chart"
          role="img"
          aria-label={`${d.driver.name}'s finishing positions in ${d.season}, next to what the model expected before each race`}
          style={{ touchAction: "pan-y" }}
          onPointerDown={read}
          onPointerMove={read}
          onPointerLeave={(e) => e.pointerType === "mouse" && setAt(null)}
        >
          {[1, 5, 10, 15, 20].filter((p) => p <= field).map((p) => (
            <g key={p}>
              <line x1={L} x2={W - R} y1={y(p)} y2={y(p)} className="stroke-chart-grid" />
              <text x={L - 8} y={y(p)} dy="0.32em" textAnchor="end" className="fill-asphalt-400 text-[11px]">P{p}</text>
            </g>
          ))}
          <text x={L - 8} y={dnfY} dy="0.32em" textAnchor="end" className="fill-asphalt-400 text-[11px]">Out</text>
          {at != null && <rect x={x(at) - (W - L - R) / rounds.length / 2} y={T - 8} width={(W - L - R) / rounds.length} height={H - T} className="fill-asphalt-800" opacity={0.6} />}
          {rounds.map((rd, i) => {
            const exp = rd.model?.exp_pos;
            const tone = exp == null || rd.pos == null ? "var(--color-asphalt-600)" : rd.pos < exp - 0.5 ? "var(--color-green)" : rd.pos > exp + 0.5 ? "var(--color-kerb)" : "var(--color-asphalt-500)";
            return (
              <g key={rd.round}>
                {exp != null && rd.pos != null && <line x1={x(i)} x2={x(i)} y1={y(exp)} y2={y(rd.pos)} stroke={tone} strokeWidth={narrow ? 2 : 2.5} />}
                {exp != null && <circle cx={x(i)} cy={y(exp)} r={dot - 0.5} fill="none" stroke="var(--color-paint)" strokeOpacity={0.6} strokeWidth={narrow ? 1.5 : 2} />}
                {rd.pos != null ? (
                  <circle cx={x(i)} cy={y(rd.pos)} r={dot} fill={colour} stroke="var(--color-chart)" strokeWidth={narrow ? 1.5 : 2} />
                ) : (
                  <path d={`M${x(i) - cross} ${dnfY - cross}l${2 * cross} ${2 * cross}M${x(i) + cross} ${dnfY - cross}l${-2 * cross} ${2 * cross}`} stroke="var(--color-kerb)" strokeWidth={narrow ? 2 : 2.5} />
                )}
                {(i % 2 === 0 || rounds.length <= 12) && (
                  <text x={x(i)} y={H - 4} textAnchor="middle" className="fill-asphalt-500 text-[10px]">{rd.round}</text>
                )}
              </g>
            );
          })}
        </svg>
        <figcaption className="mt-3 flex min-h-[3rem] flex-wrap items-start justify-between gap-x-8 gap-y-2 text-sm text-asphalt-400">
          {r ? (
            <span className="text-paint">
              Round {r.round}, {r.race_name}: {r.model ? `expected about ${ordinal(Math.round(r.model.exp_pos))}` : "no prediction"},{" "}
              {r.pos != null ? `finished ${ordinal(r.pos)}` : `didn't finish (${r.status.toLowerCase()})`}
              {r.model ? <span className="text-asphalt-400">. Gave them {Math.round(r.model.p_win * 100)}% to win.</span> : "."}
            </span>
          ) : (
            <span>Point at a race, or tap it, for the details.</span>
          )}
          <span className="flex flex-wrap items-center gap-x-5 gap-y-1">
            <span className="flex items-center gap-2"><span className="h-3 w-3 rounded-full" style={{ background: colour }} /> Finished</span>
            <span className="flex items-center gap-2"><span className="h-3 w-3 rounded-full border-2 border-paint/60" /> The model expected</span>
            <span className="flex items-center gap-2"><span className="text-kerb">×</span> Retired</span>
          </span>
        </figcaption>
      </figure>
    </section>
  );
}

/** The teammate battle: same car, so this is the one fair fight in Formula 1. */
function Teammate({ d }: { d: DriverDetail }) {
  const m = d.teammate!;
  const tower = useRef<HTMLElement>(null);
  useTowerIn(tower, "[data-row]", [d.season, m.driver_id]);
  const rows: Array<{ label: string; note: string; a: number; b: number; fmt?: (v: number) => string }> = [
    { label: "Qualifying", note: "ahead on the grid", a: m.quali[0], b: m.quali[1] },
    { label: "Races", note: "ahead at the flag, when both finished", a: m.races[0], b: m.races[1] },
    { label: "Points", note: "over the season", a: m.points[0], b: m.points[1], fmt: points },
  ];
  return (
    <section ref={tower}>
      <SectionTitle note={`Same car, so this is the fairest fight there is. ${m.rounds} races as teammates in ${d.season}.`}>
        Against {m.name}
      </SectionTitle>
      <div className="mb-3 flex justify-between text-sm font-semibold">
        <span>{d.driver.family_name}</span>
        <span className="text-asphalt-300">{m.family_name}</span>
      </div>
      <ul className="space-y-5">
        {rows.map((row) => {
          const total = row.a + row.b || 1;
          const share = (row.a / total) * 100;
          const f = row.fmt ?? ((v: number) => String(v));
          return (
            <li key={row.label} data-row>
              <div className="flex items-baseline justify-between gap-4">
                <span className="tnum display text-3xl">{f(row.a)}</span>
                <span className="text-center text-sm text-asphalt-400">
                  <span className="block font-semibold text-paint">{row.label}</span>
                  {row.note}
                </span>
                <span className="tnum display text-3xl text-asphalt-300">{f(row.b)}</span>
              </div>
              <div className="mt-2 flex h-2.5 overflow-hidden rounded-full bg-asphalt-750">
                <span className="h-full" style={{ width: `${share}%`, background: d.driver.team.colour }} />
                <span className="h-full flex-1 bg-asphalt-500" />
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Circuits({ d }: { d: DriverDetail }) {
  const list = (title: string, items: CircuitForm[]) => (
    <div>
      <h3 className="text-lg font-bold" style={{ fontStretch: "112%" }}>{title}</h3>
      <ol className="mt-3 space-y-3">
        {items.map((c) => (
          <li key={c.circuit_id} className="flex items-baseline justify-between gap-4 border-t border-asphalt-800 pt-3">
            <span className="min-w-0">
              <span className="block truncate">{c.name}</span>
              <span className="text-sm text-asphalt-400">
                {c.finishes} finishes, best {ordinal(c.best)}
              </span>
            </span>
            <span className="tnum shrink-0 text-right">
              <span className="text-sm text-asphalt-400">average </span>
              <span className="font-semibold">{num(c.avg)}</span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
  return (
    <section>
      <SectionTitle note={`Average finishing position wherever ${d.driver.family_name} has finished at least twice, since ${d.circuits.since}.`}>
        Best and worst circuits
      </SectionTitle>
      <div className="grid gap-10 md:grid-cols-2">
        {d.circuits.best.length > 0 && list("Best", d.circuits.best)}
        {d.circuits.worst.length > 0 && list("Worst", d.circuits.worst)}
      </div>
    </section>
  );
}
