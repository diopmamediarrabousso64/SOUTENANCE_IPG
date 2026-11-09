'use strict';
// Tests du dossier médical enrichi : informations générales, antécédents, allergies, constantes vitales.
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
const dossier = async (viewer, patient) => (await api('GET', `/api/patients/${await idOf(patient)}/dossier`, (await who(viewer)).token)).data;

test('données de démonstration : contact, allergies qualifiées, statut global, permissions', async () => {
  const med = await who('medecin@medicare.pro'), pat = await who('patient@medicare.pro'), ph = await who('pharmacien@medicare.pro');
  assert.ok(med.user.permissions.includes('constante.saisir'));
  assert.ok(pat.user.permissions.includes('constante.consulter') && !pat.user.permissions.includes('constante.saisir'));
  assert.ok(!ph.user.permissions.includes('constante.consulter'));
  const d = await dossier('medecin@medicare.pro', 'patient@medicare.pro');
  assert.equal(d.patient.sexe, 'Féminin');
  assert.ok(d.patient.contactNom && d.patient.contactLien && d.patient.contactTelephone);
  assert.equal(d.statutAllergies, 'renseigne');
  const pen = d.allergies.find((a) => a.substance === 'Pénicilline');
  assert.deepEqual([pen.type, pen.statut, pen.source], ['medicamenteuse', 'confirmee', 'document']);
  assert.equal((await dossier('medecin@medicare.pro', 'patient3@medicare.pro')).statutAllergies, 'aucune_connue');
  const p4 = await dossier('medecin@medicare.pro', 'patient4@medicare.pro');
  assert.ok(p4.allergies.some((a) => a.statut === 'suspectee'));
  assert.ok(p4.antecedents.some((a) => a.type === 'Familial' && a.observation));
});

test('informations générales : le patient modifie les siennes, le personnel autorisé aussi, validations', async () => {
  const pat = await who('patient@medicare.pro'), med = await who('medecin@medicare.pro'), inf = await who('infirmier@medicare.pro'), p2 = await idOf('patient2@medicare.pro');
  const id = pat.user.idUtilisateur;
  const ok = await api('PUT', `/api/patients/${id}/informations`, pat.token, { adresse: 'Dakar, Almadies', telephone: '+221 77 555 55 55', contactNom: 'Fall Binta', contactLien: 'Sœur', contactTelephone: '+221 77 222 22 22', sexe: 'Féminin' });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.patient.adresse, 'Dakar, Almadies');
  assert.equal(ok.data.patient.telephone, '+221 77 555 55 55');
  assert.equal(ok.data.patient.contactNom, 'Fall Binta');
  assert.equal((await api('PUT', `/api/patients/${p2}/informations`, pat.token, { adresse: 'x' })).status, 403, 'un patient ne modifie pas le dossier d\'un autre');
  assert.equal((await api('PUT', `/api/patients/${p2}/informations`, inf.token, { adresse: 'x' })).status, 403, "l'infirmier ne modifie pas l'identité");
  assert.equal((await api('PUT', `/api/patients/${p2}/informations`, med.token, { adresse: 'Dakar, Médina' })).status, 200);
  assert.equal((await api('PUT', `/api/patients/${id}/informations`, pat.token, { sexe: 'Robot' })).status, 400);
  assert.equal((await api('PUT', `/api/patients/${id}/informations`, pat.token, { telephone: 'abc' })).status, 400);
  assert.equal((await api('PUT', `/api/patients/${id}/informations`, pat.token, { dateNaissance: '2999-01-01' })).status, 400);
  assert.equal((await api('PUT', `/api/patients/${id}/informations`, pat.token, { dateNaissance: '1988-02-31' })).status, 400);
  assert.equal((await api('PUT', `/api/patients/${id}/informations`, pat.token, { contactNom: 'x'.repeat(81) })).status, 400);
  assert.equal((await api('PUT', `/api/patients/${id}/informations`, null, {})).status, 401);
});

