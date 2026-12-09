import test from "node:test";
import assert from "node:assert/strict";
import {
  planScribeRepair,
  planSubmissionRepair,
  scribeRepairPatch,
  submissionRepairPatch,
} from "../animasign-integrity-repair";

const zeroDirectory =
  "MANUAL_REVIEW: Patient-Sync braucht manuelle Ivoris-Zuordnung fuer A Person (2018-02-20). Ivoris liefert mehrere moegliche Treffer. Treffer: name+birthday=0, swapped-name+birthday=0, email+birthday=0, phone+birthday=0, mobile+birthday=0.";

test("a zero-hit directory stop is requeued for creation and a real conflict is not", () => {
  assert.equal(
    planSubmissionRepair({
      id: "new",
      patient_id: "local",
      matched_patient_id: "local",
      ivoris_sync_error: zeroDirectory,
      ivoris_sync_failed_permanently: true,
      ivoris_doc_synced: false,
    }).action,
    "requeue_create"
  );
  assert.equal(
    planSubmissionRepair({
      id: "conflict",
      ivoris_sync_error: "Patientenzuordnung nicht bestätigt: identity_conflict",
      ivoris_sync_failed_permanently: true,
    }).action,
    "hold_practice"
  );
  assert.equal(
    planSubmissionRepair({
      id: "several",
      ivoris_sync_error: zeroDirectory.replace("name+birthday=0", "name+birthday=2"),
      ivoris_sync_failed_permanently: true,
    }).action,
    "hold_practice"
  );
});

test("a masked missing local patient is resolved again, an absent existing chart is not created", () => {
  assert.equal(
    planSubmissionRepair({
      id: "masked",
      patient_id: null,
      matched_patient_id: null,
      ivoris_sync_error: "Patientenzuordnung nicht bestätigt: complete_search_no_match",
      ivoris_sync_failed_permanently: true,
    }).action,
    "requeue_resolve_local"
  );
  assert.equal(
    planSubmissionRepair({
      id: "absent",
      patient_id: "local",
      ivoris_patient_id: null,
      ivoris_sync_error:
        "MANUAL_REVIEW: Dokument-Sync braucht manuelle Ivoris-Zuordnung fuer A Person (2012-05-24). Ivoris liefert keine eindeutige Person. Treffer: name+birthday=0, email+birthday=0.",
      ivoris_sync_failed_permanently: true,
    }).action,
    "hold_no_chart"
  );
  assert.equal(
    planSubmissionRepair({
      id: "linked",
      patient_id: "local",
      ivoris_patient_id: "chart",
      ivoris_document_id: "doc",
      ivoris_doc_synced: true,
      ivoris_synced: false,
      ivoris_sync_error:
        "MANUAL_REVIEW: Dokument-Sync braucht manuelle Ivoris-Zuordnung fuer A Person (2018-09-27). Ivoris liefert keine eindeutige Person. Treffer: name+birthday=0, email+birthday=0.",
      ivoris_sync_failed_permanently: true,
    }).action,
    "requeue_known_chart"
  );
});

test("a dead chart that already holds the document is left for a person to correct", () => {
  const error = "IVORIS GetPatient chart fehlgeschlagen (400): The patient with Id chart could not be found.";
  assert.equal(
    planSubmissionRepair({
      id: "stored",
      ivoris_patient_id: "chart",
      ivoris_document_id: "doc",
      ivoris_doc_synced: true,
      ivoris_sync_error: error,
      ivoris_sync_failed_permanently: true,
    }).action,
    "hold_stale_chart"
  );
  assert.equal(
    planSubmissionRepair({
      id: "retry",
      ivoris_patient_id: "chart",
      ivoris_doc_synced: false,
      ivoris_sync_error: error,
      ivoris_sync_failed_permanently: true,
    }).action,
    "requeue_missing_chart_once"
  );
  assert.equal(submissionRepairPatch("hold_stale_chart", "2026-12-09T00:00:00.000Z"), null);
  assert.equal(submissionRepairPatch("requeue_create", "2026-12-09T00:00:00.000Z")?.ivoris_sync_failed_permanently, false);
});

test("confirmed scribe notes that never arrived are requeued without sending them here", () => {
  assert.equal(
    planScribeRepair({
      id: "missing",
      status: "bestaetigt",
      ivoris_push_status: "fehler",
      ivoris_fehler: "Patient hat keine ivoris_id",
    }).action,
    "requeue_scribe"
  );
  assert.equal(
    planScribeRepair({
      id: "dead",
      status: "bestaetigt",
      ivoris_push_status: "fehler",
      ivoris_fehler: "IVORIS AddEntry fehlgeschlagen (400): The patient with Id chart could not be found.",
    }).action,
    "requeue_scribe"
  );
  assert.equal(
    planScribeRepair({ id: "done", status: "bestaetigt", ivoris_push_status: "gepusht", ivoris_entry_id: "entry" }).action,
    "leave"
  );
  assert.equal(scribeRepairPatch("2026-12-09T00:00:00.000Z").ivoris_push_status, "ausstehend");
  assert.equal("ivoris_fehler" in scribeRepairPatch("2026-12-09T00:00:00.000Z"), false);
});
