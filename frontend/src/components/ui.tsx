import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import type { DriverCard } from "../lib/api";
import { ApiError } from "../lib/api";
import { tick } from "../lib/media";
import { onceOnScreen, reducedMotion } from "../lib/motion";

// ------------------------------------------------------------- page shell

export function Page({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`wrap pt-10 md:pt-14 ${className}`}>{children}</div>;
}

export function PageHeader({ title, intro, aside }: { title: ReactNode; intro?: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-10 flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
      <div className="max-w-3xl">
        <h1 className="display text-4xl md:text-6xl">{title}</h1>
        {intro && <div className="mt-4 max-w-2xl text-lg text-asphalt-300">{intro}</div>}
      </div>
      {aside && <div className="shrink-0">{aside}</div>}
    </div>
  );
}

export function SectionTitle({ children, note }: { children: ReactNode; note?: ReactNode }) {
  return (
    <div className="mb-5">
      <h2 className="text-2xl font-bold tracking-tight" style={{ fontStretch: "112%" }}>
        {children}
      </h2>
      {note && <p className="mt-1 max-w-2xl text-asphalt-400">{note}</p>}
    </div>
  );
}

// ---------------------------------------------------------------- drivers

export function TeamStripe({ colour, className = "h-6" }: { colour: string; className?: string }) {
  return <span aria-hidden="true" className={`inline-block w-1 shrink-0 rounded-[1px] ${className}`} style={{ background: colour }} />;
}

/**
 * Driver photo from OpenF1, with the driver's code painted underneath: when the photo CDN has
 * no picture it serves a transparent placeholder (no error event), and the code shows through.
 */
export function Headshot({ driver, size = 36 }: { driver: Pick<DriverCard, "headshot" | "code" | "team" | "name">; size?: number }) {
  // remembered per photo, so a headshot that moves on to another driver starts afresh
  const src = driver.headshot;
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const failed = !!src && failedSrc === src;
  const loaded = !!src && loadedSrc === src && !failed;
  return (
    <span
      aria-hidden="true"
      className="relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-asphalt-750 font-bold text-asphalt-300"
      style={{ width: size, height: size, fontSize: Math.max(10, size * 0.26) }}
    >
      {/* the code stands in until the photo arrives; the photos are cut out, so it would show through */}
      {!loaded && driver.code}
      {src && !failed && (
        <img
          src={src}
          alt=""
          width={size}
          height={size}
          loading="lazy"
          onLoad={() => setLoadedSrc(src)}
          onError={() => setFailedSrc(src)}
          className="absolute inset-0 h-full w-full object-cover object-top"
        />
      )}
      <span className="pointer-events-none absolute inset-0 rounded-full" style={{ boxShadow: `inset 0 0 0 2px ${driver.team.colour}` }} />
    </span>
  );
}

/** Team stripe, code and name: how a driver appears everywhere. */
export function DriverTag({
  driver,
  showName = true,
  showTeam = false,
  photo = false,
  short = false,
}: {
  driver: DriverCard;
  showName?: boolean;
  showTeam?: boolean;
  photo?: boolean;
  /** just the family name, where a phone has no room for the whole name */
  short?: boolean;
}) {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      {photo ? <Headshot driver={driver} size={32} /> : <TeamStripe colour={driver.team.colour} />}
      <span className="min-w-0">
        <span className="flex items-baseline gap-2">
          <span className="font-bold tracking-wide">{driver.code}</span>
          {showName && <span className="truncate text-asphalt-300">{short ? driver.family_name : driver.name}</span>}
        </span>
        {showTeam && <span className="block truncate text-sm text-asphalt-400">{driver.team.name}</span>}
      </span>
    </span>
  );
}

// ----------------------------------------------------------------- bars

