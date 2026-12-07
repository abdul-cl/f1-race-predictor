import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { arrayMove, rectSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";

import { Headline } from "../components/Headline";
import { usePageTitle } from "../components/ShareButton";
import ClickSpark, { type ClickSparkHandle } from "../components/bits/ClickSpark";
import { Factors } from "../components/Factors";
import { SimField } from "../components/SimField";
import { GridFrame, GridSlotBody, slotPlacement } from "../components/StartingGrid";
import { DriverTag, ErrorState, Loading, Page, ProbBar, Segmented, Select } from "../components/ui";
import { api, type DriverCard, type RacePrediction } from "../lib/api";
import { argmax, num, pct } from "../lib/format";
import { useGridLabOptions } from "../lib/queries";
import { raceStory } from "../lib/story";
import { tick, TOUCH, useMedia } from "../lib/media";
import { useTheme } from "../lib/theme";

const CHAOS = [
  { value: 1, label: "Normal" },
  { value: 1.5, label: "Unpredictable" },
  { value: 2.2, label: "Chaos" },
];

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function GridLab() {
  usePageTitle("Grid Lab");
  const opts = useGridLabOptions();
  const [order, setOrder] = useState<string[]>([]);
  const [pitlane, setPitlane] = useState<string[]>([]);
  const [circuit, setCircuit] = useState("");
  const [chaos, setChaos] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);
  const sparks = useRef<ClickSparkHandle>(null);
  const theme = useTheme();
  const gridBox = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (opts.data && !order.length) {
      setOrder(opts.data.default_grid);
      setCircuit(opts.data.next_circuit ?? opts.data.circuits[0]?.circuit_id ?? "");
    }
  }, [opts.data, order.length]);

  const cards = useMemo(() => Object.fromEntries((opts.data?.drivers ?? []).map((d) => [d.driver_id, d])), [opts.data]);
  const request = useMemo(() => {
    let slot = 0;
    return {
      circuit_id: circuit,
      chaos,
      grid: order.map((id) => ({ driver_id: id, position: pitlane.includes(id) ? 0 : ++slot })),
    };
  }, [order, pitlane, circuit, chaos]);
  const debounced = useDebounced(request, 300);
  const result = useQuery({
    queryKey: ["grid-lab", debounced],
    queryFn: () => api.post<RacePrediction>("/api/grid-lab", debounced),
    enabled: !!debounced.circuit_id && debounced.grid.length > 1,
    placeholderData: keepPreviousData,
    staleTime: Infinity,
  });

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    // a finger picks a car up by holding it, so a swipe across the grid still scrolls the page
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const touch = useMedia(TOUCH);

  if (opts.error) return <Page><ErrorState error={opts.error} onRetry={() => opts.refetch()} /></Page>;
  const o = opts.data; // can be missing while a retry waits in a background tab
  if (!o) return <Page><Loading /></Page>;

  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    setOrder((cur) => arrayMove(cur, cur.indexOf(String(e.active.id)), cur.indexOf(String(e.over!.id))));
    // the car lands where the slot it was dropped on used to be: throw a few skid-block sparks there
    const box = gridBox.current?.getBoundingClientRect();
    const slot = e.over.rect;
    if (box) sparks.current?.spark(slot.left + slot.width / 2 - box.left, slot.top + slot.height * 0.75 - box.top);
  };
  const togglePit = (id: string) => {
    if (pitlane.includes(id)) {
      setPitlane(pitlane.filter((x) => x !== id));
    } else {
      setPitlane([...pitlane, id]);
      setOrder([...order.filter((x) => x !== id), id]); // pit-lane starters line up behind the grid
    }
  };
  const preset = (ids: string[]) => {
    setPitlane([]);
    setOrder(ids.filter((id) => cards[id]));
  };

  const res = result.data;
  const circuitInfo = o.circuits.find((c) => c.circuit_id === circuit);
  const story = res ? raceStory(res) : null;

  return (
    <Page>
      {/* the answer to the grid on screen, rewritten every time a car moves */}
      <header className="max-w-4xl" aria-live="polite">
        <p className="text-lg text-asphalt-300">
          Grid Lab{circuitInfo ? `, ${circuitInfo.race_name}` : ""}.{" "}
          {touch
            ? "Hold a car to pick it up, drag it to any slot,"
            : "Drag the cars into any order (or focus one and use the arrow keys)"}{" "}
          and the race model replays it 20,000 times.
        </p>
        <Headline className="display mt-4 text-4xl sm:text-6xl xl:text-7xl">{story?.headline || "Line them up"}</Headline>
        {story?.sub && <p className="mt-6 max-w-3xl text-xl leading-snug text-asphalt-300 md:text-2xl">{story.sub}</p>}
      </header>

      <div className="mb-8 mt-12 flex flex-wrap items-end gap-4">
        <Select label="Circuit" value={circuit} onChange={setCircuit}>
          {o.circuits.map((c) => (
            <option key={c.circuit_id} value={c.circuit_id}>
              {c.race_name} ({c.locality})
            </option>
          ))}
        </Select>
        <div className="flex flex-col gap-1.5 text-sm">
          <span className="text-asphalt-400">Race conditions</span>
          <Segmented label="Race conditions" value={chaos} options={CHAOS} onChange={setChaos} />
        </div>
        <div className="flex flex-col gap-1.5 text-sm">
          <span className="text-asphalt-400">Start from</span>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-ghost py-1.5 text-sm" onClick={() => preset(o.default_grid)}>Latest qualifying</button>
            <button type="button" className="btn btn-ghost py-1.5 text-sm" onClick={() => preset(o.championship_order)}>Championship order</button>
            <button type="button" className="btn btn-ghost py-1.5 text-sm" onClick={() => preset([...order].reverse())}>Reverse</button>
            <button
              type="button"
              className="btn btn-ghost py-1.5 text-sm"
              onClick={() => preset([...order].map((v) => [Math.random(), v] as const).sort((a, b) => a[0] - b[0]).map(([, v]) => v))}
            >
              Shuffle
            </button>
          </div>
        </div>
      </div>
      {chaos > 1 && (
        <p className="-mt-4 mb-8 max-w-3xl text-asphalt-400">
          Conditions add randomness on top of the model, the way rain or a safety car mixes up a race, and raise the
          retirement rate. The model itself wasn't trained on weather, so treat this as a what-if dial.
        </p>
      )}

      <div className="grid gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section aria-label="Starting grid">
          <div className="mb-4 flex items-baseline justify-between text-sm text-asphalt-400">
            <span>Starting grid{circuitInfo ? `, ${circuitInfo.name}` : ""}</span>
            <span>Win chance</span>
          </div>
          <ClickSpark ref={sparks} manual sparkColor={theme === "light" ? ["#f59f00", "#e8590c", "#c2410c"] : ["#fff3d6", "#ffd27a", "#ffb04a"]} sparkCount={11} sparkRadius={34}
            sparkSize={11} sparkWidth={2} duration={560} gravity={0.6} randomness={0.6} style={{ isolation: "auto" }}>
          <div ref={gridBox}>
          <DndContext sensors={sensors} collisionDetection={closestCenter} onDragStart={() => tick()} onDragEnd={onDragEnd}>
            <SortableContext items={order} strategy={rectSortingStrategy}>
              <GridFrame count={order.length} label="Starting grid, drag to reorder">
                {order.map((id, i) => (
                  <SortableSlot
                    key={id}
                    id={id}
                    index={i}
                    pos={i + 1 - pitlane.filter((p) => order.indexOf(p) < i).length}
                    driver={cards[id]}
                    pit={pitlane.includes(id)}
                    winLabel={res ? pct(res.drivers.find((d) => d.driver_id === id)?.p_win ?? 0) : undefined}
                    best={!!res && res.drivers[0]?.driver_id === id}
                    onTogglePit={() => togglePit(id)}
                  />
                ))}
              </GridFrame>
            </SortableContext>
          </DndContext>
          </div>
          </ClickSpark>
        </section>

        <section aria-label="Predicted result" aria-live="polite" aria-busy={result.isFetching}>
          <div className="mb-4 flex items-baseline justify-between text-sm text-asphalt-400">
            <span>Predicted result</span>
            <span>{result.isFetching ? "Racing..." : res ? `${(res.samples ?? 0).toLocaleString()} races` : ""}</span>
          </div>
          {result.error && <ErrorState error={result.error} />}
          {res ? (
            <>
              {/* the dots pile up again whenever the result changes */}
              <SimField key={result.dataUpdatedAt} entries={res.drivers} max={4} tight className="mb-10" />
              <Results res={res} selected={selected} onSelect={(id) => setSelected(selected === id ? null : id)} fetching={result.isFetching} />
            </>
          ) : (
            !result.error && <Loading label="Racing" />
          )}
        </section>
      </div>
    </Page>
  );
}

