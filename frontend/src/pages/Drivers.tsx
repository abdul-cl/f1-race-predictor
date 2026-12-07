import { useNavigate, useParams } from "react-router";

import { ErrorState, Headshot, Loading, Page, PageHeader, Select } from "../components/ui";
import type { DriverSeason } from "../lib/api";
import { num, ordinal, points } from "../lib/format";
import { useDrivers, useSeasons } from "../lib/queries";

export function Drivers() {
  const params = useParams();
  const navigate = useNavigate();
  const seasons = useSeasons();
  const season = params.season ? Number(params.season) : seasons.data?.current;
  const q = useDrivers(season);

  if (!season) return <Page>{seasons.error ? <ErrorState error={seasons.error} /> : <Loading />}</Page>;
  const power = q.data?.power_ranking;
  const rank = Object.fromEntries((power ?? []).map((p, i) => [p.driver_id, i + 1]));

  return (
    <Page>
      <PageHeader
        title={`${season} drivers`}
        intro={
          power
            ? "Season numbers for everyone who raced, plus where the model ranks each driver right now: its pre-weekend prediction for an average circuit."
            : "Season numbers for everyone who raced."
        }
        aside={
          <Select label="Season" value={season} onChange={(v) => navigate(`/drivers/${v}`)}>
            {(seasons.data?.seasons ?? [season]).slice().reverse().map((s) => <option key={s} value={s}>{s}</option>)}
          </Select>
        }
      />
      {q.error && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {!q.data && !q.error && <Loading />}
      {q.data && (
        <ul className={`grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 min-[1680px]:grid-cols-4 ${q.isPlaceholderData ? "opacity-60" : ""}`}>
          {q.data.drivers.map((d, i) => (
            <li key={d.driver_id}>
              <Card d={d} pos={i + 1} modelRank={rank[d.driver_id]} n={q.data.drivers.length} />
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}

function Card({ d, pos, modelRank, n }: { d: DriverSeason; pos: number; modelRank?: number; n: number }) {
  const [mine, theirs] = d.quali_h2h;
  return (
    <article className="panel relative h-full overflow-hidden p-5">
      <span aria-hidden="true" className="absolute inset-y-0 left-0 w-1" style={{ background: d.team.colour }} />
      <header className="flex items-center gap-4">
        <Headshot driver={d} size={56} />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-lg font-bold leading-tight">{d.name}</h2>
          <p className="truncate text-sm text-asphalt-400">
            {d.team.name}
            {d.number ? `, car ${d.number}` : ""}
          </p>
        </div>
        <div className="text-right">
          <p className="display text-3xl">{ordinal(pos)}</p>
          <p className="tnum text-sm text-asphalt-400">{points(d.points)} pts</p>
        </div>
      </header>

      <dl className="mt-5 grid grid-cols-4 gap-2 text-center">
        {[
          ["Wins", d.wins],
          ["Podiums", d.podiums],
          ["Poles", d.poles],
          ["Retired", d.dnfs],
        ].map(([k, v]) => (
          <div key={k as string} className="rounded-md bg-asphalt-800 py-2">
            <dt className="text-xs text-asphalt-400">{k}</dt>
            <dd className="tnum text-lg font-semibold">{v}</dd>
          </div>
        ))}
      </dl>

      <Form form={d.form} n={n} />

      <dl className="mt-4 space-y-1.5 text-sm">
        <div className="flex justify-between gap-3">
          <dt className="text-asphalt-400">Average finish / qualifying</dt>
          <dd className="tnum">{num(d.avg_finish)} / {num(d.avg_quali)}</dd>
        </div>
        {mine + theirs > 0 && (
          <div className="flex justify-between gap-3">
            <dt className="text-asphalt-400">Out-qualified teammate</dt>
            <dd className="tnum">{mine} of {mine + theirs}</dd>
          </div>
        )}
        {modelRank && (
          <div className="flex justify-between gap-3">
            <dt className="text-asphalt-400">Model ranking now</dt>
            <dd className={`tnum font-semibold ${modelRank === 1 ? "text-purple" : ""}`}>{ordinal(modelRank)}</dd>
          </div>
        )}
      </dl>
    </article>
  );
}

/** Finishing position at every round: higher bar = better result; retirements in kerb red. */
function Form({ form, n }: { form: DriverSeason["form"]; n: number }) {
  if (!form.length) return null;
  const field = Math.max(n, 20);
  return (
    <figure className="mt-5">
      <figcaption className="mb-1.5 text-xs text-asphalt-400">Result at each round</figcaption>
      <div className="flex h-12 items-end gap-[2px]" role="img"
        aria-label={`Results: ${form.map((f) => (f.pos ? `P${f.pos}` : "DNF")).join(", ")}`}>
        {form.map((f) => (
          <span
            key={f.round}
            title={`Round ${f.round}: ${f.pos ? `P${f.pos}` : "did not finish"}`}
            className="min-w-[3px] flex-1 rounded-t-[2px]"
            style={{
              height: f.pos ? `${Math.max(8, ((field - f.pos + 1) / field) * 100)}%` : "100%",
              background: f.pos === 1 ? "var(--color-purple)" : f.pos ? "color-mix(in srgb, var(--color-paint) 55%, transparent)" : "color-mix(in srgb, var(--color-kerb) 35%, transparent)",
            }}
          />
        ))}
      </div>
    </figure>
  );
}
