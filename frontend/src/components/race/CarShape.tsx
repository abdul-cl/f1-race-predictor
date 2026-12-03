/** A tiny top-down F1 car pointing along +x (about 15 units long). */
export function CarShape({ colour }: { colour: string }) {
  return (
    <>
      <rect x={-7.4} y={-2.5} width={1.9} height={5} rx={0.4} fill="#0d0e10" />
      <rect x={-5} y={-3.1} width={2.6} height={1.3} rx={0.5} fill="#0d0e10" />
      <rect x={-5} y={1.8} width={2.6} height={1.3} rx={0.5} fill="#0d0e10" />
      <rect x={2.6} y={-2.9} width={2.1} height={1.15} rx={0.45} fill="#0d0e10" />
      <rect x={2.6} y={1.75} width={2.1} height={1.15} rx={0.45} fill="#0d0e10" />
      <path d="M-6.2,-1.5 L4.6,-0.95 L7.4,0 L4.6,0.95 L-6.2,1.5 Z" fill={colour} />
      <rect x={6.3} y={-2.7} width={1.1} height={5.4} rx={0.3} fill={colour} />
      <ellipse cx={-0.8} cy={0} rx={1.3} ry={0.8} fill="#0d0e10" />
    </>
  );
}
