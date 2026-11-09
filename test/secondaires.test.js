'use strict';
// Tests des fonctionnalités secondaires : hospitalisations, lits, pharmacie, analyses, statistiques, exports.
// Comme api.test.js, ces tests réinitialisent la base désignée par DATABASE_URL : utilisez une base de test.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const PORT = 3700 + Math.floor(Math.random() * 300);
const BASE = `http://localhost:${PORT}`;
const env = { ...process.env, PORT: String(PORT), MEDICARE_SECRET: 'test-secret' };
let proc;

async function api(method, url, token, body) {
  const r = await fetch(BASE + url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const ct = r.headers.get('content-type') || '';
  const data = ct.includes('json') ? await r.json() : ct.startsWith('text/') ? await r.text() : await r.arrayBuffer();
  return { status: r.status, data, headers: r.headers };
}
const login = async (email) => (await api('POST', '/api/login', null, { email, motDePasse: 'medicare123' })).data;
const U = {};
const who = async (email) => (U[email] ||= await login(email));

before(async () => {
  const seed = spawnSync('node', [path.join(ROOT, 'server/seed.js'), '--reset'], { env, stdio: 'ignore' });
  assert.equal(seed.status, 0, 'le seed doit réussir');
  proc = spawn('node', [path.join(ROOT, 'server/index.js')], { env, stdio: 'ignore' });
  for (let i = 0; i < 40; i++) { try { await fetch(BASE + '/'); return; } catch { await new Promise((r) => setTimeout(r, 150)); } }
  throw new Error('Serveur non démarré');
});
after(async () => { if (proc) { proc.kill(); await new Promise((r) => { proc.on('exit', r); setTimeout(r, 1000); }); } });

const idOf = async (email) => (await who(email)).user.idUtilisateur;
const litId = async (token, chambre, lit) => {
  const ch = (await api('GET', '/api/chambres', token)).data.find((c) => c.numero === chambre);
  return ch.lits.find((l) => l.numero === lit).idLit;
};

test('données de démonstration et nouvelles permissions', async () => {
  const med = await who('medecin@medicare.pro');
  assert.ok(med.user.permissions.includes('hospitalisation.gerer'));
  const adm = await who('admin@medicare.pro');
  assert.ok(adm.user.permissions.includes('lit.gerer'));
  assert.ok(!adm.user.permissions.includes('hospitalisation.consulter'), "l'administrateur ne voit pas les patients hospitalisés");
  const hosp = (await api('GET', '/api/hospitalisations?statut=active', med.token)).data;
  assert.equal(hosp.length, 1);
  assert.equal(hosp[0].chambreNumero, '201');
});

test('hospitalisation : admission, lit unique, patient unique, affectation, suivi, sortie', async () => {
  const med = await who('medecin@medicare.pro'), inf = await who('infirmier@medicare.pro'), pat = await who('patient@medicare.pro');
  const p3 = await idOf('patient3@medicare.pro');
  assert.equal((await api('POST', '/api/hospitalisations', pat.token, { idPatient: p3, motif: 'x' })).status, 403);
  assert.equal((await api('POST', '/api/hospitalisations', med.token, { idPatient: p3 })).status, 400, 'motif obligatoire');

  const lit301 = await litId(med.token, '301', 'L1');
  const adm = await api('POST', '/api/hospitalisations', med.token, { idPatient: p3, motif: 'Bilan et observation', idLit: lit301 });
  assert.equal(adm.status, 200);
  assert.equal(adm.data.statut, 'active');
  assert.equal(adm.data.chambreNumero, '301');
  const id = adm.data.idHospitalisation;

  assert.equal((await api('POST', '/api/hospitalisations', med.token, { idPatient: p3, motif: 'doublon' })).status, 409, 'un seul séjour actif par patient');
  const p1 = await idOf('patient@medicare.pro');
  assert.equal((await api('POST', '/api/hospitalisations', med.token, { idPatient: p1, motif: 'Lit déjà pris', idLit: lit301 })).status, 409, 'lit occupé');
  const horsService = await litId(med.token, '102', 'L2');
  assert.equal((await api('POST', '/api/hospitalisations', med.token, { idPatient: p1, motif: 'Lit HS', idLit: horsService })).status, 409, 'lit hors service');
  assert.equal((await api('GET', '/api/hospitalisations?statut=active', med.token)).data.filter((h) => h.idPatient === p1).length, 0, 'un échec ne crée rien');

  // affectation / transfert
  const lit202 = await litId(med.token, '202', 'L1');
  assert.equal((await api('POST', `/api/hospitalisations/${id}/affecter`, inf.token, { idLit: lit301 })).status, 400, 'déjà dans ce lit');
  const tr = await api('POST', `/api/hospitalisations/${id}/affecter`, inf.token, { idLit: lit202 });
  assert.equal(tr.status, 200);
  assert.equal(tr.data.chambreNumero, '202');
  const libres = (await api('GET', '/api/lits?disponibles=1', med.token)).data;
  assert.ok(libres.some((l) => l.idLit === lit301), 'le lit quitté est libéré');
  assert.ok(!libres.some((l) => l.idLit === lit202), 'le lit occupé est exclu');
  assert.ok(!libres.some((l) => l.idLit === horsService), 'un lit hors service est exclu');

  // suivi
  assert.equal((await api('POST', `/api/hospitalisations/${id}/suivi`, inf.token, { contenu: 'Fièvre', temperature: 60 })).status, 400);
  assert.equal((await api('POST', `/api/hospitalisations/${id}/suivi`, inf.token, { contenu: 'Tension', tension: 'abc' })).status, 400);
  assert.equal((await api('POST', `/api/hospitalisations/${id}/suivi`, inf.token, { contenu: '' })).status, 400);
  assert.equal((await api('POST', `/api/hospitalisations/${id}/suivi`, inf.token, { contenu: 'RAS', temperature: '37,2', pouls: 78, tension: '12/8', saturation: 98 })).status, 200);
  const detail = (await api('GET', `/api/hospitalisations/${id}`, med.token)).data;
  assert.deepEqual(detail.suivis.map((s) => s.type).sort(), ['admission', 'note', 'transfert']);
  assert.equal(detail.suivis.find((s) => s.type === 'note').temperature, 37.2);

  // sortie : réservée au médecin
  assert.equal((await api('POST', `/api/hospitalisations/${id}/sortie`, inf.token, { resume: 'ok' })).status, 403);
  assert.equal((await api('POST', `/api/hospitalisations/${id}/sortie`, med.token, {})).status, 400);
  const out = await api('POST', `/api/hospitalisations/${id}/sortie`, med.token, { resume: 'Retour à domicile.' });
  assert.equal(out.status, 200);
  assert.equal(out.data.statut, 'terminee');
  assert.ok(out.data.dateSortie);
  assert.equal((await api('POST', `/api/hospitalisations/${id}/sortie`, med.token, { resume: 'encore' })).status, 400);
  assert.equal((await api('POST', `/api/hospitalisations/${id}/suivi`, inf.token, { contenu: 'tardif' })).status, 400);
  assert.ok((await api('GET', '/api/lits?disponibles=1', med.token)).data.some((l) => l.idLit === lit202), 'lit libéré à la sortie');
  // le patient peut être hospitalisé de nouveau
  assert.equal((await api('POST', '/api/hospitalisations', med.token, { idPatient: p3, motif: 'Nouveau séjour' })).status, 200);
});

test('hospitalisation : un patient ne voit que ses séjours', async () => {
  const p4 = await who('patient4@medicare.pro'), p1 = await who('patient@medicare.pro'), med = await who('medecin@medicare.pro');
  const mine = (await api('GET', '/api/hospitalisations', p4.token)).data;
  assert.ok(mine.length >= 1 && mine.every((h) => h.idPatient === p4.user.idUtilisateur));
  assert.equal((await api('GET', '/api/hospitalisations', p1.token)).data.length, 0);
  assert.equal((await api('GET', `/api/hospitalisations/${mine[0].idHospitalisation}`, p1.token)).status, 403);
  assert.equal((await api('GET', `/api/hospitalisations?patient=${p4.user.idUtilisateur}`, p1.token)).data.length, 0, 'le paramètre patient est ignoré pour un patient');
  assert.equal((await api('GET', '/api/chambres', p4.token)).status, 403);
  assert.equal((await api('GET', '/api/hospitalisations/99999', med.token)).status, 404);
  const dash = (await api('GET', '/api/dashboard', p4.token)).data;
  assert.ok(dash.hospitalisation && dash.hospitalisation.chambreNumero);
});

test('chambres et lits : création, doublon, lit hors service, confidentialité', async () => {
  const adm = await who('admin@medicare.pro'), med = await who('medecin@medicare.pro'), p1 = await who('patient@medicare.pro');
  assert.equal((await api('POST', '/api/chambres', med.token, { numero: '999', capacite: 1 })).status, 403);
  assert.equal((await api('POST', '/api/chambres', adm.token, { numero: '401', type: 'Double', service: 'Pédiatrie', capacite: 3 })).status, 200);
  assert.equal((await api('POST', '/api/chambres', adm.token, { numero: '401', capacite: 1 })).status, 409);
  assert.equal((await api('POST', '/api/chambres', adm.token, { numero: '402', capacite: 0 })).status, 400);
  const ch = (await api('GET', '/api/chambres', adm.token)).data;
  const c401 = ch.find((c) => c.numero === '401');
  assert.equal(c401.lits.length, 3);
  assert.equal((await api('POST', `/api/chambres/${c401.idChambre}/lits`, adm.token)).status, 200);
  // lit occupé : pas de mise hors service
  const occupe = ch.flatMap((c) => c.lits).find((l) => l.occupe);
  assert.equal((await api('POST', `/api/lits/${occupe.idLit}/actif`, adm.token, { actif: false })).status, 409);
  assert.equal((await api('POST', `/api/lits/${c401.lits[0].idLit}/actif`, adm.token, { actif: false })).status, 200);
  // l'administrateur voit l'occupation sans l'identité des patients ; le médecin la voit
  assert.ok(ch.flatMap((c) => c.lits).every((l) => !('patient' in l)));
  assert.ok((await api('GET', '/api/chambres', med.token)).data.flatMap((c) => c.lits).some((l) => l.patient));
  assert.equal((await api('GET', '/api/chambres', p1.token)).status, 403);
});

test("résultats d'analyses : saisie par le personnel, consultation par le patient concerné", async () => {
  const inf = await who('infirmier@medicare.pro'), p1 = await who('patient@medicare.pro'), p2 = await who('patient2@medicare.pro'), ph = await who('pharmacien@medicare.pro');
  assert.equal((await api('POST', '/api/analyses', p1.token, { idPatient: p1.user.idUtilisateur, libelle: 'x', valeur: '1' })).status, 403);
  assert.equal((await api('POST', '/api/analyses', ph.token, { idPatient: p1.user.idUtilisateur, libelle: 'x', valeur: '1' })).status, 403);
  assert.equal((await api('POST', '/api/analyses', inf.token, { idPatient: p1.user.idUtilisateur, libelle: 'Ferritine' })).status, 400, 'valeur obligatoire');
  assert.equal((await api('POST', '/api/analyses', inf.token, { idPatient: p1.user.idUtilisateur, libelle: 'Ferritine', valeur: '5', dateAnalyse: '2999-01-01' })).status, 400, 'date future refusée');
  const ok = await api('POST', '/api/analyses', inf.token, { idPatient: p1.user.idUtilisateur, categorie: 'Biochimie', libelle: 'Ferritine', valeur: '5', unite: 'µg/L', reference: '15 – 150', interpretation: 'critique' });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.interpretation, 'critique');
  const mine = (await api('GET', '/api/analyses', p1.token)).data;
  assert.ok(mine.length >= 3 && mine.some((a) => a.libelle === 'Ferritine'));
  const autre = (await api('GET', `/api/analyses?patient=${p1.user.idUtilisateur}`, p2.token)).data;
  assert.ok(autre.every((a) => a.libelle !== 'Ferritine'), 'un patient ne lit jamais les analyses d\'un autre');
  assert.equal((await api('GET', '/api/analyses', inf.token)).status, 400, 'le personnel doit préciser le patient');
  assert.equal((await api('GET', `/api/analyses?patient=${p1.user.idUtilisateur}`, inf.token)).data.length, mine.length);
  assert.equal((await api('GET', `/api/analyses?patient=${p1.user.idUtilisateur}`, ph.token)).status, 403);
});

