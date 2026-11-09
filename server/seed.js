'use strict';
// Données de démonstration. Usage : node server/seed.js [--reset]
const { pool, initSchema } = require('./db');
const { hashPassword } = require('./auth');
const { applyPermissions, seedDemo } = require('./secondaires/schema');
const dossier = require('./dossier/schema');

async function main() {
  await initSchema();

  if (process.argv.includes('--reset')) {
    console.log('Remise à zéro de la base...');
    await pool.query(`
      TRUNCATE mesure_medicale, mouvement_stock, resultat_analyse, hospitalisation_suivi, hospitalisation, lit, chambre,
               infirmier_consulte, prestation, facture, ligne_prescription, prescription,
               medicament, document, tele_messages, teleconsultation, consultation,
               rendez_vous, allergie, antecedent, dossier_medical,
               pharmacien, infirmier, medecin, patient,
               utilisateur, role_permission, permission, role RESTART IDENTITY CASCADE
    `);
  }

  // Vérifier si déjà initialisé
  const check = await pool.query('SELECT COUNT(*) AS n FROM role');
  if (Number(check.rows[0].n) > 0) {
    console.log('Base déjà initialisée (utiliser --reset pour repartir de zéro).');
    await pool.end();
    return;
  }

  const now = new Date();
  const day = (offset, h = 9, m = 0) => {
    const d = new Date(now);
    d.setDate(d.getDate() + offset);
    d.setHours(h, m, 0, 0);
    return d.toISOString();
  };
  const iso = (d) => d.slice(0, 10);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const PERMISSIONS = {
      'dossier.consulter': 'Consulter un dossier médical',
      'dossier.completer': 'Compléter un dossier médical',
      'rdv.prendre': 'Prendre et suivre ses rendez-vous',
      'rdv.gerer': 'Planifier / annuler / rappeler les rendez-vous',
      'consultation.realiser': 'Réaliser et enregistrer une consultation',
      'prescription.creer': 'Créer une prescription / générer une ordonnance',
      'prescription.consulter': 'Consulter les prescriptions',
      'prescription.traiter': 'Traiter une prescription',
      'facture.consulter': 'Consulter ses factures',
      'facture.gerer': 'Créer et suivre les factures',
      'utilisateur.gerer': 'Gérer les comptes utilisateurs',
      'role.gerer': 'Gérer les rôles et permissions',
      'tele.demarrer': 'Démarrer une téléconsultation',
      'tele.participer': 'Participer à une téléconsultation',
    };
    const ROLES = {
      Patient: ['dossier.consulter', 'rdv.prendre', 'prescription.consulter', 'facture.consulter', 'tele.participer'],
      Medecin: ['dossier.consulter', 'dossier.completer', 'rdv.gerer', 'consultation.realiser', 'prescription.creer', 'prescription.consulter', 'tele.demarrer'],
      Infirmier: ['dossier.consulter', 'rdv.gerer'],
      Pharmacien: ['prescription.consulter', 'prescription.traiter'],
      Administrateur: ['utilisateur.gerer', 'role.gerer'],
      Comptable: ['facture.consulter', 'facture.gerer'],
    };

    const pid = {};
    for (const [code, d] of Object.entries(PERMISSIONS)) {
      const r = await client.query('INSERT INTO permission(code,description) VALUES($1,$2) RETURNING "idPermission" AS id', [code, d]);
      pid[code] = r.rows[0].id;
    }
    const rid = {};
    for (const [nom, perms] of Object.entries(ROLES)) {
      const r = await client.query('INSERT INTO role(nom,description) VALUES($1,$2) RETURNING "idRole" AS id', [nom, 'Rôle ' + nom]);
      rid[nom] = r.rows[0].id;
      for (const p of perms) await client.query('INSERT INTO role_permission VALUES($1,$2)', [rid[nom], pid[p]]);
    }

    const PW = hashPassword('medicare123');
    async function user(type, nom, prenom, email, tel) {
      const r = await client.query(
        'INSERT INTO utilisateur(type,nom,prenom,email,"motDePasse",telephone,"idRole") VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING "idUtilisateur" AS id',
        [type, nom, prenom, email, PW, tel, rid[type]]
      );
      return r.rows[0].id;
    }

    await user('Administrateur', 'Diop', 'Aminata', 'admin@medicare.pro', '+221 77 000 00 01');
    const comptable = await user('Comptable', 'Sow', 'Ibrahima', 'comptable@medicare.pro', '+221 77 000 00 02');
    const pharm = await user('Pharmacien', 'Ndiaye', 'Fatou', 'pharmacien@medicare.pro', '+221 77 000 00 03');
    await client.query('INSERT INTO pharmacien VALUES($1,$2)', [pharm, 'PH-2041']);
    const inf = await user('Infirmier', 'Fall', 'Moussa', 'infirmier@medicare.pro', '+221 77 000 00 04');
    await client.query('INSERT INTO infirmier VALUES($1,$2,$3)', [inf, 'INF-118', 'Médecine générale']);
    const med1 = await user('Medecin', 'Sarr', 'Khadija', 'medecin@medicare.pro', '+221 77 000 00 05');
    await client.query('INSERT INTO medecin VALUES($1,$2,$3)', [med1, 'Médecine interne', 'ORD-5521']);
    const med2 = await user('Medecin', 'Ba', 'Cheikh', 'medecin2@medicare.pro', '+221 77 000 00 06');
    await client.query('INSERT INTO medecin VALUES($1,$2,$3)', [med2, 'Cardiologie', 'ORD-6034']);

    const patients = [
      ['Gueye', 'Awa', 'patient@medicare.pro', '1988-04-12', 'Féminin', 'Dakar, Plateau', 'A+'],
      ['Mbaye', 'Ousmane', 'patient2@medicare.pro', '1975-11-02', 'Masculin', 'Dakar, Médina', 'O+'],
      ['Thiam', 'Mariama', 'patient3@medicare.pro', '1995-07-23', 'Féminin', 'Pikine', 'B+'],
      ['Cissé', 'Pape', 'patient4@medicare.pro', '1962-01-30', 'Masculin', 'Guédiawaye', 'AB-'],
    ];
    const P = [];
    let i = 0;
    for (const [nom, prenom, email, dn, sexe, adr, gs] of patients) {
      const id = await user('Patient', nom, prenom, email, '+221 78 000 00 0' + (i + 1));
      await client.query('INSERT INTO patient VALUES($1,$2,$3,$4,$5)', [id, dn, sexe, adr, '1' + String(880412 + i * 1337).padStart(6, '0') + '0' + (i + 1)]);
      const r = await client.query('INSERT INTO dossier_medical("idPatient","dateCreation","groupeSanguin","dateMiseAJour") VALUES($1,$2,$3,$4) RETURNING "idDossier" AS id', [id, iso(day(-200)), gs, iso(day(-3))]);
      P.push({ id, dos: r.rows[0].id });
      i++;
    }
    await client.query('INSERT INTO allergie("idDossier",substance,reaction,gravite) VALUES($1,$2,$3,$4)', [P[0].dos, 'Pénicilline', 'Éruption cutanée', 'Modérée']);
    await client.query('INSERT INTO allergie("idDossier",substance,reaction,gravite) VALUES($1,$2,$3,$4)', [P[1].dos, 'Arachides', 'Œdème', 'Sévère']);
    await client.query('INSERT INTO antecedent("idDossier",type,description,date) VALUES($1,$2,$3,$4)', [P[0].dos, 'Médical', 'Asthme léger', '2010-03-01']);
    await client.query('INSERT INTO antecedent("idDossier",type,description,date) VALUES($1,$2,$3,$4)', [P[1].dos, 'Chirurgical', 'Appendicectomie', '1999-08-14']);
    await client.query('INSERT INTO antecedent("idDossier",type,description,date) VALUES($1,$2,$3,$4)', [P[3].dos, 'Médical', 'Hypertension artérielle', '2015-05-20']);

    const meds = [
      ['Doliprane', 'Paracétamol', 'Comprimé', '1000 mg', 300], ['Amoxicilline Biogaran', 'Amoxicilline', 'Gélule', '500 mg', 650],
      ['Amlor', 'Amlodipine', 'Comprimé', '5 mg', 1200], ['Ventoline', 'Salbutamol', 'Aérosol', '100 µg', 2100],
      ['Metformine Mylan', 'Metformine', 'Comprimé', '850 mg', 450], ['Ibuprofène Arrow', 'Ibuprofène', 'Comprimé', '400 mg', 350],
    ];
    const M = [];
    for (const m of meds) {
      const r = await client.query('INSERT INTO medicament(nom,dci,forme,dosage,"prixUnitaire") VALUES($1,$2,$3,$4,$5) RETURNING "idMedicament" AS id', m);
      M.push(r.rows[0].id);
    }

    async function rdv(p, m, d, motif, statut = 'planifie', infId = null, type = 'consultation') {
      const r = await client.query('INSERT INTO rendez_vous("idPatient","idMedecin","idInfirmier","dateHeure",duree,motif,statut,"typeRdv") VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING "idRdv" AS id', [p, m, infId, d, 30, motif, statut, type]);
      return r.rows[0].id;
    }
    const r1 = await rdv(P[0].id, med1, day(-14, 10), 'Suivi asthme', 'termine', inf);
    const r2 = await rdv(P[3].id, med2, day(-7, 15), 'Contrôle tension', 'termine');
    await rdv(P[0].id, med1, day(0, 9, 30), 'Renouvellement ordonnance', 'planifie', inf);
    await rdv(P[1].id, med1, day(0, 11), 'Douleurs abdominales');
    await rdv(P[2].id, med1, day(0, 14, 30), 'Bilan de santé');
    await rdv(P[3].id, med1, day(1, 10), 'Suivi à distance', 'planifie', null, 'teleconsultation');
    await rdv(P[2].id, med1, day(3, 9), "Résultats d'analyses", 'confirme', null, 'teleconsultation');
    await rdv(P[1].id, med2, day(2, 16), 'Avis cardiologique');

    async function consult(rdvId, med, p, d, motif, diag, notes) {
      const cr = `Compte rendu — ${motif}. Diagnostic : ${diag}. ${notes}`;
      const r = await client.query('INSERT INTO consultation("idRdv","idMedecin","idDossier","dateHeure",motif,diagnostic,notes,"compteRendu") VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING "idConsultation" AS id', [rdvId, med, p.dos, d, motif, diag, notes, cr]);
      return r.rows[0].id;
    }
    const c1 = await consult(r1, med1, P[0], day(-14, 10), 'Suivi asthme', 'Asthme léger stable', 'Poursuivre le traitement de fond.');
    const c2 = await consult(r2, med2, P[3], day(-7, 15), 'Contrôle tension', 'HTA équilibrée', 'Maintenir Amlodipine 5 mg.');

    async function presc(c, instr, statut, lignes, num) {
      const r = await client.query('INSERT INTO prescription("idConsultation","dateCreation",statut,instructions,"numeroOrdonnance","dateOrdonnance") VALUES($1,$2,$3,$4,$5,$6) RETURNING "idPrescription" AS id', [c, iso(day(-7)), statut, instr, num || null, num ? iso(day(-7)) : null]);
      const id = r.rows[0].id;
      for (const [m, pos, dur, qt] of lignes) await client.query('INSERT INTO ligne_prescription("idPrescription","idMedicament",posologie,duree,quantite) VALUES($1,$2,$3,$4,$5)', [id, M[m], pos, dur, qt]);
    }
    await presc(c1, 'Utiliser en cas de gêne respiratoire.', 'ordonnance_generee', [[3, '2 bouffées si besoin', 30, 1]], 'ORD-2026-0001');
    await presc(c2, 'À prendre le matin.', 'ordonnance_generee', [[2, '1 comprimé / jour', 90, 3]], 'ORD-2026-0002');

    async function facture(p, num, statut, prest) {
      const total = prest.reduce((s, x) => s + x[2], 0);
      const r = await client.query('INSERT INTO facture("idPatient","idComptable",numero,"dateEmission","dateEcheance","montantTotal",statut) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING "idFacture" AS id', [p, comptable, num, iso(day(-7)), iso(day(23)), total, statut]);
      const f = r.rows[0].id;
      for (const [lib, type, tarif] of prest) await client.query('INSERT INTO prestation("idFacture",libelle,type,tarif,"datePrestation") VALUES($1,$2,$3,$4,$5)', [f, lib, type, tarif, iso(day(-7))]);
    }
    await facture(P[0].id, 'FAC-2026-0001', 'payee', [['Consultation de médecine interne', 'Consultation', 15000]]);
    await facture(P[3].id, 'FAC-2026-0002', 'emise', [['Consultation de cardiologie', 'Consultation', 20000], ['Électrocardiogramme', 'Examen', 12000]]);

    // Fonctionnalités secondaires : permissions des nouveaux modules + données de démonstration
    await applyPermissions(client);
    await seedDemo(client);
    await dossier.applyPermissions(client);
    await dossier.seedDemo(client);

    await client.query('COMMIT');
    console.log('Base initialisée. Comptes de démonstration (mot de passe : medicare123) :');
    const users = await pool.query('SELECT type,email FROM utilisateur ORDER BY "idUtilisateur"');
    for (const r of users.rows) console.log(' ', r.type.padEnd(15), r.email);
  } catch (e) {
    await client.query('ROLLBACK');
    console.error('Erreur lors du seed :', e.message);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

main();
