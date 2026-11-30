-- 110_kasse_transfer_stage.sql | Zielprojekt: Anima Cura | Projekt-ID: zymqxzhjbcxzhzvjqvbv
DO $$ BEGIN
  IF to_regclass('public.patients') IS NULL
    OR to_regclass('public.kassen_zahlungen') IS NULL
    OR to_regclass('abrechnung.active_patient_invoice_documents') IS NULL
    OR to_regclass('public.animaline_connections') IS NOT NULL THEN
    RAISE EXCEPTION 'Falsches Projekt: Anima Cura (zymqxzhjbcxzhzvjqvbv) erforderlich.';
  END IF;
END $$;

BEGIN;

ALTER TABLE public.kassen_zahlungen
  ADD COLUMN IF NOT EXISTS transfer_stage text;

UPDATE public.kassen_zahlungen
SET transfer_stage = CASE
  WHEN zahlart = 'qr_ueberweisung' THEN 'payment_information_issued'
  WHEN zahlart = 'ueberweisung' THEN 'transfer_announced'
END
WHERE buchungstyp = 'einnahme'
  AND zahlart IN ('qr_ueberweisung', 'ueberweisung')
  AND transfer_stage IS NULL;

ALTER TABLE public.kassen_zahlungen
  DROP CONSTRAINT IF EXISTS kassen_zahlungen_transfer_stage_check;

ALTER TABLE public.kassen_zahlungen
  ADD CONSTRAINT kassen_zahlungen_transfer_stage_check
  CHECK (
    (
      buchungstyp = 'einnahme'
      AND zahlart IN ('qr_ueberweisung', 'ueberweisung')
      AND transfer_stage IN ('payment_information_issued', 'transfer_announced')
    )
    OR
    (
      NOT (buchungstyp = 'einnahme' AND zahlart IN ('qr_ueberweisung', 'ueberweisung'))
      AND transfer_stage IS NULL
    )
  );

COMMENT ON COLUMN public.kassen_zahlungen.transfer_stage IS
  'payment_information_issued: Zahlungsdaten ausgegeben, noch keine Überweisung behauptet; transfer_announced: Patient meldet die Überweisung als bereits veranlasst.';

COMMIT;

SELECT '110_kasse_transfer_stage.sql' AS dateiname, 'eingespielt' AS status;
