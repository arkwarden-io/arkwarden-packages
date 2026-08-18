/**
 * The per-agent token/cost usage record.
 *
 * Deliberately a LEAF module with no imports of its own: usage is referenced
 * both by state-tracking code and by log formatting, and in the host this pair
 * had a habit of closing import cycles. Keeping the record and its formatter
 * dependency-free means either side can import it without dragging in the
 * other's graph. Aggregation helpers belong with the harness that produces the
 * numbers, not here.
 */
export interface AgentUsage {
  agent: string;
  /** full billable input: non-cached + cache read + cache write */
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number | undefined;
  cacheWriteTokens?: number | undefined;
  costUsd?: number | undefined;
}

/** format a USD cost to 4 decimal places, always showing the leading zero. */
export function formatCostUsd(costUsd: number): string {
  return costUsd.toFixed(4);
}