test('allergies : type, statut, source, statut global « aucune allergie connue » / « non renseignée »', async () => {
  const med = await who('medecin@medicare.pro'), pat = await who('patient@medicare.pro');
  const p3 = await idOf('patient3@medicare.pro'), p1 = pat.user.idUtilisateur;
  const url = (id) => `/api/patients/${id}/dossier/completer`;
  assert.equal((await api('POST', url(p1), pat.token, { allergie: { substance: 'x' } })).status, 403);
  assert.equal((await api('POST', url(p1), med.token, { allergie: { substance: 'Pollen', type: 'inconnu' } })).status, 400);
  assert.equal((await api('POST', url(p1), med.token, { allergie: { substance: 'Pollen', statut: 'peut-etre' } })).status, 400);
  assert.equal((await api('POST', url(p1), med.token, { allergie: { substance: 'Pollen', source: 'rumeur' } })).status, 400);
  assert.equal((await api('POST', url(p1), med.token, { allergie: { substance: '  ' } })).status, 400);
  assert.equal((await api('POST', url(p1), med.token, { statutAllergies: 'aucune_connue' })).status, 409, 'impossible avec des allergies enregistrées');
  const add = await api('POST', url(p1), med.token, { allergie: { substance: 'Pollen de graminées', type: 'autre', statut: 'suspectee', source: 'patient', reaction: 'Rhinite', gravite: 'Légère' } });
  assert.equal(add.status, 200);
  const pollen = add.data.allergies.find((a) => a.substance === 'Pollen de graminées');
  assert.deepEqual([pollen.type, pollen.statut, pollen.source, pollen.gravite], ['autre', 'suspectee', 'patient', 'Légère']);
  assert.equal(pollen.dateDeclaration, new Date().toISOString().slice(0, 10));
  // confirmer
  const conf = await api('POST', `/api/allergies/${pollen.idAllergie}/statut`, med.token, { statut: 'confirmee' });
  assert.equal(conf.data.allergies.find((a) => a.idAllergie === pollen.idAllergie).statut, 'confirmee');
  assert.equal((await api('POST', `/api/allergies/${pollen.idAllergie}/statut`, pat.token, { statut: 'suspectee' })).status, 403);
  assert.equal((await api('POST', `/api/allergies/${pollen.idAllergie}/statut`, med.token, { statut: 'bof' })).status, 400);
  assert.equal((await api('POST', '/api/allergies/999999/statut', med.token, { statut: 'confirmee' })).status, 404);
  // statut global : « non renseignée » -> « aucune connue » -> ajout d'allergie repasse à « renseigné »
  const nouveau = await api('POST', '/api/inscription', null, { prenom: 'Test', nom: 'Dossier', email: 'dossier.test@example.com', dateNaissance: '1990-01-01', motDePasse: 'motdepasse1' });
  assert.equal(nouveau.status, 200);
  const nid = (await api('POST', '/api/login', null, { email: 'dossier.test@example.com', motDePasse: 'motdepasse1' })).data.user.idUtilisateur;
  assert.equal((await api('GET', `/api/patients/${nid}/dossier`, med.token)).data.statutAllergies, 'non_renseigne');
  assert.equal((await api('POST', url(nid), med.token, { statutAllergies: 'aucune_connue' })).data.statutAllergies, 'aucune_connue');
  assert.equal((await api('POST', url(nid), med.token, { allergie: { substance: 'Latex' } })).data.statutAllergies, 'renseigne');
  assert.equal((await dossier('medecin@medicare.pro', 'patient3@medicare.pro')).statutAllergies, 'aucune_connue');
  assert.ok(p3);
});

test('antécédents : types, date de diagnostic, observation', async () => {
  const med = await who('medecin@medicare.pro'), p1 = await idOf('patient@medicare.pro');
  const url = `/api/patients/${p1}/dossier/completer`;
  const ok = await api('POST', url, med.token, { antecedent: { type: 'Chirurgical', description: 'Cholécystectomie', date: '2020', observation: 'Détails à renseigner' } });
  assert.equal(ok.status, 200);
  const a = ok.data.antecedents.find((x) => x.description === 'Cholécystectomie');
  assert.deepEqual([a.type, a.date, a.observation], ['Chirurgical', '2020', 'Détails à renseigner']);
  assert.equal((await api('POST', url, med.token, { antecedent: { description: 'x', type: 'Magique' } })).status, 400);
  assert.equal((await api('POST', url, med.token, { antecedent: { description: 'x', date: '2999' } })).status, 400);
  assert.equal((await api('POST', url, med.token, { antecedent: { description: 'x', date: '2020-13-40' } })).status, 400);
  assert.equal((await api('POST', url, med.token, { antecedent: { description: '' } })).status, 400);
  assert.equal((await api('POST', url, med.token, { antecedent: { description: 'x'.repeat(201) } })).status, 400);
  const hosp = await api('POST', url, med.token, { antecedent: { type: 'Hospitalisation', description: 'Pneumonie', date: '2018-03-12' } });
  assert.equal(hosp.status, 200);
  assert.equal((await api('POST', url, med.token, { groupeSanguin: 'Z+' })).status, 400);
});

