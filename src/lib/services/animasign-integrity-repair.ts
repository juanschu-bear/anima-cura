export type SubmissionRepairAction =
  | "requeue_create"
  | "requeue_known_chart"
  | "requeue_resolve_local"
  | "requeue_missing_chart_once"
  | "clear_stale_success_flag"
  | "hold_practice"
  | "hold_no_chart"
  | "hold_stale_chart"
  | "leave";

export type SubmissionRepairRow = {
  id: string;
  patient_id?: string | null;
  matched_patient_id?: string | null;
  ivoris_synced?: boolean | null;
  ivoris_doc_synced?: boolean | null;
  ivoris_patient_id?: string | null;
  ivoris_document_id?: string | null;
  ivoris_sync_error?: string | null;
  ivoris_sync_failed_permanently?: boolean | null;
  ivoris_doc_failed_permanently?: boolean | null;
};

export type ScribeRepairAction = "requeue_scribe" | "leave";

export type ScribeRepairRow = {
  id: string;
  status?: string | null;
  ivoris_push_status?: string | null;
  ivoris_fehler?: string | null;
  ivoris_entry_id?: string | null;
};

function recordedCounts(error: string) {
  return Array.from(error.matchAll(/=(\d+)/g), (match) => Number(match[1]));
}

function allRecordedCountsAreZero(error: string) {
  const counts = recordedCounts(error);
  return counts.length > 0 && counts.every((count) => count === 0);
}

function hasLocalPatient(row: SubmissionRepairRow) {
  return Boolean(row.patient_id || row.matched_patient_id);
}

function hasChart(row: SubmissionRepairRow) {
  return Boolean(row.ivoris_patient_id);
}

function documentStored(row: SubmissionRepairRow) {
  return row.ivoris_doc_synced === true || Boolean(row.ivoris_document_id);
}

function practiceHold(error: string) {
  return /identity_conflict|stable_id_conflict|missing_creation_facts|missing_identity|confirmed_birthdate|nicht widerspruchsfrei|keine automatische Zusammenführung/i.test(
    error
  );
}

export function planSubmissionRepair(row: SubmissionRepairRow): {
  action: SubmissionRepairAction;
  detail: string;
} {
  const error = row.ivoris_sync_error ?? "";
  const staleFlag =
    (row.ivoris_synced === true && row.ivoris_sync_failed_permanently === true) ||
    (row.ivoris_doc_synced === true && row.ivoris_doc_failed_permanently === true);

  if (row.ivoris_synced === true && row.ivoris_doc_synced === true && staleFlag) {
    return {
      action: "clear_stale_success_flag",
      detail: "Patient und Dokument sind gespeichert. Nur das alte Stopp-Kennzeichen wird gelöscht.",
    };
  }

  if (/could not be found/i.test(error) || /kennt die gespeicherte Patienten-ID/i.test(error)) {
    if (documentStored(row)) {
      return {
        action: "hold_stale_chart",
        detail: "Die gespeicherte Aktennummer ist in der Karteikarte unbekannt, das Dokument hängt aber schon daran. Keine zweite Akte anlegen.",
      };
    }
    return {
      action: "requeue_missing_chart_once",
      detail: "Die gespeicherte Aktennummer ist unbekannt. Ein neuer Versuch sucht einmal nach Name und Geburtstag und legt keine zweite Akte an.",
    };
  }

  if (practiceHold(error)) {
    return {
      action: "hold_practice",
      detail: "Die Zuordnung ist nicht eindeutig. Die Praxis muss den Bogen der richtigen Akte bestätigen.",
    };
  }

  if (/mehrere moegliche Treffer/i.test(error) && allRecordedCountsAreZero(error)) {
    return {
      action: "requeue_create",
      detail: "Alle genannten Suchen hatten 0 Treffer. Der Stopp kam vom unvollständigen Suchkennzeichen, nicht von mehreren Akten. Der nächste Lauf darf die Akte anlegen.",
    };
  }

  if (/keine eindeutige Person/i.test(error) && allRecordedCountsAreZero(error)) {
    if (hasChart(row)) {
      return {
        action: "requeue_known_chart",
        detail: "Die Akte ist schon verknüpft. Der Patientenlauf wird erneut angestoßen und legt keine neue Akte an.",
      };
    }
    return {
      action: "hold_no_chart",
      detail: "Für den bestehenden lokalen Patienten hat die Suche niemanden gefunden. Es wird keine neue Akte automatisch angelegt.",
    };
  }

  if (/mehrere moegliche Treffer|keine eindeutige Person/i.test(error)) {
    return {
      action: "hold_practice",
      detail: "Die Suche hat mehr als eine mögliche Akte geliefert. Die Praxis muss die richtige wählen.",
    };
  }

  if (/complete_search_no_match/i.test(error) && !hasLocalPatient(row)) {
    return {
      action: "requeue_resolve_local",
      detail: "Der Dokumentlauf hat einen fehlenden lokalen Patienten als endgültigen Stopp überschrieben. Der nächste Lauf legt die lokale Akte nur an, wenn die Angaben dafür vollständig sind.",
    };
  }

  return { action: "leave", detail: "Kein automatisch lösbarer Stopp." };
}

