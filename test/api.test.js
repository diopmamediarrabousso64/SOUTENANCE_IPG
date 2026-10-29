'use strict';
// Tests de bout en bout : démarre le serveur sur une base temporaire et rejoue les parcours du rapport UML.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const DB = path.join(os.tmpdir(), `medicare-test-${process.pid}.db`);
const PORT = 3200 + Math.floor(Math.random() * 500);
const BASE = `http://localhost:${PORT}`;
const env = { ...process.env, MEDICARE_DB: DB, PORT: String(PORT), MEDICARE_SECRET: 'test-secret' };
let proc;

async function api(method, url, token, body) {
  const r = await fetch(BASE + url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const data = r.headers.get('content-type')?.includes('json') ? await r.json() : await r.arrayBuffer();
  return { status: r.status, data };
}
const login = async (email) => (await api('POST', '/api/login', null, { email, motDePasse: 'medicare123' })).data;
const future = (days, h = 9, m = 0) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(h, m, 0, 0); return d.toISOString(); };

before(async () => {
  spawnSync('node', [path.join(ROOT, 'server/seed.js'), '--reset'], { env, stdio: 'ignore' });
  proc = spawn('node', [path.join(ROOT, 'server/index.js')], { env, stdio: 'ignore' });
  for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/'); return; } catch { await new Promise((r) => setTimeout(r, 150)); } }
  throw new Error('Serveur non démarré');
});
after(async () => {
  if (proc) {
    proc.kill();
    await new Promise((r) => {
      proc.on('exit', r);
      setTimeout(r, 1000);
    });
  }
  for (const s of ['', '-wal', '-shm']) {
    try { fs.rmSync(DB + s, { force: true }); } catch {}
  }
});

test('authentification : refus des mauvais identifiants et des routes sans jeton', async () => {
  assert.equal((await api('POST', '/api/login', null, { email: 'patient@medicare.pro', motDePasse: 'faux' })).status, 401);
  assert.equal((await api('GET', '/api/rdv')).status, 401);
  const l = await login('patient@medicare.pro');
  assert.equal(l.user.role, 'Patient');
  assert.ok(!('motDePasse' in l.user));
});

test("contrôle d'accès : un patient ne voit que son dossier et ne gère pas les comptes", async () => {
  const p = await login('patient@medicare.pro');
  assert.equal((await api('GET', `/api/patients/${p.user.idUtilisateur}/dossier`, p.token)).status, 200);
  assert.equal((await api('GET', `/api/patients/${p.user.idUtilisateur + 1}/dossier`, p.token)).status, 403);
  assert.equal((await api('GET', '/api/utilisateurs', p.token)).status, 403);
});

test("séquence 1 : prise d'un rendez-vous, conflit de créneau, rappel, suivi", async () => {
  const p = await login('patient@medicare.pro');
  const med = (await api('GET', '/api/medecins', p.token)).data[0];
  const date = future(5, 10);
  assert.equal((await api('GET', `/api/rdv/disponibilite?medecin=${med.idUtilisateur}&dateHeure=${encodeURIComponent(date)}`, p.token)).data.disponible, true);
  const r = await api('POST', '/api/rdv', p.token, { idMedecin: med.idUtilisateur, dateHeure: date, motif: 'Test séquence 1' });
  assert.equal(r.status, 200);
  assert.equal(r.data.statut, 'planifie');
  const p2 = await login('patient2@medicare.pro');
  assert.equal((await api('POST', '/api/rdv', p2.token, { idMedecin: med.idUtilisateur, dateHeure: date, motif: 'Même créneau' })).status, 409);
  assert.equal((await api('POST', '/api/rdv', p.token, { idMedecin: med.idUtilisateur, dateHeure: future(-3), motif: 'Passé' })).status, 400);
  const inf = await login('infirmier@medicare.pro');
  assert.equal((await api('POST', `/api/rdv/${r.data.idRdv}/rappel`, inf.token)).data.rappelEnvoye, true);
  assert.equal((await api('POST', `/api/rdv/${r.data.idRdv}/rappel`, p.token)).status, 403);
  const suivi = (await api('GET', '/api/rdv', p.token)).data;
  assert.ok(suivi.some((x) => x.idRdv === r.data.idRdv && x.rappelEnvoye === true));
});

