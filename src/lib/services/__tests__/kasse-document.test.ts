import assert from "node:assert/strict";
import test from "node:test";
import {
  PRAXIS_STAMMDATEN,
  buildReceiptPdfHref,
  buildReceiptPreviewHref,
  canRenderPatientReceipt,
  canRenderPaymentRequest,
  formatReceiptIban,
  getReceiptAmountNote,
  getReceiptBookingLabel,
  getReceiptFilename,
  resolveReceiptDocumentType,
  type KassenBelegData,
} from "../../kasse-receipt";
import { defaultPraxisBank } from "../../animapay";

function beleg(overrides: Partial<KassenBelegData> = {}): KassenBelegData {
  return {
    id: "kasse-123",
    patient_id: "patient-123",
    betrag: 295,
    buchungstyp: "einnahme",
    zahlart: "qr_ueberweisung",
    transfer_stage: "payment_information_issued",
    kassen_datum: "2026-11-30",
    created_at: "2026-11-30T12:00:00.000Z",
    transaktion_id: null,
    zweck: "Behandlung 00005579 Beispiel",
    notiz: null,
    quartal_jahr: null,
    quartal_nummer: null,
    beleg_nr: null,
    patients: {
      vorname: "Mila",
      nachname: "Beispiel",
      ivoris_nummer: "00005579",
    },
    ...overrides,
  };
}

test("offene QR- und normale Überweisungen werden nur als Zahlungsinformation ausgegeben", () => {
  for (const zahlart of ["qr_ueberweisung", "ueberweisung"]) {
    const offen = beleg({ zahlart });
    assert.equal(canRenderPaymentRequest(offen), true);
    assert.equal(canRenderPatientReceipt(offen), false);
    assert.equal(resolveReceiptDocumentType(offen, "receipt"), "payment_request");
    assert.equal(getReceiptFilename(offen, "patient", "payment_request"), "Zahlungsinformation-kasse-123.pdf");
  }
});

test("Zahlungsinformation behauptet keine Überweisung, angekündigte Überweisung bleibt getrennt", () => {
  const information = beleg({ transfer_stage: "payment_information_issued" });
  assert.equal(getReceiptBookingLabel(information, "payment_request"), "Zahlungsinformation ausgegeben");
  assert.match(getReceiptAmountNote(information, "payment_request"), /noch keine Überweisung gemeldet/);

  const announced = beleg({
    zahlart: "ueberweisung",
    transfer_stage: "transfer_announced",
  });
  assert.equal(getReceiptBookingLabel(announced, "payment_request"), "Überweisung bereits veranlasst");
  assert.match(getReceiptAmountNote(announced, "payment_request"), /als bereits veranlasst erfasst/);
});

test("bestätigte Überweisungen und unmittelbare Zahlarten ergeben eine Patientenquittung", () => {
  const eingegangen = beleg({ transaktion_id: "bank-456" });
  assert.equal(canRenderPatientReceipt(eingegangen), true);
  assert.equal(canRenderPaymentRequest(eingegangen), false);
  assert.equal(resolveReceiptDocumentType(eingegangen, "payment_request"), "receipt");

  for (const zahlart of ["bar", "girocard", "kreditkarte", "guthaben"]) {
    assert.equal(canRenderPatientReceipt(beleg({ zahlart })), true);
  }
});

test("Links tragen Dokumentart und Patientenkopie bis zur PDF-Erzeugung", () => {
  assert.equal(
    buildReceiptPreviewHref("kasse-123", {
      variant: "patient",
      documentType: "payment_request",
      returnTo: "/kasse",
    }),
    "/kasse/beleg/kasse-123/print?variant=patient&returnTo=%2Fkasse&document=payment_request"
  );
  assert.equal(
    buildReceiptPdfHref("kasse-123", {
      variant: "patient",
      documentType: "payment_request",
      disposition: "inline",
    }),
    "/api/kasse/beleg/kasse-123/pdf?variant=patient&disposition=inline&document=payment_request"
  );
});

test("PDF und GiroCode verwenden ausschließlich die echte Praxisbankverbindung", () => {
  assert.equal(PRAXIS_STAMMDATEN.iban, "DE03860555921090118941");
  assert.equal(PRAXIS_STAMMDATEN.bic, "WELADE8LXXX");
  assert.equal(PRAXIS_STAMMDATEN.kontoinhaber, "Dr. Maria Elena Schubert");
  assert.equal(formatReceiptIban(PRAXIS_STAMMDATEN.iban), "DE03 8605 5592 1090 1189 41");
  assert.equal(defaultPraxisBank.iban, "DE03 8605 5592 1090 1189 41");
  assert.equal(defaultPraxisBank.bic, "WELADE8LXXX");
});
