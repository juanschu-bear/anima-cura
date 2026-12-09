export const MANUAL_REVIEW_PREFIX = "MANUAL_REVIEW:";

export function formatManualReviewError(reason: string) {
  return `${MANUAL_REVIEW_PREFIX} ${reason}`.trim();
}

export function isManualReviewErrorText(value: string | null | undefined) {
  return typeof value === "string" && value.startsWith(MANUAL_REVIEW_PREFIX);
}

export function stripManualReviewPrefix(value: string | null | undefined) {
  if (!value) return null;
  return isManualReviewErrorText(value)
    ? value.slice(MANUAL_REVIEW_PREFIX.length).trim()
    : value;
}

export function isMissingIvorisPatientMessage(value: string | null | undefined) {
  if (!value) return false;
  return /patient with Id .+ could not be found/i.test(value);
}

export function isAnimaSignIdentityHold(value: string | null | undefined) {
  if (!value) return false;
  return (
    isManualReviewErrorText(value) ||
    value.startsWith("Patientenzuordnung nicht bestätigt:") ||
    value.includes("manuelle Ivoris-Zuordnung") ||
    value.includes("nicht widerspruchsfrei") ||
    value.includes("Bestandspatient konnte nicht eindeutig") ||
    value.includes("kennt die gespeicherte Patienten-ID") ||
    value.includes("keine automatische Zusammenführung")
  );
}

export function isNonRetryableIvorisResponse(value: string | null | undefined) {
  if (!value) return false;
  // The chart id is stale or unknown. Searching again can repair it; a 400 here
  // must not freeze the row before that search runs.
  if (isMissingIvorisPatientMessage(value)) return false;
  const status = Number(value.match(/\((\d{3})\)/)?.[1]);
  if (!Number.isFinite(status)) return false;
  return status >= 400 && status < 500 && status !== 408 && status !== 425 && status !== 429;
}
