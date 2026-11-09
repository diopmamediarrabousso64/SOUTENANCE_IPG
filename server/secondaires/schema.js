'use strict';
// Fonctionnalités secondaires (hors périmètre obligatoire du mémoire) : schéma, permissions et données de démonstration.
// Tout est idempotent : on peut l'appliquer sur une base neuve comme sur une base existante.

const SCHEMA = `
-- Hospitalisation simplifiée : chambres, lits, séjours et suivi
CREATE TABLE IF NOT EXISTS chambre (
  "idChambre" SERIAL PRIMARY KEY,
  numero TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL DEFAULT 'Standard',
  service TEXT,
  capacite INTEGER NOT NULL DEFAULT 1 CHECK (capacite > 0)
);
CREATE TABLE IF NOT EXISTS lit (
  "idLit" SERIAL PRIMARY KEY,
  "idChambre" INTEGER NOT NULL REFERENCES chambre("idChambre") ON DELETE CASCADE,
  numero TEXT NOT NULL,
  actif BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE ("idChambre", numero)
);
CREATE TABLE IF NOT EXISTS hospitalisation (
  "idHospitalisation" SERIAL PRIMARY KEY,
  "idPatient" INTEGER NOT NULL REFERENCES patient("idUtilisateur"),
  "idMedecin" INTEGER NOT NULL REFERENCES medecin("idUtilisateur"),
  "idLit" INTEGER REFERENCES lit("idLit"),
  motif TEXT NOT NULL,
  "dateEntree" TEXT NOT NULL,
  "dateSortie" TEXT,
  "resumeSortie" TEXT,
  statut TEXT NOT NULL DEFAULT 'active' CHECK (statut IN ('active','terminee'))
);
-- Garanties d'intégrité : un lit n'accueille qu'un séjour actif, un patient n'a qu'un séjour actif.
CREATE UNIQUE INDEX IF NOT EXISTS ux_hosp_lit_actif ON hospitalisation("idLit") WHERE statut = 'active' AND "idLit" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_hosp_patient_actif ON hospitalisation("idPatient") WHERE statut = 'active';
CREATE TABLE IF NOT EXISTS hospitalisation_suivi (
  "idSuivi" SERIAL PRIMARY KEY,
  "idHospitalisation" INTEGER NOT NULL REFERENCES hospitalisation("idHospitalisation") ON DELETE CASCADE,
  "idAuteur" INTEGER NOT NULL REFERENCES utilisateur("idUtilisateur"),
  "dateHeure" TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'note' CHECK (type IN ('admission','note','transfert','sortie')),
  contenu TEXT NOT NULL,
  temperature REAL,
  pouls INTEGER,
  tension TEXT,
  saturation INTEGER
);
-- Résultats d'analyses rattachés au dossier médical
CREATE TABLE IF NOT EXISTS resultat_analyse (
  "idResultat" SERIAL PRIMARY KEY,
  "idDossier" INTEGER NOT NULL REFERENCES dossier_medical("idDossier") ON DELETE CASCADE,
  "idAuteur" INTEGER NOT NULL REFERENCES utilisateur("idUtilisateur"),
  categorie TEXT NOT NULL DEFAULT 'Autre',
  libelle TEXT NOT NULL,
  valeur TEXT NOT NULL,
  unite TEXT,
  reference TEXT,
  interpretation TEXT NOT NULL DEFAULT 'normal' CHECK (interpretation IN ('normal','anormal','critique')),
  commentaire TEXT,
  "dateAnalyse" TEXT NOT NULL,
  "dateSaisie" TEXT NOT NULL
);
-- Pharmacie complémentaire : stock et mouvements
ALTER TABLE medicament ADD COLUMN IF NOT EXISTS stock INTEGER NOT NULL DEFAULT 50 CHECK (stock >= 0);
ALTER TABLE medicament ADD COLUMN IF NOT EXISTS "seuilAlerte" INTEGER NOT NULL DEFAULT 10;
ALTER TABLE medicament ADD COLUMN IF NOT EXISTS fournisseur TEXT;
ALTER TABLE prescription ADD COLUMN IF NOT EXISTS "dateDelivrance" TEXT;
CREATE TABLE IF NOT EXISTS mouvement_stock (
  "idMouvement" SERIAL PRIMARY KEY,
  "idMedicament" INTEGER NOT NULL REFERENCES medicament("idMedicament") ON DELETE CASCADE,
  "idPharmacien" INTEGER REFERENCES pharmacien("idUtilisateur"),
  "idPrescription" INTEGER REFERENCES prescription("idPrescription") ON DELETE SET NULL,
  type TEXT NOT NULL CHECK (type IN ('entree','sortie','ajustement','delivrance')),
  quantite INTEGER NOT NULL,
  motif TEXT,
  "dateMouvement" TEXT NOT NULL
);
`;

