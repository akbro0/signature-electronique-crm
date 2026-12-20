-- Tables de preuve en AJOUT SEUL : evenements_preuve, ancrages_journal, versions_documents.
-- 1) Déclencheur : tout UPDATE lève une exception ; tout DELETE aussi, sauf dans une transaction où le réglage
--    signature.purge_preuve vaut 'conservation_echue' (fin de conservation légale, nettoyage des tests) ; TRUNCATE refusé.
-- 2) Privilèges : UPDATE, DELETE et TRUNCATE révoqués pour le rôle applicatif (current_user) lorsqu'il n'est pas
--    propriétaire des tables (un propriétaire peut toujours se les réattribuer : le déclencheur reste la vraie garde).
CREATE OR REPLACE FUNCTION signature_preuve_ajout_seul() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Signature : la table % est en ajout seul (UPDATE refusé)', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'Signature : la table % est en ajout seul (TRUNCATE refusé)', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF current_setting('signature.purge_preuve', true) IS DISTINCT FROM 'conservation_echue' THEN
    RAISE EXCEPTION 'Signature : la table % est en ajout seul (DELETE refusé hors fin de conservation)', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN OLD;
END
$$;
--> statement-breakpoint
CREATE TRIGGER evenements_preuve_ajout_seul BEFORE UPDATE OR DELETE ON "evenements_preuve" FOR EACH ROW EXECUTE FUNCTION signature_preuve_ajout_seul();
--> statement-breakpoint
CREATE TRIGGER evenements_preuve_sans_truncate BEFORE TRUNCATE ON "evenements_preuve" FOR EACH STATEMENT EXECUTE FUNCTION signature_preuve_ajout_seul();
--> statement-breakpoint
CREATE TRIGGER ancrages_journal_ajout_seul BEFORE UPDATE OR DELETE ON "ancrages_journal" FOR EACH ROW EXECUTE FUNCTION signature_preuve_ajout_seul();
--> statement-breakpoint
CREATE TRIGGER ancrages_journal_sans_truncate BEFORE TRUNCATE ON "ancrages_journal" FOR EACH STATEMENT EXECUTE FUNCTION signature_preuve_ajout_seul();
--> statement-breakpoint
CREATE TRIGGER versions_documents_ajout_seul BEFORE UPDATE OR DELETE ON "versions_documents" FOR EACH ROW EXECUTE FUNCTION signature_preuve_ajout_seul();
--> statement-breakpoint
CREATE TRIGGER versions_documents_sans_truncate BEFORE TRUNCATE ON "versions_documents" FOR EACH STATEMENT EXECUTE FUNCTION signature_preuve_ajout_seul();
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['evenements_preuve', 'ancrages_journal', 'versions_documents'] LOOP
    IF (SELECT tableowner FROM pg_tables WHERE schemaname = current_schema() AND tablename = t) IS DISTINCT FROM current_user THEN
      EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON %I FROM %I', t, current_user);
    END IF;
  END LOOP;
END
$$;
