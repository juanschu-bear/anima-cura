import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("Migration 110 trennt Zahlungsinformation und bereits veranlasste Überweisung dauerhaft", async () => {
  const db = new PGlite();
  await db.exec(`
    CREATE SCHEMA abrechnung;
    CREATE TABLE patients(id uuid PRIMARY KEY);
    CREATE TABLE abrechnung.active_patient_invoice_documents(id uuid PRIMARY KEY);
    CREATE TABLE kassen_zahlungen(
      id uuid PRIMARY KEY,
      buchungstyp text NOT NULL,
      zahlart text NOT NULL
    );
    INSERT INTO kassen_zahlungen(id,buchungstyp,zahlart) VALUES
      ('00000000-0000-0000-0000-000000000001','einnahme','qr_ueberweisung'),
      ('00000000-0000-0000-0000-000000000002','einnahme','ueberweisung'),
      ('00000000-0000-0000-0000-000000000003','einnahme','bar');
  `);

  const migration = await readFile(
    new URL("../../../../supabase/migrations/110_kasse_transfer_stage.sql", import.meta.url),
    "utf8"
  );
  await db.exec(migration);

  const result = await db.query<{ zahlart: string; transfer_stage: string | null }>(
    "SELECT zahlart,transfer_stage FROM kassen_zahlungen ORDER BY zahlart"
  );
  assert.deepEqual(result.rows, [
    { zahlart: "bar", transfer_stage: null },
    { zahlart: "qr_ueberweisung", transfer_stage: "payment_information_issued" },
    { zahlart: "ueberweisung", transfer_stage: "transfer_announced" },
  ]);

  await assert.rejects(
    () => db.exec("UPDATE kassen_zahlungen SET transfer_stage='transfer_announced' WHERE zahlart='bar'"),
    /kassen_zahlungen_transfer_stage_check/
  );
  await db.exec("UPDATE kassen_zahlungen SET transfer_stage='payment_information_issued' WHERE zahlart='ueberweisung'");
  const updated = await db.query<{ transfer_stage: string }>(
    "SELECT transfer_stage FROM kassen_zahlungen WHERE zahlart='ueberweisung'"
  );
  assert.equal(updated.rows[0].transfer_stage, "payment_information_issued");

  await db.close();
});
