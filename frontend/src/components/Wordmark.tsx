/** Two staggered grid-slot brackets, the second one in "purple" (the predicted winner). */
export function Wordmark({ small = false }: { small?: boolean }) {
  const h = small ? 20 : 24;
  return (
    <span className="inline-flex items-center gap-2.5">
      <svg width={h} height={h} viewBox="0 0 24 24" aria-hidden="true">
        <path d="M2.5 3.5h8M2.5 3.5v7M10.5 3.5v7" className="stroke-paint" strokeWidth="2.4" fill="none" />
        <path d="M13.5 12.5h8M13.5 12.5v8M21.5 12.5v8" className="stroke-purple" strokeWidth="2.4" fill="none" />
      </svg>
      <span className={`display ${small ? "text-lg" : "text-xl"}`}>gridcast</span>
    </span>
  );
}
