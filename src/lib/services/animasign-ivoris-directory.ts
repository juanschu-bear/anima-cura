export type DirectoryStrategyResult = {
  label: string;
  ids: string[];
  complete?: boolean;
};

export type DirectoryDecision =
  | { kind: "reuse"; id: string; summary: string[] }
  | { kind: "create"; summary: string[] }
  | { kind: "manual_review"; summary: string[] };

/**
 * GET /Patient/v1/Patients returns the match list for the filters that were sent.
 * An array is the full answer for that query. A non-array body is not proof that
 * nobody exists. GET /Patient/v1/AllPatients is paginated and must not be passed here.
 */
export function filteredPatientSearchIsComplete(payload: unknown): boolean {
  return Array.isArray(payload);
}

/** A manual-review summary with only zero counts is not a set of competing charts. */
export function directoryManualReviewCause(summary: string[]): "multiple" | "not_absence" {
  const positive = summary.some((item) => {
    const count = Number(item.slice(item.lastIndexOf("=") + 1));
    return Number.isFinite(count) && count > 0;
  });
  return positive ? "multiple" : "not_absence";
}

/**
 * Evaluates ordered Ivoris directory search strategies for duplicate prevention.
 *
 * Rules:
 * All positive strategies must agree. Incomplete searches are never absence evidence.
 */
export function decideIvorisDirectoryAction(
  results: DirectoryStrategyResult[]
): DirectoryDecision {
  const summary = results.map((result) => `${result.label}=${result.ids.length}`);
  if (!results.length || results.some(result => result.complete === false)) return { kind: 'manual_review', summary };
  const positive = results.map(result => Array.from(new Set(result.ids))).filter(ids => ids.length);
  if (!positive.length) return { kind: 'create', summary };
  const agreed = positive[0].filter(id => positive.every(ids => ids.includes(id)));
  return agreed.length === 1 ? { kind: 'reuse', id: agreed[0], summary } : { kind: 'manual_review', summary };
}
