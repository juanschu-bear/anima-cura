import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { createServerComponentClient } from "@/lib/db/supabase-server";
import { addIvorisKarteiEintrag } from "@/lib/api/ivoris-doku-client";
import { createServerClient } from "@/lib/db/supabase";
import { appendStaffInitials } from "@/lib/scribe-identity";
import { ensurePatientIvorisId, recoverStalePatientIvorisLink, type PatientIdentity } from "@/lib/services/patient-ivoris-link";
import { buildScribeRetryFailurePatch, isScribePatientNotFoundError } from "@/lib/services/scribe-ivoris-error";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST /api/doku/eintrag/[id]/ivoris-push
// Pusht einen bestaetigten Eintrag als Karteieintrag in die ivoris-Akte
// (POST /Documentation/v1/Entry, Treatment=Orthodontics, append-only).
// Idempotent: bereits gepushte Eintraege (gleiche Version) werden nicht erneut gesendet.
export async function POST(_request: NextRequest, { params }: { params: { id: string } }) {
  const supabase = createServerComponentClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ code:"not_authenticated",error: "Nicht autorisiert" }, { status: 401 });

  const { data: profile } = await supabase
    .from("user_profiles")
    .select("role, permissions")
    .eq("id", user.id)
    .single();

  const role = (profile?.role as string | undefined) ?? null;
  const permissions = (profile?.permissions ?? {}) as { scribe_schreiben?: boolean };
  const scribeErlaubt = permissions.scribe_schreiben ?? (!!role && ["admin", "verwaltung"].includes(role));
  if (!scribeErlaubt) {
    return NextResponse.json({ code:"scribe_forbidden",error: "Keine Berechtigung" }, { status: 403 });
  }

  const { data: eintrag, error: loadError } = await supabase
    .from("doku_eintraege")
    .select("*, patients ( id, ivoris_id, vorname, nachname, geburtsdatum )")
    .eq("id", params.id)
    .single();

  if (loadError || !eintrag) return NextResponse.json({ code:"entry_not_found",error: "Eintrag nicht gefunden" }, { status: 404 });

  if (eintrag.status !== "bestaetigt") {
    return NextResponse.json({ error: "Nur bestaetigte Eintraege werden gepusht" }, { status: 409 });
  }

  if (eintrag.ivoris_push_status === "gepusht" && eintrag.ivoris_entry_id) {
    return NextResponse.json({
      status: "bereits_gepusht",
      ivoris_entry_id: eintrag.ivoris_entry_id,
    });
  }

  const service = createServerClient();
  const workerId = `scribe-manual-${randomUUID()}`;
  const claim = await service.rpc("claim_integration_outbox_job_for_artifact", {
    p_artifact_type: "carteitext",
    p_artifact_id: eintrag.id,
    p_worker_id: workerId,
    p_lease_minutes: 15,
    p_force: true,
  });
  if (claim.error) {
    return NextResponse.json({ error: `Scribe-Job konnte nicht reserviert werden: ${claim.error.message}` }, { status: 500 });
  }
  if (!Array.isArray(claim.data) || claim.data.length === 0) {
    return NextResponse.json({ error: "Dieser Scribe-Eintrag wird bereits verarbeitet oder benötigt eine manuelle Patientenprüfung." }, { status: 409 });
  }

  let patient = eintrag.patients as PatientIdentity | null;
  if (patient) {
    patient = await ensurePatientIvorisId(service, eintrag.id, patient);
  }
  if (!patient?.ivoris_id) {
    await supabase
      .from("doku_eintraege")
      .update(buildScribeRetryFailurePatch("Patient hat keine ivoris_id", eintrag.ivoris_retry_count))
      .eq("id", eintrag.id);
    return NextResponse.json({ code:"patient_ivoris_id_missing",error: "Patient hat keine ivoris_id",suggestion:{kind:'resolve_patient_link'} }, { status: 422 });
  }

  // A confirmed day-part is append-only in IVORIS. Only its delta is sent;
  // the complete canonical day text remains in Anima Cura and is never
  // repeated. Legacy versions without delta metadata keep the old behaviour.
  const zaehne = (eintrag.zaehne as string[]) ?? [];
  const dayDelta = eintrag.variablen && typeof eintrag.variablen === "object"
    ? (eintrag.variablen as { _dayDelta?: { kind?: unknown; text?: unknown } })._dayDelta
    : null;
  const deltaKind = dayDelta?.kind === "nachtrag" || dayDelta?.kind === "korrektur" ? dayDelta.kind : null;
  const sourceText = typeof dayDelta?.text === "string" && dayDelta.text.trim()
    ? dayDelta.text.trim()
    : eintrag.text;
  const prefix = deltaKind === "nachtrag"
    ? "NACHTRAG: "
    : deltaKind === "korrektur"
      ? "KORREKTUR: "
      : (eintrag.version as number) > 1 ? `KORREKTUR (v${eintrag.version}): ` : "";
  const text = appendStaffInitials(`${prefix}${sourceText}`, eintrag.bestaetigt_kuerzel);

  try {
    const entryPayload = {
      date: eintrag.termin_datum as string,
      text,
      tooth: zaehne.length === 1 ? zaehne[0] : undefined,
    };
    let result;
    try {
      result = await addIvorisKarteiEintrag({
        patientIvorisId: patient.ivoris_id,
        ...entryPayload,
      });
    } catch (error) {
      if (!isScribePatientNotFoundError(error) || !patient) throw error;
      const recovered = await recoverStalePatientIvorisLink(service, patient);
      if (!recovered.ivoris_id || recovered.ivoris_id === patient.ivoris_id) throw error;
      patient = recovered;
      result = await addIvorisKarteiEintrag({
        patientIvorisId: recovered.ivoris_id,
        ...entryPayload,
      });
    }

    const { error: updError } = await supabase
      .from("doku_eintraege")
      .update({
        ivoris_push_status: "gepusht",
        ivoris_entry_id: result.entryId,
        ivoris_gepusht_am: new Date().toISOString(),
        ivoris_fehler: null,
        ivoris_retry_count: 0,
        ivoris_next_retry_at: null,
        ivoris_error_class: null,
      })
      .eq("id", eintrag.id);

    if (updError) {
      return NextResponse.json(
        { status: "gepusht", ivoris_entry_id: result.entryId, warnung: updError.message },
        { status: 207 }
      );
    }

    return NextResponse.json({ status: "gepusht", ivoris_entry_id: result.entryId });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Unbekannter Fehler";
    await supabase
      .from("doku_eintraege")
      .update(buildScribeRetryFailurePatch(message, eintrag.ivoris_retry_count))
      .eq("id", eintrag.id);
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