// Nouvelles permissions et rôles qui les reçoivent par défaut.
const PERMISSIONS = {
  'hospitalisation.consulter': 'Consulter les hospitalisations (les siennes pour un patient)',
  'hospitalisation.gerer': 'Admettre, affecter un lit, suivre et clôturer une hospitalisation',
  'lit.consulter': 'Consulter les chambres et lits',
  'lit.gerer': 'Gérer les chambres et les lits',
  'analyse.consulter': "Consulter les résultats d'analyses",
  'analyse.saisir': "Enregistrer un résultat d'analyse",
  'pharmacie.consulter': 'Consulter le stock, les mouvements et les délivrances',
  'pharmacie.gerer': 'Gérer le catalogue et le stock de médicaments',
  'statistiques.consulter': 'Consulter les tableaux de bord et statistiques',
  'document.exporter': 'Exporter des données et imprimer des documents administratifs',
};
const GRANTS = {
  Patient: ['hospitalisation.consulter', 'analyse.consulter'],
  Medecin: ['hospitalisation.consulter', 'hospitalisation.gerer', 'lit.consulter', 'analyse.consulter', 'analyse.saisir', 'statistiques.consulter', 'document.exporter'],
  Infirmier: ['hospitalisation.consulter', 'hospitalisation.gerer', 'lit.consulter', 'analyse.consulter', 'analyse.saisir', 'document.exporter'],
  Pharmacien: ['pharmacie.consulter', 'pharmacie.gerer', 'document.exporter'],
  Comptable: ['statistiques.consulter', 'document.exporter'],
  Administrateur: ['lit.consulter', 'lit.gerer', 'statistiques.consulter', 'document.exporter'],
};

// Ajoute les permissions manquantes. Une permission n'est donnée aux rôles QUE lorsqu'elle vient d'être créée :
// si un administrateur la retire ensuite d'un rôle, un redémarrage ne la rétablit pas.
async function applyPermissions(client, PERMISSIONS_ = PERMISSIONS, GRANTS_ = GRANTS) {
  for (const [code, description] of Object.entries(PERMISSIONS_)) {
    const ins = await client.query('INSERT INTO permission(code, description) VALUES($1,$2) ON CONFLICT (code) DO NOTHING RETURNING "idPermission"', [code, description]);
    if (!ins.rowCount) continue;
    const idPermission = ins.rows[0].idPermission;
    for (const [role, codes] of Object.entries(GRANTS_)) {
      if (!codes.includes(code)) continue;
      await client.query('INSERT INTO role_permission("idRole","idPermission") SELECT "idRole",$2 FROM role WHERE nom=$1 ON CONFLICT DO NOTHING', [role, idPermission]);
    }
  }
}