test('pharmacie : stock, mouvements, délivrance partielle et traçabilité', async () => {
  const ph = await who('pharmacien@medicare.pro'), med = await who('medecin@medicare.pro'), p1 = await who('patient@medicare.pro');
  assert.equal((await api('GET', '/api/pharmacie/stock', med.token)).status, 403);
  const stock = (await api('GET', '/api/pharmacie/stock', ph.token)).data;
  assert.equal(stock.find((m) => m.nom === 'Ventoline').etat, 'bas');
  assert.equal(stock.find((m) => m.nom === 'Metformine Mylan').etat, 'rupture');
  assert.equal(stock.find((m) => m.nom === 'Doliprane').etat, 'ok');

  const created = await api('POST', '/api/pharmacie/medicaments', ph.token, { nom: 'Test-Pharma', dosage: '10 mg', prixUnitaire: 100, stock: 1, seuilAlerte: 2 });
  assert.equal(created.status, 200);
  const id = created.data.idMedicament;
  assert.equal((await api('POST', '/api/pharmacie/medicaments', ph.token, { nom: 'X', stock: -4 })).status, 400);
  const mv = (type, quantite) => api('POST', `/api/pharmacie/medicaments/${id}/mouvement`, ph.token, { type, quantite, motif: 'test' });
  assert.equal((await mv('sortie', 5)).status, 400, 'stock insuffisant');
  assert.equal((await mv('entree', 0)).status, 400);
  assert.equal((await mv('entree', 4)).data.stock, 5);
  assert.equal((await mv('sortie', 2)).data.stock, 3);
  assert.equal((await mv('ajustement', 8)).data.stock, 8);
  assert.equal((await mv('ajustement', 8)).status, 400, 'ajustement sans effet');
  assert.equal((await mv('ajustement', 1)).data.stock, 1);
  const mouv = (await api('GET', '/api/pharmacie/mouvements', ph.token)).data.filter((m) => m.medicament === 'Test-Pharma');
  assert.deepEqual(mouv.map((m) => m.quantite).reverse(), [1, 4, -2, 5, -7], 'un mouvement par opération, signé');

  // une prescription demande 3 unités alors qu'il n'y en a qu'1 : délivrance partielle
  const cons = (await api('POST', '/api/consultations', med.token, { idPatient: p1.user.idUtilisateur, motif: 'Test pharmacie' })).data;
  const presc = (await api('POST', '/api/prescriptions', med.token, { idConsultation: cons.idConsultation, lignes: [{ idMedicament: id, posologie: '1/j', duree: 3, quantite: 3 }] })).data;
  assert.equal((await api('POST', `/api/prescriptions/${presc.idPrescription}/ordonnance`, med.token)).status, 200);
  const done = await api('POST', `/api/prescriptions/${presc.idPrescription}/traiter`, ph.token);
  assert.equal(done.status, 200);
  assert.equal(done.data.statut, 'traitee');
  assert.equal(done.data.lignes[0].quantiteDelivree, 1);
  assert.equal((await api('GET', '/api/pharmacie/stock', ph.token)).data.find((m) => m.idMedicament === id).etat, 'rupture');
  assert.equal((await api('POST', `/api/prescriptions/${presc.idPrescription}/traiter`, ph.token)).status, 400, 'pas de double délivrance');
  const liv = (await api('GET', '/api/pharmacie/delivrances', ph.token)).data.find((d) => d.idPrescription === presc.idPrescription);
  assert.equal(liv.lignes[0].quantite, 3);
  assert.equal(liv.lignes[0].quantiteDelivree, 1);
  assert.ok(liv.dateDelivrance && liv.pharmacien);
});

