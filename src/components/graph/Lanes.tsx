import { memo } from "react";
import type { Cell } from "../../types/domain";

export const ROW = 28;
export const STEP = 14;
const MID = ROW / 2;

/** The branch one is on wears the accent; the others take the lane colours in turn, always the same. */
export const laneColor = (lane: number) => (lane === 0 ? "var(--cf-accent)" : `var(--cf-lane-${((lane - 1) % 7) + 1})`);

export type Mark = "commit" | "merge" | "head" | "stash" | "working" | "shallow";

/**
 * What crosses one row: it is drawn with the row, so a line is always where its commit is. A dashed
 * line is not parenthood: there are commits left out along it.
 */
export const Lanes = memo(function Lanes({ cell, mark, width, pan }: { cell: Cell; mark: Mark; width: number; pan: number }) {
  const at = (lane: number) => 12 + lane * STEP - pan;
  // A commit further out than the column is kept at its edge, so no row is left without its mark.
  const x = Math.min(at(cell.lane), width - 8);
  const away = at(cell.lane) > width - 8;
  const line = (track: number, d: string, key: string) => (
    <path key={key} d={d} fill="none" stroke={laneColor(track >> 1)} strokeWidth={1.75} strokeDasharray={track & 1 ? "3 4" : undefined} />
  );
  const color = laneColor(cell.lane);
  return (
    <svg width={width} height={ROW} aria-hidden className="block shrink-0 overflow-hidden">
      {cell.pass.map((one, i) => at(one >> 1) < width + STEP && line(one, `M${at(one >> 1)} 0V${ROW}`, `p${i}`))}
      {cell.up.map((one, i) => {
        const from = at(one >> 1);
        return line(one, from === x ? `M${x} 0V${MID}` : `M${from} 0C${from} ${MID * 0.8} ${x} ${MID * 0.2} ${x} ${MID}`, `u${i}`);
      })}
      {cell.down.map((one, i) => {
        const to = at(one >> 1);
        return line(one, to === x ? `M${x} ${MID}V${ROW}` : `M${x} ${MID}C${x} ${ROW - MID * 0.2} ${to} ${ROW - MID * 0.8} ${to} ${ROW}`, `d${i}`);
      })}
      {mark === "stash" ? (
        <rect x={x - 4.5} y={MID - 4.5} width={9} height={9} rx={2} fill="var(--cf-surface)" stroke={color} strokeWidth={1.75} />
      ) : mark === "working" ? (
        <circle cx={x} cy={MID} r={5} fill="var(--cf-surface)" stroke={color} strokeWidth={1.75} strokeDasharray="2.6 2.6" />
      ) : mark === "head" ? (
        <>
          <circle cx={x} cy={MID} r={6.5} fill="var(--cf-surface)" stroke={color} strokeWidth={1.75} />
          <circle cx={x} cy={MID} r={3} fill={color} />
        </>
      ) : mark === "merge" ? (
        <circle cx={x} cy={MID} r={4} fill="var(--cf-surface)" stroke={color} strokeWidth={2} />
      ) : (
        <circle cx={x} cy={MID} r={4.25} fill={color} />
      )}
      {mark === "shallow" && <path d={`M${x - 5} ${ROW - 4}H${x + 5}`} stroke={color} strokeWidth={1.75} />}
      {away && <path d={`M${width - 4} ${MID - 3}l3 3l-3 3`} fill="none" stroke="var(--cf-text-muted)" strokeWidth={1.25} />}
    </svg>
  );
});
