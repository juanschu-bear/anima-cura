/**
 * Repariert hängende AnimaSign- und Scribe-Übertragungen nur lokal und nur auf Wunsch.
 *
 * Standard ist der Probelauf: es wird nichts geschrieben und nichts an die Karteikarte gesendet.
 * Mit --apply werden Stopp-Kennzeichen gelöscht und die bestehenden Arbeiter erneut eingeplant.
 * Der Arbeiter spricht danach selbst mit der Karteikarte. Dieses Skript tut das nicht.
 *
 * Stand Production Verify 2026-12-09, Lauf 48298033150, Commit cddb341:
 *   33 signierte Bögen ohne Dokument in der Karteikarte
 *   12 signierte Bögen ohne lokale Patientenverknüpfung
 *   4 bestätigte Scribe-Einträge, die nicht angekommen sind
 *   47 dauerhaft angehaltene Synchronisationen
 * Dieselben Zeilen stehen in mehreren Zählungen. Der Probelauf gruppiert sie:
 *   requeue_create               0 Treffer fälschlich als „mehrere Treffer“ gestoppt. Nächster Lauf legt die Akte an.
 *   requeue_resolve_local        „complete_search_no_match“ ohne lokale Akte. Nächster Lauf legt sie nur bei vollständigen Angaben an.
 *   requeue_known_chart          Akte und oft das Dokument sind da, der Patientenlauf ist trotzdem gestoppt.
 *   requeue_missing_chart_once   Aktennummer unbekannt, noch kein Dokument. Ein Suchversuch, keine zweite Akte.
 *   requeue_scribe               die bestätigten Einträge, die nicht angekommen sind. Erwartet: 4.
 *   clear_stale_success_flag     beide Stufen sind schon gespeichert, das Stopp-Kennzeichen ist alt.
 *   hold_practice                Name oder Akte ist nicht eindeutig. Die Praxis ordnet in AnimaSign zu. Nichts wird automatisch zusammengeführt.
 *   hold_no_chart                bestehender Patient, Suche ohne Treffer. Keine automatische Neuanlage.
 *   hold_stale_chart             Dokument hängt an einer Aktennummer, die nicht mehr existiert. Ein Mensch muss die Akte korrigieren.
 * Die genauen Stückzahlen je Gruppe druckt der Probelauf. Sie sind erst nach dem Lesen der aktuellen Daten bekannt.
 */
import { createServerClient } from "@/lib/db/supabase";
import {
  planScribeRepair,
  planSubmissionRepair,
  scribeRepairPatch,
  submissionRepairPatch,
  type ScribeRepairRow,
  type SubmissionRepairAction,
  type SubmissionRepairRow,
} from "@/lib/services/animasign-integrity-repair";

const PAGE = 1000;
const SUBMISSION_COLUMNS =
  "id, patient_id, matched_patient_id, ivoris_synced, ivoris_doc_synced, ivoris_patient_id, ivoris_document_id, ivoris_sync_error, ivoris_sync_failed_permanently, ivoris_doc_failed_permanently, status, signed_pdf_path";

async function eachPage<T>(
  load: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>
) {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await load(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const page = data ?? [];
    rows.push(...page);
    if (page.length < PAGE) break;
  }
  return rows;
}

function sample(rows: Array<{ id: string }>) {
  return rows.slice(0, 10).map((row) => row.id);
}

async function main() {
  const apply = process.argv.includes("--apply");
  const db = createServerClient();
  const nowIso = new Date().toISOString();

  const [permanentRows, unsignedRows, unlinkedRows, scribeRows] = await Promise.all([
    eachPage<SubmissionRepairRow>((from, to) =>
      db
        .from("anamnese_submissions")
        .select(SUBMISSION_COLUMNS)
        .or("ivoris_sync_failed_permanently.eq.true,ivoris_doc_failed_permanently.eq.true")
        .order("id")
        .range(from, to)
    ),
    eachPage<SubmissionRepairRow>((from, to) =>
      db
        .from("anamnese_submissions")
        .select(SUBMISSION_COLUMNS)
        .eq("status", "signiert")
        .or("ivoris_doc_synced.is.null,ivoris_doc_synced.eq.false")
        .order("id")
        .range(from, to)
    ),
    eachPage<SubmissionRepairRow>((from, to) =>
      db
        .from("anamnese_submissions")
        .select(SUBMISSION_COLUMNS)
        .eq("status", "signiert")
        .or("patient_id.is.null,matched_patient_id.is.null")
        .order("id")
        .range(from, to)
    ),
    eachPage<ScribeRepairRow>((from, to) =>
      db
        .from("doku_eintraege")
        .select("id, status, ivoris_push_status, ivoris_fehler, ivoris_entry_id")
        .eq("status", "bestaetigt")
        .or("ivoris_push_status.is.null,ivoris_push_status.neq.gepusht")
        .order("id")
        .range(from, to)
    ),
  ]);

  const submissions = new Map<string, SubmissionRepairRow>();
  for (const row of [...permanentRows, ...unsignedRows, ...unlinkedRows]) {
    submissions.set(row.id, row);
  }

  const groups = new Map<SubmissionRepairAction, Array<SubmissionRepairRow & { detail: string }>>();
  for (const row of Array.from(submissions.values())) {
    const plan = planSubmissionRepair(row);
    const list = groups.get(plan.action) ?? [];
    list.push({ ...row, detail: plan.detail });
    groups.set(plan.action, list);
  }

  const scribePlans = scribeRows.map((row) => ({ ...row, ...planScribeRepair(row) }));
  const scribeRequeue = scribePlans.filter((row) => row.action === "requeue_scribe");

  const summary = {
    mode: apply ? "apply" : "dry-run",
    read: {
      permanentlyStopped: permanentRows.length,
      signedWithoutDocument: unsignedRows.length,
      signedWithoutLocalPatient: unlinkedRows.length,
      confirmedScribeNotPushed: scribeRows.length,
    },
    submissions: Object.fromEntries(
      Array.from(groups.entries()).map(([action, rows]) => [
        action,
        { count: rows.length, detail: rows[0]?.detail ?? null, sample: sample(rows) },
      ])
    ),
    scribe: {
      requeue: scribeRequeue.length,
      leave: scribePlans.length - scribeRequeue.length,
      detail: scribeRequeue[0]?.detail ?? null,
      sample: sample(scribeRequeue),
    },
    writes: 0,
  };

  if (apply) {
    for (const [action, rows] of Array.from(groups.entries())) {
      const patch = submissionRepairPatch(action, nowIso);
      if (!patch) continue;
      for (const row of rows) {
        const { error } = await db.from("anamnese_submissions").update(patch).eq("id", row.id);
        if (error) throw new Error(`${row.id}: ${error.message}`);
        summary.writes += 1;
      }
    }
    const scribePatch = scribeRepairPatch(nowIso);
    for (const row of scribeRequeue) {
      const { error } = await db.from("doku_eintraege").update(scribePatch).eq("id", row.id);
      if (error) throw new Error(`${row.id}: ${error.message}`);
      summary.writes += 1;
    }
  }

  console.log(JSON.stringify(summary, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