test('statistiques : indicateurs selon le rôle, refus aux autres', async () => {
  for (const [email, ids] of [['admin@medicare.pro', ['rdv-mois', 'adm-mois', 'comptes']], ['medecin@medicare.pro', ['cons-mois', 'diag']], ['comptable@medicare.pro', ['ca-mois', 'fact-statut']]]) {
    const r = await api('GET', '/api/statistiques', (await who(email)).token);
    assert.equal(r.status, 200, email);
    assert.ok(r.data.kpis.length >= 4);
    for (const id of ids) assert.ok(r.data.charts.some((c) => c.id === id), `${email} : graphique ${id}`);
    for (const c of r.data.charts.filter((c) => c.kind === 'bars')) assert.equal(c.data.length, 6, 'six derniers mois');
    assert.ok(r.data.charts.every((c) => c.data.every((d) => Number.isFinite(d.value))));
  }
  const adm = (await api('GET', '/api/statistiques', (await who('admin@medicare.pro')).token)).data;
  assert.match(String(adm.kpis.find((k) => k.label.startsWith("Taux d'occupation")).value), /^\d+ %$/);
  assert.equal((await api('GET', '/api/statistiques', (await who('patient@medicare.pro')).token)).status, 403);
  assert.equal((await api('GET', '/api/statistiques', (await who('pharmacien@medicare.pro')).token)).status, 403);
  assert.equal((await api('GET', '/api/statistiques')).status, 401);
});

