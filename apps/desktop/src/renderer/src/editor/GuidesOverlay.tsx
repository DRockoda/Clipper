import { useGuides } from '../state/guides';

/** Lines over the frame to line things up (turned on under Frame in Properties). They never reach the export. */
export function GuidesOverlay({ width, height }: { width: number; height: number }) {
  const { grid, squares, lines } = useGuides();
  if (!grid && !squares && !lines) return null;
  const stroke = 'rgba(255,255,255,0.7)';
  const shadow = 'rgba(0,0,0,0.45)';
  const els: React.ReactNode[] = [];
  const line = (key: string, x1: number, y1: number, x2: number, y2: number, strong = false): void => {
    els.push(
      <line key={`${key}-s`} x1={x1} y1={y1} x2={x2} y2={y2} stroke={shadow} strokeWidth={strong ? 2.5 : 2} />,
      <line key={key} x1={x1} y1={y1} x2={x2} y2={y2} stroke={stroke} strokeWidth={strong ? 1.5 : 1} />,
    );
  };
  if (grid) {
    for (const f of [1 / 3, 2 / 3]) {
      line(`gv${f}`, width * f, 0, width * f, height);
      line(`gh${f}`, 0, height * f, width, height * f);
    }
  }
  if (squares) {
    // Squares of one size across the frame: six to a row.
    const cell = width / 6;
    for (let x = cell, i = 1; x < width - 1; x += cell, i++) line(`sv${i}`, x, 0, x, height);
    for (let y = cell, i = 1; y < height - 1; y += cell, i++) line(`sh${i}`, 0, y, width, y);
  }
  if (lines) {
    for (const f of [0.25, 0.5, 0.75]) line(`lv${f}`, width * f, 0, width * f, height, f === 0.5);
  }
  return (
    <svg data-guides className="pointer-events-none absolute inset-0 size-full" width={width} height={height} aria-hidden>
      {els}
    </svg>
  );
}
