/**
 * Start over and the first day Nett counts (docs/DECISIONS.md). Split out of contracts.ts only to
 * keep that file under the line limit; contracts.ts exports every name.
 */

/** Rows in one owner table: no content, only the count. */
export interface WorkspaceTableCount {
  table: string;
  rows: number;
}

/** A reset's dry run: what it would wipe and what it keeps, per table. */
export interface WorkspaceCounts {
  wiped: WorkspaceTableCount[];
  kept: WorkspaceTableCount[];
}

export interface ResetWorkspaceInput {
  trackFrom: string; // YYYY-MM-DD, today or earlier in the owner's time zone
}

export interface ResetWorkspaceResult {
  trackFrom: string;
  /** Rows deleted per wiped table (system places and categories come back, as for a new user). */
  deleted: Record<string, number>;
  deletedTotal: number;
}