test('exports CSV : droits par rôle, format Excel, neutralisation des formules', async () => {
  const adm = await who('admin@medicare.pro'), med = await who('medecin@medicare.pro'), cpt = await who('comptable@medicare.pro'), pat = await who('patient@medicare.pro');
  assert.equal((await api('GET', '/api/export', pat.token)).status, 403);
  assert.deepEqual((await api('GET', '/api/export', cpt.token)).data.map((e) => e.type), ['factures']);
  assert.ok((await api('GET', '/api/export', med.token)).data.some((e) => e.type === 'hospitalisations'));

  const users = await api('GET', '/api/export/utilisateurs', adm.token);
  assert.equal(users.status, 200);
  assert.match(users.headers.get('content-type'), /text\/csv/);
  assert.match(users.headers.get('content-disposition'), /attachment/);
  const brut = Buffer.from(await (await fetch(BASE + '/api/export/utilisateurs', { headers: { authorization: 'Bearer ' + adm.token } })).arrayBuffer());
  assert.deepEqual([...brut.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'BOM UTF-8 pour Excel');
  assert.ok(users.data.startsWith('ID;Nom;Prénom;E-mail'), 'en-têtes (le BOM est retiré par fetch)');
  assert.ok(users.data.includes('admin@medicare.pro'));
  assert.ok(!/motDePasse|pbkdf2/i.test(users.data), 'jamais de mot de passe');

  assert.equal((await api('GET', '/api/export/factures', med.token)).status, 403);
  assert.equal((await api('GET', '/api/export/utilisateurs', med.token)).status, 403);
  assert.equal((await api('GET', '/api/export/inconnu', adm.token)).status, 404);
  assert.equal((await api('GET', '/api/export/__proto__', adm.token)).status, 404);
  assert.ok((await api('GET', '/api/export/factures', cpt.token)).data.includes('FAC-2026-0001'));
  assert.equal((await api('GET', '/api/export/lits', adm.token)).data.includes('Awa'), false, 'pas de nom de patient dans les lits');

  const email = `csv${Date.now()}@test.fr`;
  assert.equal((await api('POST', '/api/utilisateurs', adm.token, { type: 'Patient', nom: '=HYPERLINK("http://x")', prenom: 'Test', email, motDePasse: 'motdepasse8' })).status, 200);
  const pats = (await api('GET', '/api/export/patients', med.token)).data;
  assert.ok(pats.includes(`"'=HYPERLINK(""http://x"")"`), 'cellule commençant par = neutralisée et guillemets échappés');
  const rdv = (await api('GET', '/api/export/rendezvous', med.token)).data.trim().split('\r\n');
  assert.ok(rdv.length > 1);
  assert.ok(rdv.slice(1).every((l) => l.includes('Sarr')), 'un médecin n\'exporte que ses rendez-vous');
});

test('migration : le seed relancé est sans effet et les permissions retirées ne reviennent pas', async () => {
  const again = spawnSync('node', [path.join(ROOT, 'server/seed.js')], { env, encoding: 'utf8' });
  assert.equal(again.status, 0);
  assert.match(again.stdout, /déjà initialisée/);
  const adm = await who('admin@medicare.pro');
  const roles = (await api('GET', '/api/roles', adm.token)).data;
  const cpt = roles.find((r) => r.nom === 'Comptable');
  const sans = cpt.permissions.filter((p) => p !== 'document.exporter');
  assert.equal((await api('PUT', `/api/roles/${cpt.idRole}/permissions`, adm.token, { permissions: sans })).status, 200);
  assert.equal(spawnSync('node', [path.join(ROOT, 'server/seed.js')], { env }).status, 0);
  const apres = (await api('GET', '/api/roles', adm.token)).data.find((r) => r.nom === 'Comptable');
  assert.ok(!apres.permissions.includes('document.exporter'), 'le choix de l\'administrateur est respecté');
});
