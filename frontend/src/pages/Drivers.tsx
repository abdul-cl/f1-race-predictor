import { useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";

import { Headline } from "../components/Headline";
import { usePageTitle } from "../components/ShareButton";
import { ErrorState, Headshot, Loading, Page, Select, TeamStripe } from "../components/ui";
import type { DriverSeason } from "../lib/api";
import { num, ordinal, points } from "../lib/format";
import { gsap, reducedMotion, useGSAP } from "../lib/motion";
import { useDrivers, useSeasons } from "../lib/queries";

/** Columns of the timing tower: on wide screens every number gets its own column, on phones a line of text. */
const COLS = "lg:grid-cols-[2.75rem_3rem_minmax(0,1.6fr)_5.5rem_repeat(4,3.75rem)_4.5rem_minmax(0,1.6fr)_5.5rem]";

export function Drivers() {
  const params = useParams();
  const navigate = useNavigate();
  const seasons = useSeasons();
  const season = params.season ? Number(params.season) : seasons.data?.current;
  const q = useDrivers(season);
  usePageTitle(season ? `The ${season} drivers` : "Drivers");

  if (!season) return <Page>{seasons.error ? <ErrorState error={seasons.error} /> : <Loading />}</Page>;
  const drivers = q.data?.drivers ?? [];
  const power = q.data?.power_ranking;
  const rank = Object.fromEntries((power ?? []).map((p, i) => [p.driver_id, i + 1]));
  const byId = Object.fromEntries(drivers.map((d) => [d.driver_id, d]));
  // the answer first: the model's pecking order now, or (for past seasons) the final top three
  const top3 = (power ? power.map((p) => byId[p.driver_id]).filter(Boolean) : drivers).slice(0, 3);
  const best = {
    wins: Math.max(0, ...drivers.map((d) => d.wins)),
    podiums: Math.max(0, ...drivers.map((d) => d.podiums)),
    poles: Math.max(0, ...drivers.map((d) => d.poles)),
    finish: Math.min(99, ...drivers.map((d) => d.avg_finish ?? 99)),
  };

  return (
    <Page>
      <header className="flex flex-col gap-8 lg:flex-row lg:items-start lg:justify-between">
        <div className="max-w-4xl">
          <p className="text-lg text-asphalt-300">{power ? "The model's pecking order right now" : `The ${season} championship's top three`}</p>
          <Headline className="display mt-4 text-4xl sm:text-6xl xl:text-7xl">
            {top3.length ? top3.map((d) => d.family_name).join(", then ") : `${season} drivers`}
          </Headline>
          <p className="mt-6 max-w-3xl text-xl leading-snug text-asphalt-300 md:text-2xl">
            {power
              ? "Ranked by the model's prediction for an average circuit. Below, everyone's season in numbers."
              : "Below, everyone's season in numbers."}
          </p>
        </div>
        <div className="order-first shrink-0 lg:order-last">
          <Select label="Season" value={season} onChange={(v) => navigate(`/drivers/${v}`)}>
            {(seasons.data?.seasons ?? [season]).slice().reverse().map((s) => <option key={s} value={s}>{s}</option>)}
          </Select>
        </div>
      </header>
      {q.error && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {!q.data && !q.error && <Loading />}
      {q.data && (
        <div className={`mt-14 ${q.isPlaceholderData ? "opacity-60" : ""}`}>
          <div aria-hidden="true" className={`hidden gap-x-4 pb-3 text-sm text-asphalt-400 lg:grid ${COLS}`}>
            <span>Pos</span>
            <span />
            <span>Driver</span>
            <span className="text-right">Points</span>
            <span className="text-right">Wins</span>
            <span className="text-right">Podiums</span>
            <span className="text-right">Poles</span>
            <span className="text-right">Retired</span>
            <span className="text-right">Avg. finish</span>
            <span>Result at each round</span>
            <span className="text-right">{power ? "Model rank" : ""}</span>
          </div>
          <ol className="border-b border-asphalt-800">
            {drivers.map((d, i) => (
              <Row key={d.driver_id} d={d} pos={i + 1} modelRank={rank[d.driver_id]} n={drivers.length} best={best} season={season} />
            ))}
          </ol>
          <p className="mt-4 text-sm text-asphalt-400">
            Purple marks the best in each column. In the results strip, taller is better and red is a retirement.
          </p>
        </div>
      )}
    </Page>
  );
}

function Row({ d, pos, modelRank, n, best, season }: {
  d: DriverSeason; pos: number; modelRank?: number; n: number; season: number;
  best: { wins: number; podiums: number; poles: number; finish: number };
}) {
  const purple = (on: boolean) => (on ? "text-purple font-semibold" : "");
  return (
    <li className={`grid grid-cols-[2.5rem_2.75rem_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-3 border-t border-asphalt-800 py-4 ${COLS}`}>
      <span className="display text-2xl text-asphalt-400 lg:text-3xl">{pos}</span>
      <Headshot driver={d} size={44} />
      <div className="min-w-0">
        <Link to={`/driver/${d.driver_id}/${season}`} className="block truncate font-bold underline-offset-4 hover:underline">{d.name}</Link>
        <p className="flex items-center gap-2 truncate text-sm text-asphalt-400">
          <TeamStripe colour={d.team.colour} className="h-3.5" />
          {d.team.name}
          {d.number ? `, car ${d.number}` : ""}
        </p>
      </div>
      <p className="tnum text-right text-xl font-bold">{points(d.points)}</p>

      {/* phones: the season in one line */}
      <p className="col-span-full -mt-1 text-sm text-asphalt-300 lg:hidden">
        {d.wins} {d.wins === 1 ? "win" : "wins"}, {d.podiums} {d.podiums === 1 ? "podium" : "podiums"}, {d.poles}{" "}
        {d.poles === 1 ? "pole" : "poles"}, {d.dnfs} retired{modelRank ? `. Model rank ${ordinal(modelRank)}` : ""}.
      </p>
      <span className={`tnum hidden text-right lg:block ${purple(d.wins > 0 && d.wins === best.wins)}`}>{d.wins}</span>
      <span className={`tnum hidden text-right lg:block ${purple(d.podiums > 0 && d.podiums === best.podiums)}`}>{d.podiums}</span>
      <span className={`tnum hidden text-right lg:block ${purple(d.poles > 0 && d.poles === best.poles)}`}>{d.poles}</span>
      <span className="tnum hidden text-right text-asphalt-300 lg:block">{d.dnfs}</span>
      <span className={`tnum hidden text-right lg:block ${purple(d.avg_finish != null && d.avg_finish === best.finish)}`}>
        {num(d.avg_finish)}
      </span>
      <Form form={d.form} n={n} />
      <span className={`tnum hidden text-right lg:block ${purple(modelRank === 1)}`}>{modelRank ? ordinal(modelRank) : ""}</span>
    </li>
  );
}

/**
 * Finishing position at every round: taller bar = better result; retirements in kerb red. Point at it,
 * or tap it or slide a finger along it, to read any round.
 */
function Form({ form, n }: { form: DriverSeason["form"]; n: number }) {
  const [at, setAt] = useState<number | null>(null);
  // the season plays out, race by race, the first time the strip comes on screen
  const strip = useRef<HTMLDivElement>(null);
  useGSAP(
    () => {
      if (!strip.current || reducedMotion()) return;
      gsap.from(strip.current.children, {
        scaleY: 0,
        transformOrigin: "50% 100%",
        duration: 0.35,
        ease: "power2.out",
        stagger: 0.014,
        scrollTrigger: { trigger: strip.current, start: "top 94%", once: true },
      });
    },
    { scope: strip, dependencies: [form.length] },
  );
  if (!form.length) return <span className="hidden lg:block" />;
  const field = Math.max(n, 20);
  const read = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    setAt(Math.max(0, Math.min(form.length - 1, Math.floor(((e.clientX - box.left) / box.width) * form.length))));
  };
  const f = at != null ? form[at] : null;
  return (
    <div className="relative col-span-full lg:col-span-1">
      {f && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -top-7 z-10 -translate-x-1/2 whitespace-nowrap rounded border border-asphalt-600 bg-asphalt-950 px-2 py-0.5 text-xs shadow-lg"
          style={{ left: `clamp(3rem, ${((at! + 0.5) / form.length) * 100}%, calc(100% - 3rem))` }}
        >
          Round {f.round}, <span className="tnum font-semibold">{f.pos ? `P${f.pos}` : "retired"}</span>
        </span>
      )}
      <div
        ref={strip}
        className="flex h-8 items-end gap-[2px]"
        role="img"
        aria-label={`Results: ${form.map((r) => (r.pos ? `P${r.pos}` : "DNF")).join(", ")}`}
        style={{ touchAction: "pan-y" }}
        onPointerDown={read}
        onPointerMove={read}
        onPointerLeave={(e) => e.pointerType === "mouse" && setAt(null)}
      >
        {form.map((r, i) => (
          <span
            key={r.round}
            className={`min-w-[3px] flex-1 rounded-t-[2px] transition-[filter] duration-100 ${at === i ? "brightness-[1.8]" : ""}`}
            style={{
              height: r.pos ? `${Math.max(10, ((field - r.pos + 1) / field) * 100)}%` : "100%",
              background: r.pos === 1 ? "var(--color-purple)" : r.pos ? "color-mix(in srgb, var(--color-paint) 55%, transparent)" : "color-mix(in srgb, var(--color-kerb) 40%, transparent)",
            }}
          />
        ))}
      </div>
    </div>
  );
}
