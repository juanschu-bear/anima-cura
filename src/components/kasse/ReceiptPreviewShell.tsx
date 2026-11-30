"use client";

import Link from "next/link";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Download, Eye, Printer, X } from "lucide-react";
import {
  buildReceiptPdfHref,
  buildReceiptPreviewHref,
  type ReceiptDocumentType,
  type ReceiptFormat,
  type ReceiptVariant,
} from "@/lib/kasse-receipt";
import { t } from "@/lib/i18n";

export default function ReceiptPreviewShell({
  belegId,
  variant,
  format,
  documentType,
  returnTo,
  allowPatientCopy,
  autoPrint,
  pendingHinweis,
}: {
  belegId: string;
  variant: ReceiptVariant;
  format: ReceiptFormat;
  documentType: ReceiptDocumentType;
  returnTo: string | null;
  allowPatientCopy: boolean;
  autoPrint: boolean;
  pendingHinweis: string | null;
}) {
  const router = useRouter();
  const title = documentType === "payment_request"
    ? t("kasse.document.previewPayment", "de")
    : variant === "patient"
      ? t("kasse.document.previewReceipt", "de")
      : t("kasse.document.previewPractice", "de");

  useEffect(() => {
    if (!autoPrint) return;
    const handle = window.setTimeout(() => window.print(), 140);
    return () => window.clearTimeout(handle);
  }, [autoPrint]);

  const closeReceipt = () => {
    const fallback = returnTo || "/kasse";
    if (typeof window !== "undefined" && window.opener && !window.opener.closed) {
      window.close();
      window.setTimeout(() => router.push(fallback), 160);
      return;
    }
    if (typeof window !== "undefined" && window.history.length > 1) {
      router.back();
      return;
    }
    router.push(fallback);
  };

  return (
    <div className="print:hidden">
      <div className="sticky top-0 z-20 border-b border-[#7aa6ff]/20 bg-[radial-gradient(circle_at_top_left,rgba(99,146,255,0.28),transparent_28%),linear-gradient(135deg,#0f1b2d_0%,#122640_56%,#173d66_100%)] px-4 py-3 text-[#f3efe7] shadow-[0_12px_36px_rgba(10,20,34,0.28)] backdrop-blur">
        <div className="mx-auto flex max-w-[1360px] flex-wrap items-center gap-3">
          <b className="mr-2 text-sm font-semibold">{title}</b>
          {documentType === "payment_request" ? (
            <span className="rounded-full bg-[#dfeaff] px-4 py-2 text-sm font-semibold text-[#17345b] shadow-[0_8px_24px_rgba(126,170,255,0.22)]">
              {t("kasse.document.patientCopy", "de")}
            </span>
          ) : (
            <>
              <span className="text-xs uppercase tracking-[0.18em] text-[#c5d5f1]">Exemplar</span>
              <Link
                href={buildReceiptPreviewHref(belegId, { variant: "praxis", format, returnTo, documentType })}
                className={`rounded-full px-4 py-2 text-sm transition ${
                  variant === "praxis"
                    ? "bg-[#dfeaff] font-semibold text-[#17345b] shadow-[0_8px_24px_rgba(126,170,255,0.22)]"
                    : "border border-white/12 bg-[#09111c]/28 text-[#f3efe7] hover:bg-white/12"
                }`}
              >
                Praxisexemplar
              </Link>
              {allowPatientCopy ? (
                <Link
                  href={buildReceiptPreviewHref(belegId, { variant: "patient", format, returnTo, documentType })}
                  className={`rounded-full px-4 py-2 text-sm transition ${
                    variant === "patient"
                      ? "bg-[#dfeaff] font-semibold text-[#17345b] shadow-[0_8px_24px_rgba(126,170,255,0.22)]"
                      : "border border-white/12 bg-[#09111c]/28 text-[#f3efe7] hover:bg-white/12"
                  }`}
                >
                  Patientenkopie
                </Link>
              ) : (
                <span className="rounded-full border border-[#f2b544]/40 bg-[#f2b544]/10 px-4 py-2 text-sm font-medium text-[#f6d082]">
                  Patientenkopie erst nach echtem Geldeingang
                </span>
              )}
            </>
          )}

          <span className="ml-2 text-xs uppercase tracking-[0.18em] text-[#c5d5f1]">Format</span>
          <Link
            href={buildReceiptPreviewHref(belegId, { variant, format: "a4", returnTo, documentType })}
            className={`rounded-full px-4 py-2 text-sm transition ${
              format === "a4"
                ? "bg-[#f3efe7] font-semibold text-[#10222a]"
                : "border border-white/12 bg-[#09111c]/28 text-[#f3efe7] hover:bg-white/12"
            }`}
          >
            A4
          </Link>
          <Link
            href={buildReceiptPreviewHref(belegId, { variant, format: "a5", returnTo, documentType })}
            className={`rounded-full px-4 py-2 text-sm transition ${
              format === "a5"
                ? "bg-[#f3efe7] font-semibold text-[#10222a]"
                : "border border-white/12 bg-[#09111c]/28 text-[#f3efe7] hover:bg-white/12"
            }`}
          >
            A5
          </Link>

          <div className="ml-auto flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={closeReceipt}
              className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-4 py-2 text-sm font-semibold text-white transition hover:bg-white/16"
            >
              <X size={16} />
              Schließen
            </button>
            <a
              href={buildReceiptPdfHref(belegId, { variant, format, disposition: "inline", documentType })}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 rounded-full border border-[#9ebcff]/35 bg-[#dfeaff] px-4 py-2 text-sm font-semibold text-[#17345b] transition hover:brightness-105"
            >
              <Eye size={16} />
              PDF ansehen
            </a>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-2 rounded-full bg-[#f2b544] px-4 py-2 text-sm font-semibold text-[#10222a] transition hover:brightness-105"
            >
              <Printer size={16} />
              Drucken
            </button>
            <a
              href={buildReceiptPdfHref(belegId, { variant, format, documentType })}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 rounded-full bg-[#f3efe7] px-4 py-2 text-sm font-semibold text-[#10222a] transition hover:brightness-105"
            >
              <Download size={16} />
              Als PDF sichern
            </a>
          </div>
        </div>
        {pendingHinweis ? (
          <div className="mx-auto mt-3 max-w-[1360px] rounded-[14px] border border-[#f2b544]/35 bg-[#f2b544]/10 px-4 py-3 text-sm text-[#f8d489]">
            {pendingHinweis}
          </div>
        ) : null}
      </div>
    </div>
  );
}
