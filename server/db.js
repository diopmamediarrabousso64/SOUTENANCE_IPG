'use strict';
// Couche base de données : PostgreSQL via node-postgres (pg).
// Toutes les fonctions sont async/await.
const { Pool } = require('pg');
const path = require('node:path');
const fs = require('node:fs');

const DATA_DIR = path.join(__dirname, '..', 'data');
fs.mkdirSync(path.join(DATA_DIR, 'uploads'), { recursive: true });

const pool = new Pool({
  connectionString: process.env.DATABASE_URL || 'postgres://medicare:medicare_secret@localhost:5432/medicare',
  max: 10,
});

// Convertit les placeholders SQLite (?) en PostgreSQL ($1, $2, ...)
function pgify(sql) {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
}

// Requête multiple → tableau de lignes
async function q(sql, ...params) {
  const { rows } = await pool.query(pgify(sql), params);
  return rows;
}

// Requête unique → première ligne ou undefined
async function one(sql, ...params) {
  const { rows } = await pool.query(pgify(sql), params);
  return rows[0];
}

// Requête d'écriture → { lastInsertRowid, changes }
async function run(sql, ...params) {
  const res = await pool.query(pgify(sql), params);
  return {
    lastInsertRowid: res.rows[0]?.id ?? null,
    changes: res.rowCount,
  };
}

// Transaction : fn reçoit un client pg et doit retourner une valeur
async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

// Helpers transactionnels (utilisent un client dédié)
async function txq(client, sql, ...params) {
  const { rows } = await client.query(pgify(sql), params);
  return rows;
}
async function txone(client, sql, ...params) {
  const { rows } = await client.query(pgify(sql), params);
  return rows[0];
}
async function txrun(client, sql, ...params) {
  const res = await client.query(pgify(sql), params);
  return {
    lastInsertRowid: res.rows[0]?.id ?? null,
    changes: res.rowCount,
  };
}

// Initialise le schéma (idempotent)
async function initSchema() {
  await pool.query(SCHEMA);
  // Migration : colonnes potentiellement absentes sur une base existante
  const cols = await pool.query(`
    SELECT column_name FROM information_schema.columns
    WHERE table_name = 'rendez_vous' AND column_name = 'typerdv'
  `);
  if (cols.rows.length === 0) {
    await pool.query(`
      ALTER TABLE rendez_vous
      ADD COLUMN IF NOT EXISTS "typeRdv" TEXT NOT NULL DEFAULT 'consultation'
      CHECK ("typeRdv" IN ('consultation','teleconsultation'))
    `);
  }
  // Fonctionnalités secondaires (hospitalisations, lits, analyses, stock) : schéma, permissions, données de démonstration.
  await require('./secondaires/schema').migrate(pool);
  // Dossier médical enrichi (contact, allergies qualifiées, constantes vitales)
  await require('./dossier/schema').migrate(pool);
}

