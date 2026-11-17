// Fractional ordering: a new position is the midpoint of its neighbours, so
// a move only rewrites one row. When two neighbours get too close the caller
// rebalances the container with `spreadPositions`.

export const POSITION_STEP = 1024;
const MIN_GAP = 1e-6;

/** Position between two neighbours (either may be missing), or null if the gap is exhausted. */
export function positionBetween(before?: number, after?: number): number | null {
  if (before === undefined && after === undefined) return POSITION_STEP;
  if (before === undefined) return (after as number) - POSITION_STEP;
  if (after === undefined) return before + POSITION_STEP;
  if (after - before < MIN_GAP) return null;
  return (before + after) / 2;
}

export function positionAfterLast(positions: number[]): number {
  return positions.length ? Math.max(...positions) + POSITION_STEP : POSITION_STEP;
}

/** Evenly spaced positions for an ordered set of ids. */
export function spreadPositions(ids: string[]): { id: string; position: number }[] {
  return ids.map((id, index) => ({ id, position: (index + 1) * POSITION_STEP }));
}