/** A thin probability bar. The best value in a column is painted purple. */
/** On a phone, the numbers a table row has no room for, shown when the row is opened. */
export function RowStats({ items }: { items: Array<{ label: string; value: ReactNode; best?: boolean }> }) {
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-3 min-[400px]:grid-cols-4">
      {items.map((s) => (
        <div key={s.label}>
          <dt className="text-xs text-asphalt-400">{s.label}</dt>
          <dd className={`tnum mt-0.5 font-semibold ${s.best ? "text-purple" : ""}`}>{s.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The chevron on a row that opens. */
export function Chevron({ open }: { open: boolean }) {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" className={`transition-transform ${open ? "rotate-180" : ""}`}>
      <path d="M2 4l4 4 4-4" stroke="currentColor" strokeWidth="1.8" fill="none" />
    </svg>
  );
}

/**
 * A chance as a bar. It fills from empty the first time it comes on screen, like a rev counter, and
 * glides to any new value after that (moving a car in the Grid Lab, say).
 */
export function ProbBar({ value, best = false, max = 1, className = "" }: { value: number; best?: boolean; max?: number; className?: string }) {
  const fill = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState(reducedMotion);
  useEffect(() => {
    if (shown || !fill.current) return;
    return onceOnScreen(fill.current, () => setShown(true));
  }, [shown]);
  const w = Math.max(0, Math.min(1, value / max)) * 100;
  return (
    <span aria-hidden="true" className={`relative block h-1.5 w-full rounded-full bg-asphalt-750 ${className}`}>
      <span
        ref={fill}
        className="absolute inset-y-0 left-0 rounded-r-full transition-[width] duration-700 ease-flag"
        style={{ width: shown ? `${w}%` : "0%", background: best ? "var(--color-purple)" : "color-mix(in srgb, var(--color-paint) 62%, transparent)" }}
      />
    </span>
  );
}

// --------------------------------------------------------------- controls

/**
 * A row of options, one chosen. The chosen one's highlight slides across to the next choice, like the
 * selector on a steering wheel, and a phone gives a tick under the thumb.
 */
export function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (v: T) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{ x: number; w: number } | null>(null);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const measure = () => {
      const on = box.querySelector<HTMLElement>('[aria-checked="true"]');
      setPill(on ? { x: on.offsetLeft, w: on.offsetWidth } : null);
    };
    measure();
    const ro = new ResizeObserver(measure); // the type settles once the fonts load
    ro.observe(box);
    return () => ro.disconnect();
  }, [value, options.length]);
  return (
    <div ref={ref} role="radiogroup" aria-label={label} className="relative inline-flex rounded-md border border-asphalt-700 bg-asphalt-850 p-0.5">
      {pill && (
        <span
          aria-hidden="true"
          className="absolute inset-y-0.5 left-0 rounded-[5px] bg-paint transition-[translate,width] duration-300 ease-flag"
          style={{ width: pill.w, translate: `${pill.x}px 0` }}
        />
      )}
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={String(o.value)}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => {
              if (active) return;
              tick();
              onChange(o.value);
            }}
            className={`relative rounded-[5px] px-3 py-1.5 text-sm font-medium transition-colors duration-300 ${
              active ? `text-asphalt-900 ${pill ? "" : "bg-paint"}` : "text-asphalt-300 hover:text-paint"
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function Select({
  label,
  value,
  onChange,
  children,
  hideLabel = false,
}: {
  label: string;
  value: string | number;
  onChange: (v: string) => void;
  children: ReactNode;
  hideLabel?: boolean;
}) {
  return (
    <label className="flex max-w-full min-w-0 flex-col gap-1.5 text-sm">
      <span className={hideLabel ? "sr-only" : "text-asphalt-400"}>{label}</span>
      <select className="field w-full min-w-0 max-w-full pr-8" value={value} onChange={(e) => onChange(e.target.value)}>
        {children}
      </select>
    </label>
  );
}

// ----------------------------------------------------------------- states

export function Loading({ label = "Loading" }: { label?: string }) {
  return (
    <div role="status" className="flex items-center gap-3 py-16 text-asphalt-400">
      <span className="flex gap-1" aria-hidden="true">
        {[0, 1, 2, 3, 4].map((i) => (
          <span
            key={i}
            className="h-2.5 w-2.5 rounded-full bg-kerb motion-safe:animate-pulse"
            style={{ animationDelay: `${i * 150}ms` }}
          />
        ))}
      </span>
      {label}
    </div>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  // Visitors only see plain messages; server-side details stay in the server log.
  const status = error instanceof ApiError ? error.status : -1;
  const msg =
    status >= 500 || status === -1
      ? "Predictions aren't available right now. Please try again in a few minutes."
      : (error as ApiError).message;
  return (
    <div role="alert" className="panel my-8 max-w-2xl border-l-4 border-l-kerb p-5">
      <p className="font-semibold">This didn't load</p>
      <p className="mt-1 text-asphalt-300">{msg}</p>
      {onRetry && (
        <button type="button" className="btn btn-ghost mt-4" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function Callout({ tone = "pit", children }: { tone?: "pit" | "purple" | "green" | "kerb"; children: ReactNode }) {
  const colours = { pit: "var(--color-pit)", purple: "var(--color-purple)", green: "var(--color-green)", kerb: "var(--color-kerb)" };
  return (
    <div className="panel flex gap-3 p-4 text-[0.9375rem] text-asphalt-300" style={{ borderLeft: `3px solid ${colours[tone]}` }}>
      <div>{children}</div>
    </div>
  );
}