export function planScribeRepair(row: ScribeRepairRow): {
  action: ScribeRepairAction;
  detail: string;
} {
  if (row.status !== "bestaetigt" || row.ivoris_push_status === "gepusht") {
    return { action: "leave", detail: "Der bestätigte Eintrag ist bereits in der Karteikarte oder noch nicht bestätigt." };
  }
  const fehler = row.ivoris_fehler ?? "";
  if (/could not be found/i.test(fehler)) {
    return {
      action: "requeue_scribe",
      detail: "Die gespeicherte Aktennummer wurde abgelehnt, bevor erneut nach Name und Geburtstag gesucht wurde. Ein neuer Versuch sucht einmal und schickt den Text nur bei genau einer Akte.",
    };
  }
  if (/keine ivoris_id/i.test(fehler) || !fehler) {
    return {
      action: "requeue_scribe",
      detail: "Dem Patienten fehlt die Aktennummer. Ein neuer Versuch sucht lokal und in der Karteikarte und schickt den Text nur bei genau einer Akte.",
    };
  }
  return {
    action: "requeue_scribe",
    detail: "Der bestätigte Eintrag ist nicht in der Karteikarte. Ein neuer Versuch läuft mit der reparierten Suche.",
  };
}

export function submissionRepairPatch(action: SubmissionRepairAction, nowIso: string) {
  if (
    action === "requeue_create" ||
    action === "requeue_resolve_local" ||
    action === "requeue_missing_chart_once"
  ) {
    return {
      ivoris_sync_failed_permanently: false,
      ivoris_doc_failed_permanently: false,
      ivoris_sync_retry_count: 0,
      ivoris_doc_retry_count: 0,
      ivoris_sync_next_retry_at: nowIso,
      ivoris_doc_next_retry_at: nowIso,
    };
  }
  if (action === "requeue_known_chart") {
    return {
      ivoris_sync_failed_permanently: false,
      ivoris_sync_retry_count: 0,
      ivoris_sync_next_retry_at: nowIso,
    };
  }
  if (action === "clear_stale_success_flag") {
    return {
      ivoris_sync_failed_permanently: false,
      ivoris_doc_failed_permanently: false,
      ivoris_sync_next_retry_at: null,
      ivoris_doc_next_retry_at: null,
    };
  }
  return null;
}

export function scribeRepairPatch(nowIso: string) {
  return {
    ivoris_push_status: "ausstehend",
    ivoris_error_class: null,
    ivoris_next_retry_at: nowIso,
    ivoris_retry_count: 0,
  };
}