// Schéma PostgreSQL (adapté du schéma SQLite original)
// Note : BOOLEAN remplace INTEGER 0/1, SERIAL remplace AUTOINCREMENT,
// TEXT[] CHECK remplace les CHECK SQLite, RETURNING id pour lastInsertRowid.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS role (
  "idRole" SERIAL PRIMARY KEY,
  nom TEXT NOT NULL UNIQUE,
  description TEXT
);
CREATE TABLE IF NOT EXISTS permission (
  "idPermission" SERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  description TEXT
);
CREATE TABLE IF NOT EXISTS role_permission (
  "idRole" INTEGER NOT NULL REFERENCES role("idRole") ON DELETE CASCADE,
  "idPermission" INTEGER NOT NULL REFERENCES permission("idPermission") ON DELETE CASCADE,
  PRIMARY KEY ("idRole", "idPermission")
);
CREATE TABLE IF NOT EXISTS utilisateur (
  "idUtilisateur" SERIAL PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('Patient','Medecin','Infirmier','Pharmacien','Administrateur','Comptable')),
  nom TEXT NOT NULL,
  prenom TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  "motDePasse" TEXT NOT NULL,
  telephone TEXT,
  actif BOOLEAN NOT NULL DEFAULT TRUE,
  "idRole" INTEGER NOT NULL REFERENCES role("idRole")
);
CREATE TABLE IF NOT EXISTS patient (
  "idUtilisateur" INTEGER PRIMARY KEY REFERENCES utilisateur("idUtilisateur") ON DELETE CASCADE,
  "dateNaissance" TEXT,
  sexe TEXT,
  adresse TEXT,
  "numeroSecu" TEXT
);
CREATE TABLE IF NOT EXISTS medecin (
  "idUtilisateur" INTEGER PRIMARY KEY REFERENCES utilisateur("idUtilisateur") ON DELETE CASCADE,
  specialite TEXT,
  "numeroOrdre" TEXT
);
CREATE TABLE IF NOT EXISTS infirmier (
  "idUtilisateur" INTEGER PRIMARY KEY REFERENCES utilisateur("idUtilisateur") ON DELETE CASCADE,
  matricule TEXT,
  service TEXT
);
CREATE TABLE IF NOT EXISTS pharmacien (
  "idUtilisateur" INTEGER PRIMARY KEY REFERENCES utilisateur("idUtilisateur") ON DELETE CASCADE,
  "numeroLicence" TEXT
);
CREATE TABLE IF NOT EXISTS dossier_medical (
  "idDossier" SERIAL PRIMARY KEY,
  "idPatient" INTEGER NOT NULL UNIQUE REFERENCES patient("idUtilisateur") ON DELETE CASCADE,
  "dateCreation" TEXT NOT NULL,
  "groupeSanguin" TEXT,
  "dateMiseAJour" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS allergie (
  "idAllergie" SERIAL PRIMARY KEY,
  "idDossier" INTEGER NOT NULL REFERENCES dossier_medical("idDossier") ON DELETE CASCADE,
  substance TEXT NOT NULL,
  reaction TEXT,
  gravite TEXT
);
CREATE TABLE IF NOT EXISTS antecedent (
  "idAntecedent" SERIAL PRIMARY KEY,
  "idDossier" INTEGER NOT NULL REFERENCES dossier_medical("idDossier") ON DELETE CASCADE,
  type TEXT,
  description TEXT NOT NULL,
  date TEXT
);
CREATE TABLE IF NOT EXISTS rendez_vous (
  "idRdv" SERIAL PRIMARY KEY,
  "idPatient" INTEGER NOT NULL REFERENCES patient("idUtilisateur"),
  "idMedecin" INTEGER NOT NULL REFERENCES medecin("idUtilisateur"),
  "idInfirmier" INTEGER REFERENCES infirmier("idUtilisateur"),
  "dateHeure" TEXT NOT NULL,
  duree INTEGER NOT NULL DEFAULT 30,
  motif TEXT,
  statut TEXT NOT NULL DEFAULT 'planifie',
  "rappelEnvoye" BOOLEAN NOT NULL DEFAULT FALSE,
  "typeRdv" TEXT NOT NULL DEFAULT 'consultation' CHECK ("typeRdv" IN ('consultation','teleconsultation'))
);
CREATE TABLE IF NOT EXISTS consultation (
  "idConsultation" SERIAL PRIMARY KEY,
  "idRdv" INTEGER UNIQUE REFERENCES rendez_vous("idRdv"),
  "idMedecin" INTEGER NOT NULL REFERENCES medecin("idUtilisateur"),
  "idDossier" INTEGER NOT NULL REFERENCES dossier_medical("idDossier"),
  "dateHeure" TEXT NOT NULL,
  motif TEXT,
  diagnostic TEXT,
  notes TEXT,
  "compteRendu" TEXT
);
CREATE TABLE IF NOT EXISTS teleconsultation (
  "idConsultation" INTEGER PRIMARY KEY REFERENCES consultation("idConsultation") ON DELETE CASCADE,
  "lienSession" TEXT NOT NULL,
  "dateDebut" TEXT,
  "dateFin" TEXT,
  statut TEXT NOT NULL DEFAULT 'en_cours'
);
CREATE TABLE IF NOT EXISTS tele_messages (
  "idMessage" SERIAL PRIMARY KEY,
  "idConsultation" INTEGER NOT NULL REFERENCES teleconsultation("idConsultation") ON DELETE CASCADE,
  "idAuteur" INTEGER NOT NULL REFERENCES utilisateur("idUtilisateur"),
  contenu TEXT NOT NULL,
  "dateEnvoi" TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS document (
  "idDocument" SERIAL PRIMARY KEY,
  "idConsultation" INTEGER NOT NULL REFERENCES teleconsultation("idConsultation") ON DELETE CASCADE,
  nom TEXT NOT NULL,
  type TEXT,
  chemin TEXT NOT NULL,
  "dateAjout" TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS medicament (
  "idMedicament" SERIAL PRIMARY KEY,
  nom TEXT NOT NULL,
  dci TEXT,
  forme TEXT,
  dosage TEXT,
  "prixUnitaire" REAL
);
CREATE TABLE IF NOT EXISTS prescription (
  "idPrescription" SERIAL PRIMARY KEY,
  "idConsultation" INTEGER NOT NULL REFERENCES consultation("idConsultation"),
  "idPharmacien" INTEGER REFERENCES pharmacien("idUtilisateur"),
  "dateCreation" TEXT NOT NULL,
  statut TEXT NOT NULL DEFAULT 'creee',
  instructions TEXT,
  "numeroOrdonnance" TEXT,
  "dateOrdonnance" TEXT
);
CREATE TABLE IF NOT EXISTS ligne_prescription (
  "idLigne" SERIAL PRIMARY KEY,
  "idPrescription" INTEGER NOT NULL REFERENCES prescription("idPrescription") ON DELETE CASCADE,
  "idMedicament" INTEGER NOT NULL REFERENCES medicament("idMedicament"),
  posologie TEXT,
  duree INTEGER,
  quantite INTEGER,
  "quantiteDelivree" INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS facture (
  "idFacture" SERIAL PRIMARY KEY,
  "idPatient" INTEGER NOT NULL REFERENCES patient("idUtilisateur"),
  "idComptable" INTEGER NOT NULL REFERENCES utilisateur("idUtilisateur"),
  numero TEXT NOT NULL UNIQUE,
  "dateEmission" TEXT NOT NULL,
  "dateEcheance" TEXT,
  "montantTotal" REAL NOT NULL DEFAULT 0,
  statut TEXT NOT NULL DEFAULT 'emise'
);
CREATE TABLE IF NOT EXISTS prestation (
  "idPrestation" SERIAL PRIMARY KEY,
  "idFacture" INTEGER REFERENCES facture("idFacture") ON DELETE SET NULL,
  libelle TEXT NOT NULL,
  type TEXT,
  tarif REAL NOT NULL,
  "datePrestation" TEXT
);
CREATE TABLE IF NOT EXISTS infirmier_consulte (
  "idInfirmier" INTEGER NOT NULL,
  "idDossier" INTEGER NOT NULL,
  "dateConsultation" TEXT NOT NULL
);
`;

module.exports = { pool, q, one, run, tx, txq, txone, txrun, initSchema, DATA_DIR };