// Données de démonstration (chambres, séjours, analyses, stock). Sans effet si elles existent déjà.
async function seedDemo(client) {
  const uid = async (email) => (await client.query('SELECT "idUtilisateur" AS id FROM utilisateur WHERE email=$1', [email])).rows[0]?.id;
  const p2 = await uid('patient2@medicare.pro'), p4 = await uid('patient4@medicare.pro'), p1 = await uid('patient@medicare.pro');
  const med1 = await uid('medecin@medicare.pro'), med2 = await uid('medecin2@medicare.pro'), inf = await uid('infirmier@medicare.pro'), pharm = await uid('pharmacien@medicare.pro');
  if (!p1 || !p2 || !p4 || !med1 || !med2 || !inf || !pharm) return false;
  const now = Date.now();
  const at = (days, h = 9, m = 0) => { const d = new Date(now + days * 86400000); d.setHours(h, m, 0, 0); return d.toISOString(); };
  const dayOnly = (days) => at(days).slice(0, 10);

  const chambres = [['101', 'Standard', 'Médecine interne', 2], ['102', 'Standard', 'Médecine interne', 2], ['201', 'Standard', 'Cardiologie', 2], ['202', 'Soins intensifs', 'Cardiologie', 1], ['301', 'Individuelle', 'Chirurgie', 1]];
  const lit = {};
  for (const [numero, type, service, cap] of chambres) {
    const c = (await client.query('INSERT INTO chambre(numero,type,service,capacite) VALUES($1,$2,$3,$4) RETURNING "idChambre" AS id', [numero, type, service, cap])).rows[0].id;
    for (let i = 1; i <= cap; i++) lit[`${numero}-L${i}`] = (await client.query('INSERT INTO lit("idChambre",numero) VALUES($1,$2) RETURNING "idLit" AS id', [c, 'L' + i])).rows[0].id;
  }
  await client.query('UPDATE lit SET actif=FALSE WHERE "idLit"=$1', [lit['102-L2']]); // un lit hors service pour la démonstration

  const sejour = async (patient, medecin, litKey, motif, entree, sortie, resume) => {
    const h = (await client.query(
      `INSERT INTO hospitalisation("idPatient","idMedecin","idLit",motif,"dateEntree","dateSortie","resumeSortie",statut) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING "idHospitalisation" AS id`,
      [patient, medecin, lit[litKey], motif, entree, sortie, resume, sortie ? 'terminee' : 'active'])).rows[0].id;
    return h;
  };
  const suivi = (h, auteur, date, type, contenu, v = {}) => client.query(
    'INSERT INTO hospitalisation_suivi("idHospitalisation","idAuteur","dateHeure",type,contenu,temperature,pouls,tension,saturation) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [h, auteur, date, type, contenu, v.t ?? null, v.p ?? null, v.ta ?? null, v.s ?? null]);

  const h1 = await sejour(p4, med2, '201-L1', "Surveillance d'une poussée hypertensive", at(-2, 8, 30), null, null);
  await suivi(h1, med2, at(-2, 8, 30), 'admission', "Admission pour poussée hypertensive. Mise en place d'une surveillance tensionnelle.");
  await suivi(h1, inf, at(-2, 14), 'note', 'Patient calme, céphalées en régression.', { t: 36.8, p: 88, ta: '17/10', s: 97 });
  await suivi(h1, inf, at(-1, 8), 'note', 'Bonne nuit. Traitement antihypertenseur toléré.', { t: 36.6, p: 76, ta: '15/9', s: 98 });
  await suivi(h1, med2, at(-1, 11), 'note', 'Tension en amélioration. Poursuite de la surveillance 24 h.');
  const h2 = await sejour(p2, med1, '101-L1', 'Douleurs abdominales — mise en observation', at(-10, 16), at(-6, 11), 'Évolution favorable sous traitement symptomatique. Sortie à domicile, contrôle à une semaine.');
  await suivi(h2, med1, at(-10, 16), 'admission', 'Admission pour douleurs abdominales, bilan en cours.');
  await suivi(h2, inf, at(-8, 9), 'note', 'Douleurs en régression, alimentation reprise.', { t: 37.1, p: 80, ta: '12/7', s: 99 });
  await suivi(h2, med1, at(-6, 11), 'sortie', 'Sortie à domicile. Évolution favorable sous traitement symptomatique. Contrôle à une semaine.');

  const dossier = async (p) => (await client.query('SELECT "idDossier" AS id FROM dossier_medical WHERE "idPatient"=$1', [p])).rows[0].id;
  const [d1, d4, d2] = [await dossier(p1), await dossier(p4), await dossier(p2)];
  const analyse = (d, auteur, cat, lib, val, unite, ref, interp, jours, com = null) => client.query(
    'INSERT INTO resultat_analyse("idDossier","idAuteur",categorie,libelle,valeur,unite,reference,interpretation,commentaire,"dateAnalyse","dateSaisie") VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)',
    [d, auteur, cat, lib, val, unite, ref, interp, com, dayOnly(jours), at(jours, 15)]);
  await analyse(d1, med1, 'Hématologie', 'Hémoglobine', '12.8', 'g/dL', '12 – 16', 'normal', -14);
  await analyse(d1, med1, 'Biochimie', 'Glycémie à jeun', '1.02', 'g/L', '0.70 – 1.10', 'normal', -14);
  await analyse(d4, med2, 'Biochimie', 'Créatininémie', '14', 'mg/L', '7 – 13', 'anormal', -2, 'Légère élévation, à recontrôler.');
  await analyse(d4, med2, 'Biochimie', 'LDL cholestérol', '1.9', 'g/L', '< 1.6', 'anormal', -2);
  await analyse(d4, med2, 'Biochimie', 'Kaliémie', '3.1', 'mmol/L', '3.5 – 5.0', 'critique', -1, 'Hypokaliémie : supplémentation débutée.');
  await analyse(d2, med1, 'Hématologie', 'Leucocytes', '11.2', 'G/L', '4 – 10', 'anormal', -9);

  // Stock : une ligne sous le seuil d'alerte, une en rupture, pour illustrer les alertes.
  const stocks = [['Doliprane', 120, 30], ['Amoxicilline Biogaran', 80, 20], ['Amlor', 45, 15], ['Ventoline', 6, 10], ['Metformine Mylan', 0, 15], ['Ibuprofène Arrow', 60, 20]];
  for (const [nom, stock, seuil] of stocks) {
    const m = (await client.query('UPDATE medicament SET stock=$2, "seuilAlerte"=$3, fournisseur=$4 WHERE nom=$1 RETURNING "idMedicament" AS id', [nom, stock, seuil, 'Pharmacie centrale'])).rows[0];
    if (m && stock > 0) await client.query(`INSERT INTO mouvement_stock("idMedicament","idPharmacien",type,quantite,motif,"dateMouvement") VALUES($1,$2,'entree',$3,'Stock initial',$4)`, [m.id, pharm, stock, at(-30)]);
  }
  return true;
}

// Appelée à chaque démarrage (via initSchema). Sur une base vide (pas encore de rôles), seul le schéma est créé :
// les permissions et la démo sont alors ajoutées par seed.js.
async function migrate(pool) {
  // Bases créées avec la première ébauche (lit.disponible, hospitalisation sans médecin ni motif) : on met ces tables
  // de côté sous le préfixe « ancien_ » (rien n'est supprimé) avant de créer le schéma définitif.
  const ancien = await pool.query(`SELECT 1 FROM information_schema.columns WHERE table_name='lit' AND column_name='disponible'`);
  if (ancien.rowCount) {
    await pool.query(`ALTER TABLE hospitalisation RENAME TO ancien_hospitalisation; ALTER TABLE lit RENAME TO ancien_lit; ALTER TABLE chambre RENAME TO ancien_chambre;`);
  }
  await pool.query(SCHEMA);
  const roles = await pool.query('SELECT COUNT(*)::int AS n FROM role');
  if (!roles.rows[0].n) return;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await applyPermissions(client);
    const vide = (await client.query('SELECT COUNT(*)::int AS n FROM chambre')).rows[0].n === 0;
    if (vide) await seedDemo(client);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

module.exports = { SCHEMA, PERMISSIONS, GRANTS, applyPermissions, seedDemo, migrate };