test('séquence 2 : consultation, compte rendu, dossier complété, prescription, ordonnance, traitement', async () => {
  const m = await login('medecin@medicare.pro');
  const p = await login('patient@medicare.pro');
  const idPatient = p.user.idUtilisateur;
  const dossier = (await api('GET', `/api/patients/${idPatient}/dossier`, m.token)).data;
  assert.ok(dossier.allergies.length >= 1);
  const inf = await login('infirmier@medicare.pro');
  const rdv = (await api('POST', '/api/rdv', inf.token, { idPatient, idMedecin: m.user.idUtilisateur, dateHeure: future(7, 15), motif: 'Consultation test' })).data;
  const c = await api('POST', '/api/consultations', m.token, { idPatient, idRdv: rdv.idRdv, motif: 'Toux persistante', diagnostic: 'Bronchite', notes: 'Repos' });
  assert.equal(c.status, 200);
  assert.equal((await api('POST', '/api/consultations', m.token, { idPatient, idRdv: rdv.idRdv, motif: 'Doublon' })).status, 409);
  const cr = await api('POST', `/api/consultations/${c.data.idConsultation}/compte-rendu`, m.token, {});
  assert.match(cr.data.compteRendu, /Bronchite/);
  const maj = await api('POST', `/api/patients/${idPatient}/dossier/completer`, m.token, { antecedent: { type: 'Médical', description: 'Bronchite aiguë' } });
  assert.ok(maj.data.antecedents.some((a) => a.description === 'Bronchite aiguë'));
  assert.equal((await api('POST', `/api/patients/${idPatient}/dossier/completer`, p.token, { antecedent: { description: 'x' } })).status, 403);
  assert.equal((await api('POST', '/api/prescriptions', m.token, { idConsultation: c.data.idConsultation, lignes: [] })).status, 400);
  const meds = (await api('GET', '/api/medicaments', m.token)).data;
  const pr = await api('POST', '/api/prescriptions', m.token, { idConsultation: c.data.idConsultation, instructions: 'Après les repas', lignes: [{ idMedicament: meds[0].idMedicament, posologie: '1 cp x3/j', duree: 5, quantite: 15 }] });
  assert.equal(pr.status, 200);
  const ph = await login('pharmacien@medicare.pro');
  assert.equal((await api('POST', `/api/prescriptions/${pr.data.idPrescription}/traiter`, ph.token)).status, 400, 'pas de traitement avant ordonnance');
  const ord = await api('POST', `/api/prescriptions/${pr.data.idPrescription}/ordonnance`, m.token);
  assert.match(ord.data.numeroOrdonnance, /^ORD-\d{4}-\d{4}$/);
  assert.equal((await api('POST', `/api/prescriptions/${pr.data.idPrescription}/traiter`, ph.token)).data.statut, 'traitee');
  assert.ok((await api('GET', '/api/prescriptions', p.token)).data.some((x) => x.idPrescription === pr.data.idPrescription));
  assert.equal((await api('POST', `/api/prescriptions/${pr.data.idPrescription}/traiter`, p.token)).status, 403);
});

