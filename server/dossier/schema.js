'use strict';
// Dossier médical enrichi : identité et personne à contacter, antécédents détaillés, allergies (type, statut, source),
// constantes vitales et mesures médicales. Tout est idempotent (base neuve comme base existante).
const { applyPermissions: grant } = require('../secondaires/schema');

const SCHEMA = `
-- 1.1 Informations générales : personne à contacter
ALTER TABLE patient ADD COLUMN IF NOT EXISTS "contactNom" TEXT;
ALTER TABLE patient ADD COLUMN IF NOT EXISTS "contactTelephone" TEXT;
ALTER TABLE patient ADD COLUMN IF NOT EXISTS "contactLien" TEXT;

-- 1.2 Antécédents : observation du médecin (la date de diagnostic est la colonne « date » existante)
ALTER TABLE antecedent ADD COLUMN IF NOT EXISTS observation TEXT;

-- 1.3 Allergies et intolérances : type, statut, source, date de déclaration + statut global du dossier
ALTER TABLE allergie ADD COLUMN IF NOT EXISTS type TEXT NOT NULL DEFAULT 'autre' CHECK (type IN ('medicamenteuse','alimentaire','autre'));
ALTER TABLE allergie ADD COLUMN IF NOT EXISTS statut TEXT NOT NULL DEFAULT 'confirmee' CHECK (statut IN ('confirmee','suspectee'));
ALTER TABLE allergie ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'medecin' CHECK (source IN ('patient','medecin','document'));
ALTER TABLE allergie ADD COLUMN IF NOT EXISTS "dateDeclaration" TEXT;
ALTER TABLE dossier_medical ADD COLUMN IF NOT EXISTS "statutAllergies" TEXT NOT NULL DEFAULT 'non_renseigne' CHECK ("statutAllergies" IN ('renseigne','aucune_connue','non_renseigne'));

-- 1.4 Constantes vitales et mesures médicales : une prise = une date, un auteur, un contexte, une ou plusieurs mesures
CREATE TABLE IF NOT EXISTS mesure_medicale (
  "idMesure" SERIAL PRIMARY KEY,
  "idDossier" INTEGER NOT NULL REFERENCES dossier_medical("idDossier") ON DELETE CASCADE,
  "idAuteur" INTEGER NOT NULL REFERENCES utilisateur("idUtilisateur"),
  "dateMesure" TEXT NOT NULL,
  contexte TEXT,
  temperature REAL,
  systolique INTEGER,
  diastolique INTEGER,
  "frequenceCardiaque" INTEGER,
  "frequenceRespiratoire" INTEGER,
  saturation INTEGER,
  poids REAL,
  taille REAL,
  CONSTRAINT ck_mesure_tension CHECK ((systolique IS NULL) = (diastolique IS NULL)),
  CONSTRAINT ck_mesure_non_vide CHECK (num_nonnulls(temperature, systolique, "frequenceCardiaque", "frequenceRespiratoire", saturation, poids, taille) > 0)
);
CREATE INDEX IF NOT EXISTS ix_mesure_dossier ON mesure_medicale("idDossier", "dateMesure");
`;

const PERMISSIONS = {
  'constante.consulter': 'Consulter les constantes vitales et mesures médicales (les siennes pour un patient)',
  'constante.saisir': 'Enregistrer des constantes vitales et mesures médicales',
};
const GRANTS = {
  Patient: ['constante.consulter'],
  Medecin: ['constante.consulter', 'constante.saisir'],
  Infirmier: ['constante.consulter', 'constante.saisir'],
};
const applyPermissions = (client) => grant(client, PERMISSIONS, GRANTS);