test('constantes vitales : saisie par le personnel, validations, ordre, auteur, contexte', async () => {
  const inf = await who('infirmier@medicare.pro'), med = await who('medecin@medicare.pro'), pat = await who('patient@medicare.pro'), ph = await who('pharmacien@medicare.pro');
  const p1 = pat.user.idUtilisateur, url = `/api/patients/${p1}/constantes`;
  assert.equal((await api('POST', url, pat.token, { poids: 60 })).status, 403, 'le patient ne saisit pas');
  assert.equal((await api('POST', url, ph.token, { poids: 60 })).status, 403);
  assert.equal((await api('POST', url, null, { poids: 60 })).status, 401);
  assert.equal((await api('POST', url, inf.token, {})).status, 400, 'au moins une mesure');
  assert.equal((await api('POST', url, inf.token, { temperature: 50 })).status, 400);
  assert.equal((await api('POST', url, inf.token, { temperature: 'chaud' })).status, 400);
  assert.equal((await api('POST', url, inf.token, { systolique: 120 })).status, 400, 'tension incomplète');
  assert.equal((await api('POST', url, inf.token, { systolique: 80, diastolique: 90 })).status, 400, 'systolique > diastolique');
  assert.equal((await api('POST', url, inf.token, { frequenceCardiaque: 75.5 })).status, 400, 'entier');
  assert.equal((await api('POST', url, inf.token, { saturation: 101 })).status, 400);
  assert.equal((await api('POST', url, inf.token, { poids: 0 })).status, 400);
  assert.equal((await api('POST', url, inf.token, { poids: 60, dateMesure: new Date(Date.now() + 86400000 * 3).toISOString() })).status, 400, 'date future');
  assert.equal((await api('POST', url, inf.token, { poids: 60, dateMesure: 'hier' })).status, 400);
  assert.equal((await api('POST', url, inf.token, { poids: 60, contexte: 'x'.repeat(201) })).status, 400);
  assert.equal((await api('POST', '/api/patients/999999/constantes', inf.token, { poids: 60 })).status, 404);

  const r = await api('POST', url, inf.token, { temperature: '37,2', systolique: 120, diastolique: 80, frequenceCardiaque: 75, frequenceRespiratoire: 16, saturation: 98, poids: '65,5', taille: 170, contexte: 'Consultation de contrôle' });
  assert.equal(r.status, 200);
  assert.equal(r.data.temperature, 37.2);
  assert.equal(r.data.poids, 65.5);
  assert.equal(r.data.auteur, 'Moussa Fall');
  assert.equal(r.data.contexte, 'Consultation de contrôle');
  const ancienne = await api('POST', url, med.token, { poids: 62, dateMesure: '2020-01-15T10:00:00Z', contexte: 'Ancienne mesure' });
  assert.equal(ancienne.status, 200);

  for (const tok of [pat.token, med.token]) {
    const list = (await api('GET', url, tok)).data;
    assert.ok(list.length >= 8);
    assert.ok(list.every((m, i) => i === 0 || list[i - 1].dateMesure >= m.dateMesure), 'tri antichronologique');
    assert.equal(list[list.length - 1].contexte, 'Ancienne mesure');
    assert.ok(list.every((m) => m.auteur && m.dateMesure));
  }
  assert.equal((await api('GET', `/api/patients/${await idOf('patient2@medicare.pro')}/constantes`, pat.token)).status, 403, 'un patient ne voit pas celles des autres');
  assert.equal((await api('GET', url, ph.token)).status, 403);
  assert.equal((await api('GET', url)).status, 401);
});

test('constantes : la tension et le poids de démonstration permettent un suivi dans le temps', async () => {
  const med = await who('medecin2@medicare.pro'), p4 = await idOf('patient4@medicare.pro');
  const list = (await api('GET', `/api/patients/${p4}/constantes`, med.token)).data;
  const tens = list.filter((m) => m.systolique).reverse();
  assert.ok(tens.length >= 5 && tens.every((m) => m.diastolique < m.systolique));
  assert.ok(list.filter((m) => m.poids).length >= 4);
  assert.ok(list.some((m) => m.contexte === 'Hospitalisation'));
});

test('migration : relancer le seed est sans effet et ne duplique pas les mesures', async () => {
  const before = (await api('GET', `/api/patients/${await idOf('patient@medicare.pro')}/constantes`, (await who('medecin@medicare.pro')).token)).data.length;
  const seed = spawnSync('node', [path.join(ROOT, 'server/seed.js')], { env, stdio: 'ignore' });
  assert.equal(seed.status, 0);
  const after_ = (await api('GET', `/api/patients/${await idOf('patient@medicare.pro')}/constantes`, (await who('medecin@medicare.pro')).token)).data.length;
  assert.equal(after_, before);
});