test('téléconsultation : démarrage, messages, document, accès restreint, fin', async () => {
  const m = await login('medecin@medicare.pro');
  const p = await login('patient@medicare.pro');
  const t = await api('POST', '/api/tele/demarrer', m.token, { idPatient: p.user.idUtilisateur, motif: 'Suivi à distance' });
  assert.equal(t.status, 200);
  const id = t.data.idConsultation;
  assert.equal((await api('POST', `/api/tele/${id}/messages`, p.token, { contenu: 'Bonjour docteur' })).status, 200);
  const doc = await api('POST', `/api/tele/${id}/documents`, m.token, { nom: 'analyse.txt', type: 'text/plain', contenuBase64: Buffer.from('résultats').toString('base64') });
  assert.equal(doc.status, 200);
  const view = (await api('GET', `/api/tele/${id}`, p.token)).data;
  assert.equal(view.messages.length, 1);
  assert.equal(view.documents.length, 1);
  const dl = await api('GET', `/api/documents/${doc.data.idDocument}`, p.token);
  assert.equal(Buffer.from(dl.data).toString(), 'résultats');
  const autre = await login('patient2@medicare.pro');
  assert.equal((await api('GET', `/api/tele/${id}`, autre.token)).status, 403);
  assert.equal((await api('POST', `/api/tele/${id}/terminer`, p.token)).status, 403);
  assert.equal((await api('POST', `/api/tele/${id}/terminer`, m.token)).status, 200);
  assert.equal((await api('POST', `/api/tele/${id}/messages`, p.token, { contenu: 'Trop tard' })).status, 400);
  assert.equal((await api('POST', '/api/tele/demarrer', p.token, { idPatient: p.user.idUtilisateur })).status, 403);
});

test('facturation : création, total recalculé, statut, visibilité patient', async () => {
  const c = await login('comptable@medicare.pro');
  const p = await login('patient@medicare.pro');
  assert.equal((await api('POST', '/api/factures', c.token, { idPatient: p.user.idUtilisateur, prestations: [] })).status, 400);
  const f = await api('POST', '/api/factures', c.token, { idPatient: p.user.idUtilisateur, prestations: [{ libelle: 'Consultation', tarif: 15000 }, { libelle: 'Radio', tarif: 8000 }] });
  assert.equal(f.data.montantTotal, 23000);
  assert.equal((await api('POST', `/api/factures/${f.data.idFacture}/prestations`, c.token, { libelle: 'Prise de sang', tarif: 2000 })).data.montantTotal, 25000);
  assert.equal((await api('POST', `/api/factures/${f.data.idFacture}/statut`, c.token, { statut: 'payee' })).data.statut, 'payee');
  assert.equal((await api('POST', `/api/factures/${f.data.idFacture}/statut`, p.token, { statut: 'emise' })).status, 403);
  assert.ok((await api('GET', '/api/factures', p.token)).data.every((x) => x.idPatient === p.user.idUtilisateur));
});

test('administration : création de compte, désactivation, rôles et permissions', async () => {
  const a = await login('admin@medicare.pro');
  const u = await api('POST', '/api/utilisateurs', a.token, { type: 'Medecin', nom: 'Test', prenom: 'Doc', email: 'nouveau@medicare.pro', motDePasse: 'motdepasse1', specialite: 'ORL' });
  assert.equal(u.status, 200);
  assert.equal((await api('POST', '/api/utilisateurs', a.token, { type: 'Medecin', nom: 'T', prenom: 'D', email: 'nouveau@medicare.pro', motDePasse: 'motdepasse1' })).status, 409);
  assert.equal((await api('POST', '/api/utilisateurs', a.token, { type: 'Medecin', nom: 'T', prenom: 'D', email: 'court@medicare.pro', motDePasse: '123' })).status, 400);
  const ok = await api('POST', '/api/login', null, { email: 'nouveau@medicare.pro', motDePasse: 'motdepasse1' });
  assert.equal(ok.status, 200);
  await api('POST', `/api/utilisateurs/${u.data.idUtilisateur}/actif`, a.token, { actif: false });
  assert.equal((await api('POST', '/api/login', null, { email: 'nouveau@medicare.pro', motDePasse: 'motdepasse1' })).status, 403);
  assert.equal((await api('GET', '/api/me', ok.data.token)).status, 401, "le jeton d'un compte désactivé est refusé");
  assert.equal((await api('POST', `/api/utilisateurs/${a.user.idUtilisateur}/actif`, a.token, { actif: false })).status, 400);
  const roles = (await api('GET', '/api/roles', a.token)).data;
  const pharm = roles.find((r) => r.nom === 'Pharmacien');
  await api('PUT', `/api/roles/${pharm.idRole}/permissions`, a.token, { permissions: ['prescription.consulter'] });
  const ph = await login('pharmacien@medicare.pro');
  assert.equal((await api('POST', '/api/prescriptions/1/traiter', ph.token)).status, 403);
  const adminRole = roles.find((r) => r.nom === 'Administrateur');
  assert.equal((await api('PUT', `/api/roles/${adminRole.idRole}/permissions`, a.token, { permissions: [] })).status, 400);
});