// Données de démonstration : contacts, allergies qualifiées, antécédents commentés, historique de mesures.
async function seedDemo(client) {
  const uid = async (email) => (await client.query('SELECT "idUtilisateur" AS id FROM utilisateur WHERE email=$1', [email])).rows[0]?.id;
  const ids = { p1: await uid('patient@medicare.pro'), p2: await uid('patient2@medicare.pro'), p3: await uid('patient3@medicare.pro'), p4: await uid('patient4@medicare.pro'),
    med1: await uid('medecin@medicare.pro'), med2: await uid('medecin2@medicare.pro'), inf: await uid('infirmier@medicare.pro') };
  if (Object.values(ids).some((v) => !v)) return false;
  const day = (n) => { const d = new Date(Date.now() + n * 86400000); return d.toISOString().slice(0, 10); };
  const at = (n, h = 9, m = 0) => { const d = new Date(Date.now() + n * 86400000); d.setHours(h, m, 0, 0); return d.toISOString(); };

  const contacts = [[ids.p1, 'Diop Mamadou', 'Conjoint', '+221 77 100 00 01'], [ids.p2, 'Mbaye Rokhaya', 'Épouse', '+221 77 100 00 02'], [ids.p3, 'Thiam Aïssatou', 'Mère', '+221 77 100 00 03'], [ids.p4, 'Cissé Ndeye', 'Fille', '+221 77 100 00 04']];
  for (const [id, nom, lien, tel] of contacts) await client.query('UPDATE patient SET "contactNom"=$2, "contactLien"=$3, "contactTelephone"=$4 WHERE "idUtilisateur"=$1 AND "contactNom" IS NULL', [id, nom, lien, tel]);

  const dossier = async (p) => (await client.query('SELECT "idDossier" AS id FROM dossier_medical WHERE "idPatient"=$1', [p])).rows[0].id;
  const [d1, d2, d3, d4] = [await dossier(ids.p1), await dossier(ids.p2), await dossier(ids.p3), await dossier(ids.p4)];
  const q = (sql, params) => client.query(sql, params);

  await q(`UPDATE allergie SET type='medicamenteuse', statut='confirmee', source='document', "dateDeclaration"=$2 WHERE "idDossier"=$1 AND substance='Pénicilline'`, [d1, day(-190)]);
  await q(`UPDATE allergie SET type='alimentaire', statut='confirmee', source='patient', "dateDeclaration"=$2 WHERE "idDossier"=$1 AND substance='Arachides'`, [d2, day(-180)]);
  if (!(await q(`SELECT 1 FROM allergie WHERE "idDossier"=$1 AND substance='Iode (produits de contraste)'`, [d4])).rowCount)
    await q(`INSERT INTO allergie("idDossier",substance,reaction,gravite,type,statut,source,"dateDeclaration") VALUES($1,'Iode (produits de contraste)','Prurit après injection','Légère','medicamenteuse','suspectee','patient',$2)`, [d4, day(-40)]);
  await q(`UPDATE dossier_medical SET "statutAllergies"='renseigne' WHERE "idDossier" IN ($1,$2,$3)`, [d1, d2, d4]);
  await q(`UPDATE dossier_medical SET "statutAllergies"='aucune_connue' WHERE "idDossier"=$1`, [d3]);

  await q(`UPDATE antecedent SET observation='Antécédent déclaré par la patiente, bien contrôlé sous traitement de secours.' WHERE "idDossier"=$1 AND description='Asthme léger' AND observation IS NULL`, [d1]);
  await q(`UPDATE antecedent SET observation='Intervention sans complication, compte rendu opératoire à joindre au dossier.' WHERE "idDossier"=$1 AND description='Appendicectomie' AND observation IS NULL`, [d2]);
  await q(`UPDATE antecedent SET observation='Hypertension équilibrée sous amlodipine, suivi cardiologique régulier.' WHERE "idDossier"=$1 AND description='Hypertension artérielle' AND observation IS NULL`, [d4]);
  if (!(await q(`SELECT 1 FROM antecedent WHERE "idDossier"=$1 AND type='Familial'`, [d4])).rowCount)
    await q(`INSERT INTO antecedent("idDossier",type,description,date,observation) VALUES($1,'Familial','Diabète de type 2 (père)','1998','Antécédent familial pertinent pour le suivi métabolique.')`, [d4]);
  if (!(await q(`SELECT 1 FROM antecedent WHERE "idDossier"=$1 AND type='Hospitalisation'`, [d1])).rowCount)
    await q(`INSERT INTO antecedent("idDossier",type,description,date,observation) VALUES($1,'Hospitalisation','Crise d''asthme aiguë','2019','Hospitalisation de 3 jours, sortie sous corticoïdes.')`, [d1]);

  const mesure = (d, auteur, n, ctx, v) => q(
    `INSERT INTO mesure_medicale("idDossier","idAuteur","dateMesure",contexte,temperature,systolique,diastolique,"frequenceCardiaque","frequenceRespiratoire",saturation,poids,taille)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [d, auteur, at(n, 9 + (Math.abs(n) % 6)), ctx, v.t ?? null, v.sys ?? null, v.dia ?? null, v.fc ?? null, v.fr ?? null, v.sat ?? null, v.kg ?? null, v.cm ?? null]);
  // Awa : suivi léger (asthme), poids en légère hausse
  for (const [n, c, v] of [[-175, 'Consultation', { t: 36.8, sys: 118, dia: 76, fc: 72, fr: 16, sat: 98, kg: 63.4, cm: 168 }], [-140, 'Consultation', { sys: 120, dia: 78, fc: 74, kg: 63.9 }], [-105, 'Domicile', { kg: 64.2 }],
    [-70, 'Consultation', { t: 37.0, sys: 116, dia: 74, fc: 70, fr: 15, sat: 99, kg: 64.8 }], [-35, 'Consultation', { sys: 119, dia: 77, fc: 76, sat: 98, kg: 65.1 }], [-14, 'Consultation', { t: 36.9, sys: 121, dia: 79, fc: 73, fr: 16, sat: 98, kg: 65.5 }]]) await mesure(d1, n === -105 ? ids.p1 : ids.med1, n, c, v);
  // Pape : hypertension en amélioration, perte de poids
  for (const [n, c, v, a] of [[-120, 'Consultation', { t: 36.7, sys: 152, dia: 96, fc: 88, fr: 17, sat: 97, kg: 84.0, cm: 175 }, ids.med2], [-90, 'Consultation', { sys: 148, dia: 94, fc: 86, kg: 83.2 }, ids.med2], [-60, 'Consultation', { sys: 144, dia: 90, fc: 82, kg: 82.1 }, ids.inf],
    [-30, 'Consultation', { sys: 140, dia: 88, fc: 80, sat: 98, kg: 81.0 }, ids.med2], [-7, 'Consultation', { t: 36.6, sys: 136, dia: 85, fc: 78, fr: 16, sat: 98, kg: 80.2 }, ids.med2],
    [-2, 'Hospitalisation', { t: 36.8, sys: 170, dia: 100, fc: 88, sat: 97 }, ids.inf], [-1, 'Hospitalisation', { t: 36.6, sys: 150, dia: 90, fc: 76, sat: 98 }, ids.inf]]) await mesure(d4, a, n, c, v);
  // Ousmane et Mariama : une prise chacun
  await mesure(d2, ids.inf, -9, 'Hospitalisation', { t: 37.4, sys: 128, dia: 82, fc: 84, fr: 18, sat: 98, kg: 78.5, cm: 176 });
  await mesure(d3, ids.med1, -20, 'Consultation', { t: 36.7, sys: 110, dia: 70, fc: 68, fr: 14, sat: 99, kg: 58.0, cm: 165 });
  return true;
}

async function migrate(pool) {
  await pool.query(SCHEMA);
  // Normalisation des anciennes valeurs de sexe et du statut global des allergies
  await pool.query(`UPDATE patient SET sexe='Féminin' WHERE sexe='F'; UPDATE patient SET sexe='Masculin' WHERE sexe='M';`);
  await pool.query(`UPDATE dossier_medical d SET "statutAllergies"='renseigne' WHERE "statutAllergies"='non_renseigne' AND EXISTS (SELECT 1 FROM allergie a WHERE a."idDossier"=d."idDossier")`);
  const roles = await pool.query('SELECT COUNT(*)::int AS n FROM role');
  if (!roles.rows[0].n) return;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await applyPermissions(client);
    if ((await client.query('SELECT COUNT(*)::int AS n FROM mesure_medicale')).rows[0].n === 0) await seedDemo(client);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

module.exports = { SCHEMA, PERMISSIONS, GRANTS, applyPermissions, seedDemo, migrate };
