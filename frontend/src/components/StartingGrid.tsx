import type { CSSProperties, ReactNode } from "react";

import type { DriverCard } from "../lib/api";
import { TeamStripe } from "./ui";

export interface Slot {
  driver: DriverCard;
  value?: number; // a probability shown in the slot
  valueLabel?: string;
  best?: boolean;
  note?: ReactNode;
}

const SLOT_H = 4; // rem (grows with the page's type); rows are half a slot so the two columns stagger

/** Where slot i (0-based, P1 = 0) sits: two columns, the right one half a slot further back. */
export function slotPlacement(i: number): CSSProperties {
  return {
    gridColumn: (i % 2) + 1,
    gridRow: `${Math.floor(i / 2) * 2 + 1 + (i % 2)} / span 2`,
  };
}

export function GridFrame({ children, count, label }: { children: ReactNode; count: number; label: string }) {
  return (
    <div
      role="list"
      aria-label={label}
      className="grid gap-x-5 sm:gap-x-8"
      style={{
        gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)",
        gridAutoRows: `${SLOT_H / 2}rem`,
        gridTemplateRows: `repeat(${Math.ceil(count / 2) * 2 + 1}, ${SLOT_H / 2}rem)`,
      }}
    >
      {children}
    </div>
  );
}

/** One painted slot: the white bracket, the slot number and the driver parked in it. */
export function GridSlotBody({ pos, slot, pitlane = false }: { pos: number; slot: Slot; pitlane?: boolean }) {
  const { driver } = slot;
  return (
    <div className="grid-slot flex h-[3.5rem] items-center gap-2.5 overflow-hidden pl-2.5 pr-2 sm:pl-3">
      <span
        aria-hidden="true"
        className="display pointer-events-none absolute -right-1 -top-1 select-none text-[3.25rem] leading-none text-paint/[0.07]"
      >
        {pitlane ? "PL" : pos}
      </span>
      <TeamStripe colour={driver.team.colour} className="h-8" />
      <span className="min-w-0 flex-1">
        <span className="block font-bold leading-tight tracking-wide">
          <span className="sr-only">{pitlane ? "Pit lane" : `P${pos}`} </span>
          {driver.code}
        </span>
        <span className="block truncate text-sm text-asphalt-400">{driver.family_name}</span>
      </span>
      {slot.valueLabel != null && (
        <span className="relative text-right">
          <span className={`tnum block text-base font-semibold ${slot.best ? "text-purple" : ""}`}>{slot.valueLabel}</span>
          {slot.note && <span className="block text-xs text-asphalt-400">{slot.note}</span>}
        </span>
      )}
    </div>
  );
}

export function StartingGrid({ slots, label, animate = false }: { slots: Slot[]; label: string; animate?: boolean }) {
  return (
    <GridFrame count={slots.length} label={label}>
      {slots.map((slot, i) => (
        <div
          role="listitem"
          key={slot.driver.driver_id}
          style={{ ...slotPlacement(i), animationDelay: animate ? `${120 + i * 45}ms` : undefined }}
          className={animate ? "slot-in" : undefined}
        >
          <GridSlotBody pos={i + 1} slot={slot} />
        </div>
      ))}
    </GridFrame>
  );
}
