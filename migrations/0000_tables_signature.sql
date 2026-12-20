CREATE TABLE "cles_signature" (
	"id" text PRIMARY KEY NOT NULL,
	"certificat_pem" text NOT NULL,
	"empreinte" text NOT NULL,
	"algorithme" text NOT NULL,
	"actif" boolean DEFAULT true NOT NULL,
	"cree_le" timestamp with time zone DEFAULT now() NOT NULL,
	"revoque_le" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "codes_signature" (
	"id" text PRIMARY KEY NOT NULL,
	"enveloppe_id" text NOT NULL,
	"hash" text NOT NULL,
	"expire_le" timestamp with time zone NOT NULL,
	"essais" integer DEFAULT 0 NOT NULL,
	"valide_le" timestamp with time zone,
	"cree_le" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "enveloppes" (
	"id" text PRIMARY KEY NOT NULL,
	"document_id" text NOT NULL,
	"compte_id" text NOT NULL,
	"fournisseur" text DEFAULT 'interne' NOT NULL,
	"statut" text DEFAULT 'envoyee' NOT NULL,
	"message" text DEFAULT '' NOT NULL,
	"signataire_nom" text NOT NULL,
	"signataire_email" text NOT NULL,
	"jeton_hash" text NOT NULL,
	"expire_le" timestamp with time zone NOT NULL,
	"champs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"fichier_orig_sha" text NOT NULL,
	"hash_orig" text NOT NULL,
	"fichier_signe_sha" text,
	"hash_signed" text,
	"fichier_certificat_sha" text,
	"fichier_zip_sha" text,
	"seal" text,
	"cle_id" text,
	"preuve_id" text,
	"lecture_complete_le" timestamp with time zone,
	"ouvert_le" timestamp with time zone,
	"signe_le" timestamp with time zone,
	"cree_le" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "evenements_preuve" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"enveloppe_id" text NOT NULL,
	"n" integer NOT NULL,
	"type" text NOT NULL,
	"le" timestamp with time zone DEFAULT now() NOT NULL,
	"ip" text,
	"appareil" text,
	"os" text,
	"navigateur" text,
	"details" jsonb,
	"precedent" text NOT NULL,
	"empreinte" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions_signature" (
	"id" text PRIMARY KEY NOT NULL,
	"enveloppe_id" text NOT NULL,
	"expire_le" timestamp with time zone NOT NULL,
	"cree_le" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ancrages_journal" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"le" timestamp with time zone DEFAULT now() NOT NULL,
	"tete" text NOT NULL,
	"nombre_entrees" integer NOT NULL,
	"fichier_sha" text,
	"email_activite_id" text,
	"signature" text NOT NULL,
	"cle_journal_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "codes_sms" (
	"id" text PRIMARY KEY NOT NULL,
	"signataire_id" text NOT NULL,
	"numero" text NOT NULL,
	"hash" text NOT NULL,
	"expire_le" timestamp with time zone NOT NULL,
	"essais" integer DEFAULT 0 NOT NULL,
	"valide_le" timestamp with time zone,
	"fournisseur" text NOT NULL,
	"erreur" text,
	"cree_le" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "jetons_dessin" (
	"id" text PRIMARY KEY NOT NULL,
	"enveloppe_id" text NOT NULL,
	"signataire_id" text NOT NULL,
	"hash" text NOT NULL,
	"expire_le" timestamp with time zone NOT NULL,
	"utilise_le" timestamp with time zone,
	"cree_le" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "signataires" (
	"id" text PRIMARY KEY NOT NULL,
	"enveloppe_id" text NOT NULL,
	"type" text NOT NULL,
	"prenom" text NOT NULL,
	"nom" text NOT NULL,
	"societe" text,
	"fonction" text,
	"role" text,
	"email" text NOT NULL,
	"telephone" text,
	"qualite" text,
	"ordre" integer,
	"obligatoire" boolean DEFAULT true NOT NULL,
	"statut" text DEFAULT 'en_attente' NOT NULL,
	"jeton_hash" text NOT NULL,
	"expire_le" timestamp with time zone NOT NULL,
	"ouvert_le" timestamp with time zone,
	"lecture_complete_le" timestamp with time zone,
	"signe_le" timestamp with time zone,
	"refuse_le" timestamp with time zone,
	"motif_refus" text,
	"commentaire_refus" text,
	"image_signature_sha" text,
	"certificat_pem" text,
	"certificat_empreinte" text,
	"hash_signature" text,
	"cree_le" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "verifications_integrite" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"le" timestamp with time zone DEFAULT now() NOT NULL,
	"enveloppes_verifiees" integer NOT NULL,
	"ecarts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"ok" boolean NOT NULL
);
--> statement-breakpoint
CREATE TABLE "versions_documents" (
	"id" text PRIMARY KEY NOT NULL,
	"document_id" text NOT NULL,
	"version" integer NOT NULL,
	"version_precedente" text,
	"fichier_sha" text NOT NULL,
	"motif" text,
	"cree_le" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "elements" (
	"collection" text NOT NULL,
	"id" text NOT NULL,
	"data" jsonb NOT NULL,
	"horloges" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"modifie_le" timestamp with time zone DEFAULT now() NOT NULL,
	"supprime_le" timestamp with time zone,
	CONSTRAINT "elements_collection_id_pk" PRIMARY KEY("collection","id")
);
--> statement-breakpoint
CREATE TABLE "fichiers" (
	"sha256" text PRIMARY KEY NOT NULL,
	"nom" text NOT NULL,
	"type" text NOT NULL,
	"taille" integer NOT NULL,
	"pages" integer,
	"versions" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"cree_le" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "limites_debit" (
	"cle" text PRIMARY KEY NOT NULL,
	"compte" integer DEFAULT 0 NOT NULL,
	"fenetre_debut" timestamp with time zone NOT NULL,
	"bloque_jusqua" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "enveloppes_document_id_index" ON "enveloppes" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "enveloppes_statut_index" ON "enveloppes" USING btree ("statut");--> statement-breakpoint
CREATE INDEX "enveloppes_jeton_hash_index" ON "enveloppes" USING btree ("jeton_hash");--> statement-breakpoint
CREATE INDEX "evenements_preuve_enveloppe_id_n_index" ON "evenements_preuve" USING btree ("enveloppe_id","n");--> statement-breakpoint
CREATE INDEX "jetons_dessin_hash_index" ON "jetons_dessin" USING btree ("hash");--> statement-breakpoint
CREATE INDEX "signataires_enveloppe_id_index" ON "signataires" USING btree ("enveloppe_id");--> statement-breakpoint
CREATE INDEX "signataires_jeton_hash_index" ON "signataires" USING btree ("jeton_hash");--> statement-breakpoint
CREATE INDEX "elements_collection_index" ON "elements" USING btree ("collection");