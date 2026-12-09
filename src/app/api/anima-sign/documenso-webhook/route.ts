import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { createServerClient } from "@/lib/db/supabase";
import { downloadSignedPdf } from "@/lib/documenso/client";
import { syncAnimaSignSubmission } from "@/lib/services/animasign-ivoris-sync";
import { isAnimaSignIdentityHold } from "@/lib/services/animasign-sync-status";
import { syncSignedAnamnesisToPatientDocuments } from "@/lib/services/patient-document-sync";
import { hasCompletedPatientSignature } from "@/lib/services/animasign-completion";
import {
  documensoFailureForStorage,
  recordDocumensoServiceError,
} from "@/lib/services/animasign-service-observability";

export const runtime = "nodejs";
export const maxDuration = 60;

function scheduleFastRetryAt() {
  return new Date(Date.now() + 5 * 60_000).toISOString();
}

type WebhookRecipient = {
  email?: string;
  signingStatus?: string;
  rejectionReason?: string | null;
};

type WebhookBody = {
  event?: string;
  payload?: {
    id?: number;
    externalId?: string | null;
    status?: string;
    completedAt?: string | null;
    recipients?: WebhookRecipient[];
  };
};

function secretOk(received: string | null): boolean {
  const expected = process.env.DOCUMENSO_WEBHOOK_SECRET;
  // Kein Secret konfiguriert: aus Sicherheitsgruenden ablehnen.
  if (!expected) return false;
  if (!received) return false;
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  try {
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export async function POST(request: Request) {
  const received = request.headers.get("x-documenso-secret");
  if (!secretOk(received)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: WebhookBody;
  try {
    body = (await request.json()) as WebhookBody;
  } catch {
    return NextResponse.json({ error: "Bad payload" }, { status: 400 });
  }

  const event = body.event;
  const payload = body.payload;
  const submissionId = payload?.externalId ?? null;

  // Andere Events bestaetigen wir nur, ohne etwas zu tun.
  if (
    !payload ||
    !submissionId ||
    (event !== "DOCUMENT_COMPLETED" && event !== "DOCUMENT_REJECTED")
  ) {
    return NextResponse.json({ received: true });
  }

  const supabase = createServerClient();

  // Abgelehnt: Status setzen, fertig.
  if (event === "DOCUMENT_REJECTED") {
    const reason =
      payload.recipients?.find((r) => r.signingStatus === "REJECTED")
        ?.rejectionReason ?? "ohne Angabe";
    const { error: rejectionError } = await supabase
      .from("anamnese_submissions")
      .update({ status: "fehler", fehler_text: `Signatur abgelehnt: ${reason}` })
      .eq("id", submissionId)
      .is("signiert_am", null);
    if (rejectionError) return NextResponse.json({ error: "Rejection update failed" }, { status: 503 });
    return NextResponse.json({ received: true });
  }

  // DOCUMENT_COMPLETED: versiegeltes PDF holen und ablegen.
  const documentId = payload.id;
  if (typeof documentId !== "number") {
    return NextResponse.json({ error: "Keine Dokument-ID" }, { status: 400 });
  }

  // Idempotenz: schon signiert -> nichts tun.
  const { data: existing, error: readError } = await supabase
    .from("anamnese_submissions")
    .select("status, patient_id, matched_patient_id, vorname, nachname, signiert_am, signed_pdf_path")
    .eq("id", submissionId)
    .maybeSingle();
  if (readError) {
    // A transient database error must be retried, not acknowledged as processed.
    return NextResponse.json({ error: "Submission lookup failed" }, { status: 503 });
  }
  if (!existing) {
    return NextResponse.json({ received: true });
  }
  if (hasCompletedPatientSignature(existing)) {
    return NextResponse.json({ received: true });
  }

  try {
    const signedPdf = await downloadSignedPdf(documentId);
    const signedPath = `${submissionId}/Anamnesebogen-signiert.pdf`;

    const { error: uploadError } = await supabase.storage
      .from("anamnese-dokumente")
      .upload(signedPath, signedPdf, {
        contentType: "application/pdf",
        upsert: true,
      });
    if (uploadError) {
      throw new Error(`Storage: ${uploadError.message}`);
    }

    const { error: completionError } = await supabase
      .from("anamnese_submissions")
      .update({
        status: "signiert",
        signed_pdf_path: signedPath,
        signiert_am: payload.completedAt ?? new Date().toISOString(),
      })
      .eq("id", submissionId);
    if (completionError) throw new Error(completionError.message);

    await syncSignedAnamnesisToPatientDocuments(supabase, {
      id: submissionId,
      patient_id: existing.patient_id,
      matched_patient_id: existing.matched_patient_id,
      vorname: existing.vorname,
      nachname: existing.nachname,
      signiert_am: payload.completedAt ?? existing.signiert_am ?? new Date().toISOString(),
    });

    // Signiertes PDF in Ivoris-Karteikarte hochladen
    try {
      const syncResult = await syncAnimaSignSubmission(submissionId, {
        db: supabase,
        stages: ["document"],
        stageOverrides: {
          document: {
            attemptNo: 0,
            retryCountOnFailure: 0,
          },
        },
      });
      console.log("[IVORIS] webhook document sync result:", syncResult);
      if (syncResult.document === "error") {
        const errorText =
          syncResult.errors.join(" | ").slice(0, 1000) ||
          "Initialer Ivoris-Dokumentsync fehlgeschlagen";
        if (!isAnimaSignIdentityHold(errorText)) {
          await supabase
            .from("anamnese_submissions")
            .update({
              ivoris_sync_error: errorText,
              ivoris_doc_retry_count: 0,
              ivoris_doc_next_retry_at: scheduleFastRetryAt(),
              ivoris_doc_failed_permanently: false,
            })
            .eq("id", submissionId);
        }
      }
    } catch (ivorisErr) {
      console.error("[IVORIS] PDF-Upload fehlgeschlagen (nicht-blockierend):", ivorisErr);
      const errorText = ivorisErr instanceof Error ? ivorisErr.message : String(ivorisErr);
      if (!isAnimaSignIdentityHold(errorText)) {
        await supabase
          .from("anamnese_submissions")
          .update({
            ivoris_sync_error: errorText,
            ivoris_doc_retry_count: 0,
            ivoris_doc_next_retry_at: scheduleFastRetryAt(),
            ivoris_doc_failed_permanently: false,
          })
          .eq("id", submissionId);
      }
    }

    return NextResponse.json({ received: true });
  } catch (error) {
    const storedReason = documensoFailureForStorage("document/download", error);
    await recordDocumensoServiceError({
      operation: "document/download",
      error,
      db: supabase,
    });
    // 500 -> Documenso stellt erneut zu.
    await supabase
      .from("anamnese_submissions")
      .update({ fehler_text: `Webhook-Download: ${storedReason}` })
      .eq("id", submissionId);
    return NextResponse.json({ error: "Signiertes Dokument konnte nicht geladen werden" }, { status: 500 });
  }
}