test('inscription : compte patient créé, jamais un autre rôle, puis connexion et tableau de bord', async () => {
  const base = { prenom: 'Fatou', nom: 'Ndiaye', dateNaissance: '1995-04-12', telephone: '77 123 45 67', email: 'Fatou.Ndiaye@test.sn', motDePasse: 'motdepasse1', confirmation: 'motdepasse1' };
  const ok = await api('POST', '/api/inscription', null, { ...base, type: 'Administrateur', idRole: 1 });
  assert.equal(ok.status, 200);
  assert.ok(!('token' in ok.data), 'aucune session ouverte : la connexion passe par la page de login');
  const l = await api('POST', '/api/login', null, { email: 'fatou.ndiaye@test.sn', motDePasse: 'motdepasse1' });
  assert.equal(l.status, 200);
  assert.equal(l.data.user.role, 'Patient');
  assert.equal(l.data.user.type, 'Patient');
  assert.equal((await api('GET', '/api/dashboard', l.data.token)).status, 200);
  assert.equal((await api('GET', '/api/utilisateurs', l.data.token)).status, 403);
  const dossier = await api('GET', `/api/patients/${l.data.user.idUtilisateur}/dossier`, l.data.token);
  assert.equal(dossier.status, 200);
  assert.equal(dossier.data.patient.dateNaissance, '1995-04-12');
  assert.equal((await api('POST', '/api/inscription', null, base)).status, 409);
  assert.equal((await api('POST', '/api/inscription', null, { ...base, email: 'a@test.sn', confirmation: 'autre' })).status, 400);
  assert.equal((await api('POST', '/api/inscription', null, { ...base, email: 'b@test.sn', motDePasse: 'court', confirmation: 'court' })).status, 400);
  assert.equal((await api('POST', '/api/inscription', null, { ...base, email: 'c@test.sn', dateNaissance: '2999-01-01' })).status, 400);
});

test('visioconférence Jitsi : salle imprévisible réservée aux deux participants, CSP limitée au domaine Jitsi', async () => {
  const med = await login('medecin@medicare.pro'), pat = await login('patient@medicare.pro'), autre = await login('patient2@medicare.pro');
  const t = await api('POST', '/api/tele/demarrer', med.token, { idPatient: pat.user.idUtilisateur });
  assert.equal(t.status, 200);
  const dMed = await api('GET', `/api/tele/${t.data.idConsultation}`, med.token);
  const dPat = await api('GET', `/api/tele/${t.data.idConsultation}`, pat.token);
  assert.equal(dMed.data.visio.domain, 'meet.jit.si');
  assert.match(dMed.data.visio.room, /^medicare-pro-sess-[0-9a-f]{12}$/);
  assert.ok(!dMed.data.visio.room.endsWith('-' + t.data.idConsultation), "le nom de salle n'est pas l'identifiant de consultation");
  assert.equal(dPat.data.visio.room, dMed.data.visio.room, 'les deux participants rejoignent la même salle');
  assert.equal((await api('GET', `/api/tele/${t.data.idConsultation}`, autre.token)).status, 403, 'un autre patient ne reçoit pas le nom de salle');
  const csp = (await fetch(BASE + '/')).headers.get('content-security-policy');
  assert.match(csp, /frame-src https:\/\/meet\.jit\.si;/);
  assert.match(csp, /default-src 'self'/);
});