function SortableSlot({
  id, index, pos, driver, pit, winLabel, best, onTogglePit,
}: {
  id: string; index: number; pos: number; driver?: DriverCard; pit: boolean; winLabel?: string; best: boolean; onTogglePit: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  if (!driver) return null;
  return (
    <div
      ref={setNodeRef}
      role="listitem"
      style={{ ...slotPlacement(index), transform: CSS.Transform.toString(transform), transition, zIndex: isDragging ? 20 : undefined }}
      className={`group relative ${isDragging ? "scale-[1.04] opacity-90 drop-shadow-[0_12px_24px_rgba(0,0,0,0.5)]" : ""}`}
    >
      <div
        {...attributes}
        {...listeners}
        aria-label={`${driver.name}, ${pit ? "pit lane start" : `grid slot ${pos}`}. Press space to pick up, arrows to move.`}
        className={`cursor-grab touch-manipulation select-none rounded-sm [-webkit-touch-callout:none] active:cursor-grabbing ${pit ? "opacity-70" : ""}`}
      >
        <GridSlotBody pos={pos} pitlane={pit} slot={{ driver, valueLabel: winLabel, best }} />
      </div>
      <button
        type="button"
        onClick={onTogglePit}
        aria-pressed={pit}
        title={pit ? "Start from the grid" : "Start from the pit lane"}
        className={`absolute -bottom-1 right-1 rounded px-1.5 text-[0.65rem] font-bold leading-4 transition-opacity ${
          pit ? "bg-pit text-[#16181b] opacity-100" : "bg-asphalt-700 text-asphalt-300 opacity-0 focus:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
        }`}
      >
        PIT
      </button>
    </div>
  );
}

function Results({ res, selected, onSelect, fetching }: { res: RacePrediction; selected: string | null; onSelect: (id: string) => void; fetching: boolean }) {
  const d = res.drivers;
  const bestWin = argmax(d.map((x) => x.p_win));
  const bestPod = argmax(d.map((x) => x.p_podium));
  // cars at the back always "gain" from others retiring; only count drivers racing for the points
  const movers = [...d]
    .filter((x) => x.grid != null && x.grid > 0 && x.exp_pos <= 12)
    .map((x) => ({ x, gain: (x.grid as number) - x.exp_pos }))
    .sort((a, b) => b.gain - a.gain);
  const up = movers[0];
  const sel = d.find((x) => x.driver_id === selected);

  return (
    <div className={fetching ? "opacity-70 transition-opacity" : "transition-opacity"}>
      {up && up.gain > 1.5 && (
        <p className="mb-4 text-asphalt-300">
          Biggest climber: <span className="font-semibold text-paint">{up.x.name}</span>, from P{up.x.grid} to an average
          finish of {num(up.x.exp_pos)}.
        </p>
      )}
      <ol className="space-y-0">
        {d.map((x, i) => (
          <motion.li key={x.driver_id} layout transition={{ type: "spring", stiffness: 500, damping: 40 }} className="border-t border-asphalt-800">
            <button
              type="button"
              onClick={() => onSelect(x.driver_id)}
              aria-expanded={selected === x.driver_id}
              className="grid w-full grid-cols-[1.75rem_minmax(0,1fr)_4.5rem_4.5rem_3.5rem] items-center gap-3 py-2.5 text-left hover:bg-asphalt-850"
            >
              <span className="tnum text-asphalt-400">{i + 1}</span>
              <DriverTag driver={x} showName={false} />
              <span>
                <span className={`tnum block text-sm font-semibold ${i === bestWin ? "text-purple" : ""}`}>{pct(x.p_win)}</span>
                <ProbBar value={x.p_win} best={i === bestWin} className="mt-1" />
              </span>
              <span className={`tnum text-sm ${i === bestPod ? "font-semibold text-purple" : "text-asphalt-300"}`}>{pct(x.p_podium)}</span>
              <span className="tnum text-right text-sm text-asphalt-300">{num(x.exp_pos)}</span>
            </button>
            {selected === x.driver_id && sel?.factors && (
              <div className="panel mb-3 p-4">
                <p className="mb-3 text-sm text-asphalt-300">What decides {x.family_name}'s race from this slot:</p>
                <Factors factors={sel.factors} who={x.family_name} />
              </div>
            )}
          </motion.li>
        ))}
      </ol>
      <p className="mt-3 grid grid-cols-[1.75rem_minmax(0,1fr)_4.5rem_4.5rem_3.5rem] gap-3 text-xs text-asphalt-500">
        <span />
        <span>Tap a driver for the reasons</span>
        <span>Win</span>
        <span>Podium</span>
        <span className="text-right">Avg. finish</span>
      </p>
    </div>
  );
}