test('rendez-vous : type consultation / téléconsultation, gestion par le médecin, démarrage de la salle', async () => {
  const med = await login('medecin@medicare.pro'), pat = await login('patient@medicare.pro'), autre = await login('patient2@medicare.pro');
  const idM = med.user.idUtilisateur;
  // le patient choisit le type ; un type inconnu est refusé ; sans type -> consultation
  const bad = await api('POST', '/api/rdv', pat.token, { idMedecin: idM, dateHeure: future(30, 9), motif: 'Test', type: 'domicile' });
  assert.equal(bad.status, 400);
  const dflt = await api('POST', '/api/rdv', pat.token, { idMedecin: idM, dateHeure: future(30, 9), motif: 'Contrôle' });
  assert.equal(dflt.data.typeRdv, 'consultation');
  const tele = await api('POST', '/api/rdv', pat.token, { idMedecin: idM, dateHeure: future(30, 10), motif: 'Suivi vidéo', type: 'teleconsultation' });
  assert.equal(tele.status, 200); assert.equal(tele.data.typeRdv, 'teleconsultation'); assert.equal(tele.data.statut, 'planifie');
  const id = tele.data.idRdv;
  // le patient ne gère pas : ni confirmer, ni reporter, ni démarrer l'appel
  assert.equal((await api('POST', `/api/rdv/${id}/confirmer`, pat.token)).status, 403);
  assert.equal((await api('POST', `/api/rdv/${id}/reporter`, pat.token, { dateHeure: future(31, 10) })).status, 403);
  assert.equal((await api('POST', '/api/tele/demarrer', pat.token, { idRdv: id })).status, 403);
  // le médecin confirme, puis reporte (conflit refusé sur un créneau occupé, accepté sur un créneau libre)
  assert.equal((await api('POST', `/api/rdv/${id}/confirmer`, med.token)).data.statut, 'confirme');
  assert.equal((await api('POST', `/api/rdv/${id}/reporter`, med.token, { dateHeure: future(30, 9, 15) })).status, 409);
  const rep = await api('POST', `/api/rdv/${id}/reporter`, med.token, { dateHeure: future(31, 10) });
  assert.equal(rep.status, 200); assert.equal(rep.data.statut, 'planifie', 'un rendez-vous reporté doit être reconfirmé');
  // un consultation « en cabinet » ne peut pas ouvrir de salle vidéo
  assert.equal((await api('POST', '/api/tele/demarrer', med.token, { idRdv: dflt.data.idRdv })).status, 400);
  // démarrage de la salle depuis le rendez-vous : une seule fois, et le patient la voit dans sa liste de rendez-vous
  const salle = await api('POST', '/api/tele/demarrer', med.token, { idRdv: id });
  assert.equal(salle.status, 200);
  assert.equal((await api('POST', '/api/tele/demarrer', med.token, { idRdv: id })).status, 409);
  const vu = (await api('GET', '/api/rdv', pat.token)).data.find((r) => r.idRdv === id);
  assert.equal(vu.teleStatut, 'en_cours'); assert.equal(vu.idConsultation, salle.data.idConsultation);
  assert.equal((await api('GET', `/api/tele/${salle.data.idConsultation}`, autre.token)).status, 403);
  // terminer l'appel clôt le rendez-vous lié
  assert.equal((await api('POST', `/api/tele/${salle.data.idConsultation}/terminer`, med.token)).status, 200);
  assert.equal((await api('GET', '/api/rdv', med.token)).data.find((r) => r.idRdv === id).statut, 'termine');
});
