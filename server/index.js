'use strict';
// Serveur HTTP MediCare Pro : API REST + fichiers statiques, uniquement avec les modules intégrés de Node.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { q, one, run, tx, txq, txone, txrun, initSchema, DATA_DIR } = require('./db');
const { verifyPassword, sign, verify } = require('./auth');
const secondaires = require('./secondaires/routes');

const PUBLIC = path.join(__dirname, '..', 'public');
const PORT = Number(process.env.PORT || 3000);
// Visioconférence : Jitsi Meet intégré en iframe.
const JITSI_DOMAIN = /^[a-z0-9.-]+$/i.test(process.env.JITSI_DOMAIN || '') ? process.env.JITSI_DOMAIN : 'meet.jit.si';
const visioInfo = (lienSession) => ({ domain: JITSI_DOMAIN, room: `medicare-pro-${lienSession}`, limite5min: JITSI_DOMAIN === 'meet.jit.si' });
const nowIso = () => new Date().toISOString();
const today = () => nowIso().slice(0, 10);

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const bad = (m) => new HttpError(400, m);
const forbidden = (m = 'Accès refusé') => new HttpError(403, m);
const notFound = (m = 'Introuvable') => new HttpError(404, m);
const need = (v, label) => { if (v === undefined || v === null || v === '') throw bad(`Champ requis : ${label}`); return v; };

// ---------- Contrôle d'accès (Utilisateur -> Rôle -> Permissions) ----------
async function permissionsOf(idRole) {
  return (await q('SELECT p.code FROM permission p JOIN role_permission rp ON rp."idPermission"=p."idPermission" WHERE rp."idRole"=?', idRole)).map((r) => r.code);
}
function requirePerm(ctx, code) { if (!ctx.perms.includes(code)) throw forbidden(`Permission requise : ${code}`); }
function requireType(ctx, ...types) { if (!types.includes(ctx.user.type)) throw forbidden(); }

const publicUser = (u) => { const { motDePasse, ...rest } = u; return rest; };

// ---------- Aides métier ----------
async function dossierOf(idPatient) {
  const d = await one('SELECT * FROM dossier_medical WHERE "idPatient"=?', idPatient);
  if (!d) throw notFound('Dossier introuvable');
  return d;
}
async function assertDossierAccess(ctx, idPatient) {
  requirePerm(ctx, 'dossier.consulter');
  if (ctx.user.type === 'Patient' && ctx.user.idUtilisateur !== Number(idPatient)) throw forbidden('Vous ne pouvez consulter que votre dossier');
}
async function fullDossier(idPatient) {
  const d = await dossierOf(idPatient);
  const patient = await one('SELECT u."idUtilisateur",u.nom,u.prenom,u.email,u.telephone,p.* FROM utilisateur u JOIN patient p ON p."idUtilisateur"=u."idUtilisateur" WHERE u."idUtilisateur"=?', idPatient);
  return {
    ...d, patient,
    allergies: await q('SELECT * FROM allergie WHERE "idDossier"=?', d.idDossier),
    antecedents: await q('SELECT * FROM antecedent WHERE "idDossier"=? ORDER BY date DESC', d.idDossier),
    historique: await q(`SELECT c."idConsultation",c."dateHeure",c.motif,c.diagnostic,c."compteRendu",
                         u.nom||' '||u.prenom AS medecin, (t."idConsultation" IS NOT NULL) AS teleconsultation
                   FROM consultation c JOIN utilisateur u ON u."idUtilisateur"=c."idMedecin"
                   LEFT JOIN teleconsultation t ON t."idConsultation"=c."idConsultation"
                   WHERE c."idDossier"=? ORDER BY c."dateHeure" DESC`, d.idDossier),
  };
}
const RDV_SELECT = `SELECT r.*, up.nom||' '||up.prenom AS patient, um.nom||' '||um.prenom AS medecin, m.specialite,
  (SELECT c."idConsultation" FROM consultation c WHERE c."idRdv"=r."idRdv") AS "idConsultation",
  (SELECT t.statut FROM teleconsultation t JOIN consultation c ON c."idConsultation"=t."idConsultation" WHERE c."idRdv"=r."idRdv") AS "teleStatut"
  FROM rendez_vous r JOIN utilisateur up ON up."idUtilisateur"=r."idPatient"
  JOIN utilisateur um ON um."idUtilisateur"=r."idMedecin" JOIN medecin m ON m."idUtilisateur"=r."idMedecin"`;

// Vérifie la disponibilité d'un médecin
async function medecinDisponible(idMedecin, dateHeure, duree = 30, ignoreId = 0) {
  const start = new Date(dateHeure).getTime();
  if (Number.isNaN(start)) throw bad('Date invalide');
  const end = start + duree * 60000;
  const rdvs = await q(`SELECT "dateHeure",duree FROM rendez_vous WHERE "idMedecin"=? AND statut IN ('planifie','confirme') AND "idRdv"<>?`, idMedecin, ignoreId);
  return !rdvs.some((r) => { const s = new Date(r.dateHeure).getTime(); return start < s + r.duree * 60000 && s < end; });
}
const TYPES_RDV = ['consultation', 'teleconsultation'];
async function planifier(idPatient, idMedecin, dateHeure, motif, idInfirmier = null, typeRdv = 'consultation') {
  if (!TYPES_RDV.includes(typeRdv)) throw bad('Type de rendez-vous invalide');
  need(idMedecin, 'médecin'); need(dateHeure, 'date'); need(motif, 'motif');
  if (!await one('SELECT 1 FROM medecin WHERE "idUtilisateur"=?', idMedecin)) throw bad('Médecin inconnu');
  if (new Date(dateHeure).getTime() < Date.now() - 60000) throw bad('La date doit être dans le futur');
  if (!await medecinDisponible(idMedecin, dateHeure)) throw new HttpError(409, 'Créneau indisponible pour ce médecin');
  const id = await tx(async (client) => {
    const res = await client.query(
      `INSERT INTO rendez_vous("idPatient","idMedecin","idInfirmier","dateHeure",duree,motif,statut,"typeRdv") VALUES($1,$2,$3,$4,30,$5,$6,$7) RETURNING "idRdv" AS id`,
      [idPatient, idMedecin, idInfirmier, new Date(dateHeure).toISOString(), motif, 'planifie', typeRdv]
    );
    return res.rows[0].id;
  });
  return one(RDV_SELECT + ' WHERE r."idRdv"=?', id);
}
async function prescriptionFull(p) {
  return {
    ...p,
    lignes: await q('SELECT l.*, m.nom AS medicament, m.dci, m.forme, m.dosage FROM ligne_prescription l JOIN medicament m ON m."idMedicament"=l."idMedicament" WHERE l."idPrescription"=?', p.idPrescription),
  };
}
const PRESC_SELECT = `SELECT p.*, c."idDossier", d."idPatient", up.nom||' '||up.prenom AS patient, um.nom||' '||um.prenom AS medecin, c.motif AS "consultationMotif"
  FROM prescription p JOIN consultation c ON c."idConsultation"=p."idConsultation"
  JOIN dossier_medical d ON d."idDossier"=c."idDossier"
  JOIN utilisateur up ON up."idUtilisateur"=d."idPatient" JOIN utilisateur um ON um."idUtilisateur"=c."idMedecin"`;
async function factureFull(f) {
  return { ...f, prestations: await q('SELECT * FROM prestation WHERE "idFacture"=? ORDER BY "idPrestation"', f.idFacture) };
}
const FACT_SELECT = `SELECT f.*, up.nom||' '||up.prenom AS patient FROM facture f JOIN utilisateur up ON up."idUtilisateur"=f."idPatient"`;
async function recalcFacture(id) {
  await run('UPDATE facture SET "montantTotal"=COALESCE((SELECT SUM(tarif) FROM prestation WHERE "idFacture"=?),0) WHERE "idFacture"=?', id, id);
}
async function teleAccess(ctx, idConsultation) {
  const t = await one(`SELECT t.*, c."idMedecin", d."idPatient", c.motif FROM teleconsultation t JOIN consultation c ON c."idConsultation"=t."idConsultation"
                 JOIN dossier_medical d ON d."idDossier"=c."idDossier" WHERE t."idConsultation"=?`, idConsultation);
  if (!t) throw notFound('Téléconsultation introuvable');
  const u = ctx.user.idUtilisateur;
  if (u !== t.idMedecin && u !== t.idPatient) throw forbidden('Vous ne participez pas à cette téléconsultation');
  return t;
}

// ---------- Routes ----------
const routes = [];
const route = (method, pattern, handler, opts = {}) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
  routes.push({ method, re, keys, handler, public: opts.public });
};

route('POST', '/api/login', async ({ body }) => {
  const u = await one('SELECT * FROM utilisateur WHERE email=?', String(need(body.email, 'email')).trim().toLowerCase());
  if (!u || !verifyPassword(String(need(body.motDePasse, 'mot de passe')), u.motDePasse)) throw new HttpError(401, 'Identifiants incorrects');
  if (!u.actif) throw new HttpError(403, 'Compte désactivé');
  const role = await one('SELECT nom FROM role WHERE "idRole"=?', u.idRole);
  return { token: sign({ id: u.idUtilisateur }), user: { ...publicUser(u), role: role.nom, permissions: await permissionsOf(u.idRole) } };
}, { public: true });

const inscriptions = new Map();
route('POST', '/api/inscription', async ({ body, ip }) => {
  const { hashPassword } = require('./auth');
  const txt = (v, label, max = 60) => { const t = String(need(v, label)).trim(); if (!t) throw bad(`Champ requis : ${label}`); if (t.length > max) throw bad(`${label} : ${max} caractères maximum`); return t; };
  const prenom = txt(body.prenom, 'prénom'), nom = txt(body.nom, 'nom');
  const email = txt(body.email, 'email', 120).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw bad('Adresse e-mail invalide');
  const dn = String(need(body.dateNaissance, 'date de naissance')).trim();
  const d = new Date(dn + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dn) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== dn || d > new Date() || d.getUTCFullYear() < 1900) throw bad('Date de naissance invalide');
  const tel = body.telephone ? String(body.telephone).trim() : null;
  if (tel && !/^[+\d][\d\s().-]{5,19}$/.test(tel)) throw bad('Numéro de téléphone invalide');
  const pw = String(need(body.motDePasse, 'mot de passe'));
  if (pw.length < 8) throw bad('Mot de passe : 8 caractères minimum');
  if (pw.length > 128) throw bad('Mot de passe : 128 caractères maximum');
  if (body.confirmation !== undefined && body.confirmation !== pw) throw bad('Les mots de passe ne correspondent pas');
  const now = Date.now();
  const recent = (inscriptions.get(ip) || []).filter((t) => now - t < 15 * 60000);
  if (recent.length >= 8) throw new HttpError(429, 'Trop de tentatives. Réessayez dans quelques minutes.');
  recent.push(now); inscriptions.set(ip, recent);
  if (await one('SELECT 1 FROM utilisateur WHERE email=?', email)) throw new HttpError(409, 'Cette adresse e-mail est déjà utilisée');
  const role = await one("SELECT \"idRole\" FROM role WHERE nom='Patient'");
  if (!role) throw new HttpError(500, 'Rôle Patient introuvable');
  await tx(async (client) => {
    const r1 = await client.query(
      `INSERT INTO utilisateur(type,nom,prenom,email,"motDePasse",telephone,"idRole") VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING "idUtilisateur" AS id`,
      ['Patient', nom, prenom, email, hashPassword(pw), tel, role.idRole]
    );
    const uid = r1.rows[0].id;
    await client.query(`INSERT INTO patient("idUtilisateur","dateNaissance") VALUES($1,$2)`, [uid, dn]);
    await client.query(`INSERT INTO dossier_medical("idPatient","dateCreation","dateMiseAJour") VALUES($1,$2,$3)`, [uid, today(), today()]);
  });
  return { ok: true, email };
}, { public: true });

route('POST', '/api/logout', async () => ({ ok: true }));
route('GET', '/api/me', async ({ ctx }) => ({ ...publicUser(ctx.user), role: ctx.role, permissions: ctx.perms }));
route('PUT', '/api/me', async ({ ctx, body }) => {
  await run('UPDATE utilisateur SET nom=?, prenom=?, telephone=? WHERE "idUtilisateur"=?', body.nom || ctx.user.nom, body.prenom || ctx.user.prenom, body.telephone ?? ctx.user.telephone, ctx.user.idUtilisateur);
  return publicUser(await one('SELECT * FROM utilisateur WHERE "idUtilisateur"=?', ctx.user.idUtilisateur));
});

async function dashboardBase(ctx) {
  const u = ctx.user, t = u.type, d0 = today();
  if (t === 'Medecin') {
    return {
      type: t,
      agenda: await q(RDV_SELECT + ` WHERE r."idMedecin"=? AND r."dateHeure"::date=?::date AND r.statut<>'annule' ORDER BY r."dateHeure"`, u.idUtilisateur, d0),
      prochains: await q(RDV_SELECT + ` WHERE r."idMedecin"=? AND r."dateHeure"::date>?::date AND r.statut='planifie' ORDER BY r."dateHeure" LIMIT 5`, u.idUtilisateur, d0),
      prescriptions: await Promise.all((await q(PRESC_SELECT + ' WHERE c."idMedecin"=? ORDER BY p."idPrescription" DESC LIMIT 4', u.idUtilisateur)).map(prescriptionFull)),
      patientsRecents: await q(`SELECT DISTINCT up."idUtilisateur", up.nom, up.prenom FROM rendez_vous r JOIN utilisateur up ON up."idUtilisateur"=r."idPatient" WHERE r."idMedecin"=? ORDER BY 1 DESC LIMIT 6`, u.idUtilisateur),
      stats: {
        consultationsMois: (await one(`SELECT COUNT(*) AS n FROM consultation WHERE "idMedecin"=? AND TO_CHAR("dateHeure"::timestamp,'YYYY-MM')=TO_CHAR(NOW(),'YYYY-MM')`, u.idUtilisateur)).n,
        rdvAujourdhui: (await one(`SELECT COUNT(*) AS n FROM rendez_vous WHERE "idMedecin"=? AND "dateHeure"::date=?::date AND statut<>'annule'`, u.idUtilisateur, d0)).n,
        parSemaine: await q(`SELECT "dateHeure"::date AS jour, COUNT(*) AS n FROM rendez_vous WHERE "idMedecin"=? AND statut<>'annule' AND "dateHeure"::date BETWEEN NOW()::date-3 AND NOW()::date+3 GROUP BY jour ORDER BY jour`, u.idUtilisateur),
      },
      teleEnCours: await q(`SELECT t."idConsultation", t."lienSession", up.nom||' '||up.prenom AS patient FROM teleconsultation t JOIN consultation c ON c."idConsultation"=t."idConsultation" JOIN dossier_medical d ON d."idDossier"=c."idDossier" JOIN utilisateur up ON up."idUtilisateur"=d."idPatient" WHERE c."idMedecin"=? AND t.statut='en_cours'`, u.idUtilisateur),
    };
  }
  if (t === 'Patient') {
    return {
      type: t,
      rdv: await q(RDV_SELECT + ` WHERE r."idPatient"=? AND r.statut<>'annule' AND r."dateHeure"::date>=?::date ORDER BY r."dateHeure" LIMIT 5`, u.idUtilisateur, d0),
      ordonnances: await Promise.all((await q(PRESC_SELECT + ' WHERE d."idPatient"=? ORDER BY p."idPrescription" DESC LIMIT 3', u.idUtilisateur)).map(prescriptionFull)),
      factures: await Promise.all((await q(FACT_SELECT + ' WHERE f."idPatient"=? ORDER BY f."idFacture" DESC LIMIT 3', u.idUtilisateur)).map(factureFull)),
      teleEnCours: await q(`SELECT t."idConsultation", um.nom||' '||um.prenom AS medecin FROM teleconsultation t JOIN consultation c ON c."idConsultation"=t."idConsultation" JOIN dossier_medical d ON d."idDossier"=c."idDossier" JOIN utilisateur um ON um."idUtilisateur"=c."idMedecin" WHERE d."idPatient"=? AND t.statut='en_cours'`, u.idUtilisateur),
    };
  }
  if (t === 'Infirmier') return { type: t, rdv: await q(RDV_SELECT + ` WHERE r."dateHeure"::date>=?::date AND r.statut IN ('planifie','confirme') ORDER BY r."dateHeure" LIMIT 10`, d0) };
  if (t === 'Pharmacien') return { type: t, aTraiter: (await one("SELECT COUNT(*) AS n FROM prescription WHERE statut='ordonnance_generee'")).n, traitees: (await one("SELECT COUNT(*) AS n FROM prescription WHERE statut='traitee'")).n };
  if (t === 'Comptable') return { type: t, emises: (await one("SELECT COUNT(*) AS n FROM facture WHERE statut='emise'")).n, payees: (await one("SELECT COUNT(*) AS n FROM facture WHERE statut='payee'")).n, montantAttendu: (await one("SELECT COALESCE(SUM(\"montantTotal\"),0) AS n FROM facture WHERE statut='emise'")).n };
  return { type: t, utilisateurs: (await one('SELECT COUNT(*) AS n FROM utilisateur')).n, actifs: (await one('SELECT COUNT(*) AS n FROM utilisateur WHERE actif=TRUE')).n, roles: (await one('SELECT COUNT(*) AS n FROM role')).n };
}

// Tableau de bord : socle principal + indicateurs des fonctionnalités secondaires (hospitalisations, lits, stock).
const HOSP_DASH = `SELECT h."idHospitalisation", h."idPatient", h.motif, h."dateEntree", up.nom||' '||up.prenom AS patient, um.nom||' '||um.prenom AS medecin,
    l.numero AS "litNumero", c.numero AS "chambreNumero", c.service
  FROM hospitalisation h JOIN utilisateur up ON up."idUtilisateur"=h."idPatient" JOIN utilisateur um ON um."idUtilisateur"=h."idMedecin"
  LEFT JOIN lit l ON l."idLit"=h."idLit" LEFT JOIN chambre c ON c."idChambre"=l."idChambre" WHERE h.statut='active'`;
route('GET', '/api/dashboard', async ({ ctx }) => {
  const d = await dashboardBase(ctx), t = ctx.user.type;
  if (t === 'Patient') d.hospitalisation = (await one(HOSP_DASH + ' AND h."idPatient"=?', ctx.user.idUtilisateur)) || null;
  if (t === 'Medecin' || t === 'Infirmier') {
    const rows = await q(HOSP_DASH + (t === 'Medecin' ? ' AND h."idMedecin"=?' : '') + ' ORDER BY h."dateEntree" DESC LIMIT 50', ...(t === 'Medecin' ? [ctx.user.idUtilisateur] : []));
    d.hospitalises = { total: rows.length, liste: rows.slice(0, 4) };
  }
  if (t === 'Pharmacien') {
    const rows = await q('SELECT "idMedicament", nom, dosage, stock, "seuilAlerte" FROM medicament WHERE stock <= "seuilAlerte" ORDER BY stock, nom');
    d.alertesStock = { total: rows.length, liste: rows.slice(0, 5) };
  }
  if (t === 'Administrateur') {
    const l = await one(`SELECT COUNT(*) FILTER (WHERE l.actif)::int AS total, COUNT(*) FILTER (WHERE l.actif AND h."idHospitalisation" IS NOT NULL)::int AS occupes
      FROM lit l LEFT JOIN hospitalisation h ON h."idLit"=l."idLit" AND h.statut='active'`);
    d.lits = { total: l.total, occupes: l.occupes, libres: l.total - l.occupes };
  }
  return d;
});

// ---- Patients / dossier médical ----
route('GET', '/api/patients', async ({ ctx }) => {
  requireType(ctx, 'Medecin', 'Infirmier', 'Pharmacien');
  return q('SELECT u."idUtilisateur",u.nom,u.prenom,p."dateNaissance",p.sexe FROM utilisateur u JOIN patient p ON p."idUtilisateur"=u."idUtilisateur" WHERE u.actif=TRUE ORDER BY u.nom');
});
route('GET', '/api/medecins', async () => q('SELECT u."idUtilisateur",u.nom,u.prenom,m.specialite FROM utilisateur u JOIN medecin m ON m."idUtilisateur"=u."idUtilisateur" WHERE u.actif=TRUE ORDER BY u.nom'));
route('GET', '/api/patients/:id/dossier', async ({ ctx, params }) => {
  await assertDossierAccess(ctx, params.id);
  const dossier = await fullDossier(params.id);
  if (ctx.user.type === 'Infirmier') await run('INSERT INTO infirmier_consulte VALUES(?,?,?)', ctx.user.idUtilisateur, dossier.idDossier, nowIso());
  return dossier;
});
route('POST', '/api/patients/:id/dossier/completer', async ({ ctx, params, body }) => {
  requirePerm(ctx, 'dossier.completer');
  const d = await dossierOf(params.id);
  await tx(async (client) => {
    if (body.groupeSanguin) await client.query('UPDATE dossier_medical SET "groupeSanguin"=$1 WHERE "idDossier"=$2', [body.groupeSanguin, d.idDossier]);
    if (body.allergie) await client.query('INSERT INTO allergie("idDossier",substance,reaction,gravite) VALUES($1,$2,$3,$4)', [d.idDossier, need(body.allergie.substance, 'substance'), body.allergie.reaction || null, body.allergie.gravite || null]);
    if (body.antecedent) await client.query('INSERT INTO antecedent("idDossier",type,description,date) VALUES($1,$2,$3,$4)', [d.idDossier, body.antecedent.type || null, need(body.antecedent.description, 'description'), body.antecedent.date || today()]);
    await client.query('UPDATE dossier_medical SET "dateMiseAJour"=$1 WHERE "idDossier"=$2', [today(), d.idDossier]);
  });
  return fullDossier(params.id);
});

// ---- Rendez-vous ----
route('GET', '/api/rdv', async ({ ctx }) => {
  const t = ctx.user.type, id = ctx.user.idUtilisateur;
  if (t === 'Patient') { requirePerm(ctx, 'rdv.prendre'); return q(RDV_SELECT + ' WHERE r."idPatient"=? ORDER BY r."dateHeure" DESC', id); }
  requirePerm(ctx, 'rdv.gerer');
  if (t === 'Medecin') return q(RDV_SELECT + ' WHERE r."idMedecin"=? ORDER BY r."dateHeure" DESC', id);
  return q(RDV_SELECT + ' ORDER BY r."dateHeure" DESC');
});
route('GET', '/api/rdv/disponibilite', async ({ query }) => ({ disponible: await medecinDisponible(Number(need(query.medecin, 'medecin')), need(query.dateHeure, 'dateHeure')) }));
route('POST', '/api/rdv', async ({ ctx, body }) => {
  if (ctx.user.type === 'Patient') { requirePerm(ctx, 'rdv.prendre'); return planifier(ctx.user.idUtilisateur, Number(body.idMedecin), body.dateHeure, body.motif, null, body.type || 'consultation'); }
  requirePerm(ctx, 'rdv.gerer');
  const inf = ctx.user.type === 'Infirmier' ? ctx.user.idUtilisateur : null;
  return planifier(Number(need(body.idPatient, 'patient')), Number(body.idMedecin), body.dateHeure, body.motif, inf, body.type || 'consultation');
});
function ownRdv(ctx, r) { if (ctx.user.type === 'Medecin' && r.idMedecin !== ctx.user.idUtilisateur) throw forbidden('Ce rendez-vous est suivi par un autre médecin'); }
route('POST', '/api/rdv/:id/annuler', async ({ ctx, params }) => {
  const r = await one('SELECT * FROM rendez_vous WHERE "idRdv"=?', params.id);
  if (!r) throw notFound();
  const own = ctx.user.type === 'Patient' && r.idPatient === ctx.user.idUtilisateur && ctx.perms.includes('rdv.prendre');
  if (!own && !ctx.perms.includes('rdv.gerer')) throw forbidden();
  if (!own) ownRdv(ctx, r);
  if (r.statut === 'termine') throw bad('Un rendez-vous terminé ne peut pas être annulé');
  if (r.statut === 'annule') throw bad('Ce rendez-vous est déjà annulé');
  await run(`UPDATE rendez_vous SET statut='annule' WHERE "idRdv"=?`, params.id);
  return one(RDV_SELECT + ' WHERE r."idRdv"=?', params.id);
});
route('POST', '/api/rdv/:id/rappel', async ({ ctx, params }) => {
  requirePerm(ctx, 'rdv.gerer');
  const r = await one('SELECT * FROM rendez_vous WHERE "idRdv"=?', params.id);
  if (!r) throw notFound();
  ownRdv(ctx, r);
  await run('UPDATE rendez_vous SET "rappelEnvoye"=TRUE WHERE "idRdv"=?', params.id);
  return one(RDV_SELECT + ' WHERE r."idRdv"=?', params.id);
});
route('POST', '/api/rdv/:id/confirmer', async ({ ctx, params }) => {
  requirePerm(ctx, 'rdv.gerer');
  const r = await one('SELECT * FROM rendez_vous WHERE "idRdv"=?', params.id);
  if (!r) throw notFound();
  ownRdv(ctx, r);
  if (r.statut !== 'planifie') throw bad('Seul un rendez-vous planifié peut être confirmé');
  await run(`UPDATE rendez_vous SET statut='confirme' WHERE "idRdv"=?`, params.id);
  return one(RDV_SELECT + ' WHERE r."idRdv"=?', params.id);
});
route('POST', '/api/rdv/:id/reporter', async ({ ctx, params, body }) => {
  requirePerm(ctx, 'rdv.gerer');
  const r = await one('SELECT * FROM rendez_vous WHERE "idRdv"=?', params.id);
  if (!r) throw notFound();
  ownRdv(ctx, r);
  if (!['planifie', 'confirme'].includes(r.statut)) throw bad('Seul un rendez-vous planifié ou confirmé peut être reporté');
  const d = new Date(need(body.dateHeure, 'date'));
  if (Number.isNaN(d.getTime())) throw bad('Date invalide');
  if (d.getTime() < Date.now() - 60000) throw bad('La date doit être dans le futur');
  if (!await medecinDisponible(r.idMedecin, d.toISOString(), r.duree, r.idRdv)) throw new HttpError(409, 'Créneau indisponible pour ce médecin');
  await run(`UPDATE rendez_vous SET "dateHeure"=?, statut='planifie', "rappelEnvoye"=FALSE WHERE "idRdv"=?`, d.toISOString(), params.id);
  return one(RDV_SELECT + ' WHERE r."idRdv"=?', params.id);
});

// ---- Consultations ----
route('GET', '/api/consultations', async ({ ctx, query }) => {
  requirePerm(ctx, 'dossier.consulter');
  const idPatient = ctx.user.type === 'Patient' ? ctx.user.idUtilisateur : Number(need(query.patient, 'patient'));
  return q('SELECT c.* FROM consultation c JOIN dossier_medical d ON d."idDossier"=c."idDossier" WHERE d."idPatient"=? ORDER BY c."dateHeure" DESC', idPatient);
});
route('POST', '/api/consultations', async ({ ctx, body }) => {
  requirePerm(ctx, 'consultation.realiser');
  const idPatient = Number(need(body.idPatient, 'patient'));
  const d = await dossierOf(idPatient);
  const idRdv = body.idRdv ? Number(body.idRdv) : null;
  const id = await tx(async (client) => {
    if (idRdv) {
      const r = await txone(client, 'SELECT * FROM rendez_vous WHERE "idRdv"=?', idRdv);
      if (!r || r.idMedecin !== ctx.user.idUtilisateur || r.idPatient !== idPatient) throw bad('Rendez-vous incohérent');
      if (await txone(client, 'SELECT 1 FROM consultation WHERE "idRdv"=?', idRdv)) throw new HttpError(409, 'Ce rendez-vous a déjà donné lieu à une consultation');
      await client.query(`UPDATE rendez_vous SET statut='termine' WHERE "idRdv"=$1`, [idRdv]);
    }
    const res = await client.query(
      `INSERT INTO consultation("idRdv","idMedecin","idDossier","dateHeure",motif,diagnostic,notes) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING "idConsultation" AS id`,
      [idRdv, ctx.user.idUtilisateur, d.idDossier, nowIso(), need(body.motif, 'motif'), body.diagnostic || null, body.notes || null]
    );
    return res.rows[0].id;
  });
  return one('SELECT * FROM consultation WHERE "idConsultation"=?', id);
});
route('POST', '/api/consultations/:id/compte-rendu', async ({ ctx, params, body }) => {
  requirePerm(ctx, 'consultation.realiser');
  const c = await one('SELECT * FROM consultation WHERE "idConsultation"=?', params.id);
  if (!c || c.idMedecin !== ctx.user.idUtilisateur) throw notFound();
  const cr = body.compteRendu || `Compte rendu du ${c.dateHeure.slice(0, 10)} — Motif : ${c.motif}. Diagnostic : ${c.diagnostic || 'non précisé'}. Notes : ${c.notes || '—'}.`;
  await run('UPDATE consultation SET "compteRendu"=? WHERE "idConsultation"=?', cr, params.id);
  return one('SELECT * FROM consultation WHERE "idConsultation"=?', params.id);
});

// ---- Téléconsultation ----
route('GET', '/api/tele', async ({ ctx }) => {
  const col = ctx.user.type === 'Medecin' ? 'c."idMedecin"' : 'd."idPatient"';
  if (!['Medecin', 'Patient'].includes(ctx.user.type)) throw forbidden();
  return q(`SELECT t.*, c.motif, up.nom||' '||up.prenom AS patient, um.nom||' '||um.prenom AS medecin FROM teleconsultation t
            JOIN consultation c ON c."idConsultation"=t."idConsultation" JOIN dossier_medical d ON d."idDossier"=c."idDossier"
            JOIN utilisateur up ON up."idUtilisateur"=d."idPatient" JOIN utilisateur um ON um."idUtilisateur"=c."idMedecin"
            WHERE ${col}=? ORDER BY t."idConsultation" DESC`, ctx.user.idUtilisateur);
});
route('POST', '/api/tele/demarrer', async ({ ctx, body }) => {
  requirePerm(ctx, 'tele.demarrer');
  let idPatient = body.idPatient ? Number(body.idPatient) : null;
  const idRdv = body.idRdv ? Number(body.idRdv) : null;
  let motif = body.motif || 'Téléconsultation';
  if (idRdv) {
    const r = await one('SELECT * FROM rendez_vous WHERE "idRdv"=?', idRdv);
    if (!r || r.idMedecin !== ctx.user.idUtilisateur) throw notFound('Rendez-vous introuvable');
    if (r.typeRdv !== 'teleconsultation') throw bad("Ce rendez-vous n'est pas une téléconsultation");
    if (!['planifie', 'confirme'].includes(r.statut)) throw bad('Ce rendez-vous ne peut plus être démarré');
    const deja = await one('SELECT "idConsultation" FROM consultation WHERE "idRdv"=?', idRdv);
    if (deja) throw new HttpError(409, 'Une téléconsultation existe déjà pour ce rendez-vous');
    idPatient = r.idPatient; motif = r.motif || motif;
  }
  need(idPatient, 'patient');
  const d = await dossierOf(idPatient);
  const id = await tx(async (client) => {
    const r1 = await client.query(
      `INSERT INTO consultation("idRdv","idMedecin","idDossier","dateHeure",motif) VALUES($1,$2,$3,$4,$5) RETURNING "idConsultation" AS id`,
      [idRdv, ctx.user.idUtilisateur, d.idDossier, nowIso(), motif]
    );
    const cid = r1.rows[0].id;
    await client.query(
      `INSERT INTO teleconsultation("idConsultation","lienSession","dateDebut",statut) VALUES($1,$2,$3,$4)`,
      [cid, 'sess-' + crypto.randomBytes(6).toString('hex'), nowIso(), 'en_cours']
    );
    return cid;
  });
  return one('SELECT t.*, c.motif FROM teleconsultation t JOIN consultation c ON c."idConsultation"=t."idConsultation" WHERE t."idConsultation"=?', id);
});
route('GET', '/api/tele/:id', async ({ ctx, params }) => {
  const t = await teleAccess(ctx, params.id);
  return {
    ...t,
    visio: visioInfo(t.lienSession),
    medecin: await one('SELECT nom,prenom FROM utilisateur WHERE "idUtilisateur"=?', t.idMedecin),
    patient: await one('SELECT nom,prenom FROM utilisateur WHERE "idUtilisateur"=?', t.idPatient),
    messages: await q(`SELECT m.*, u.prenom||' '||u.nom AS auteur FROM tele_messages m JOIN utilisateur u ON u."idUtilisateur"=m."idAuteur" WHERE m."idConsultation"=? ORDER BY m."idMessage"`, params.id),
    documents: await q('SELECT "idDocument",nom,type,"dateAjout" FROM document WHERE "idConsultation"=? ORDER BY "idDocument"', params.id),
  };
});
route('POST', '/api/tele/:id/messages', async ({ ctx, params, body }) => {
  const t = await teleAccess(ctx, params.id);
  if (t.statut !== 'en_cours') throw bad('La téléconsultation est terminée');
  await run('INSERT INTO tele_messages("idConsultation","idAuteur",contenu,"dateEnvoi") VALUES(?,?,?,?)', params.id, ctx.user.idUtilisateur, String(need(body.contenu, 'message')).slice(0, 2000), nowIso());
  return { ok: true };
});
route('POST', '/api/tele/:id/documents', async ({ ctx, params, body }) => {
  const t = await teleAccess(ctx, params.id);
  if (t.statut !== 'en_cours') throw bad('La téléconsultation est terminée');
  const nom = path.basename(String(need(body.nom, 'nom')));
  const buf = Buffer.from(String(need(body.contenuBase64, 'contenu')), 'base64');
  if (buf.length > 5 * 1024 * 1024) throw bad('Fichier trop volumineux (5 Mo max)');
  const file = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${nom.replace(/[^\w.\-]/g, '_')}`;
  fs.writeFileSync(path.join(DATA_DIR, 'uploads', file), buf);
  const res = await run('INSERT INTO document("idConsultation",nom,type,chemin,"dateAjout") VALUES(?,?,?,?,?) RETURNING "idDocument" AS id', params.id, nom, body.type || 'application/octet-stream', file, nowIso());
  // run() ne retourne pas l'id pour les INSERT sans RETURNING — on doit refaire la query
  const doc = await one('SELECT "idDocument" FROM document WHERE "idConsultation"=? AND chemin=?', params.id, file);
  return { idDocument: doc.idDocument, nom };
});
route('GET', '/api/documents/:id', async ({ ctx, params }) => {
  const doc = await one('SELECT * FROM document WHERE "idDocument"=?', params.id);
  if (!doc) throw notFound();
  await teleAccess(ctx, doc.idConsultation);
  return { raw: fs.readFileSync(path.join(DATA_DIR, 'uploads', doc.chemin)), type: doc.type, nom: doc.nom };
});
route('POST', '/api/tele/:id/terminer', async ({ ctx, params }) => {
  const t = await teleAccess(ctx, params.id);
  if (ctx.user.idUtilisateur !== t.idMedecin) throw forbidden('Seul le médecin peut terminer la téléconsultation');
  await tx(async (client) => {
    await client.query(`UPDATE teleconsultation SET statut='terminee', "dateFin"=$1 WHERE "idConsultation"=$2`, [nowIso(), params.id]);
    await client.query(`UPDATE rendez_vous SET statut='termine' WHERE "idRdv"=(SELECT "idRdv" FROM consultation WHERE "idConsultation"=$1) AND statut IN ('planifie','confirme')`, [params.id]);
  });
  return { ok: true };
});

// ---- Prescriptions / ordonnances ----
route('GET', '/api/medicaments', async () => q('SELECT * FROM medicament ORDER BY nom'));
route('GET', '/api/prescriptions', async ({ ctx }) => {
  requirePerm(ctx, 'prescription.consulter');
  const t = ctx.user.type;
  const rows = t === 'Patient' ? await q(PRESC_SELECT + ' WHERE d."idPatient"=? ORDER BY p."idPrescription" DESC', ctx.user.idUtilisateur)
    : t === 'Medecin' ? await q(PRESC_SELECT + ' WHERE c."idMedecin"=? ORDER BY p."idPrescription" DESC', ctx.user.idUtilisateur)
    : await q(PRESC_SELECT + ` WHERE p.statut IN ('ordonnance_generee','traitee') ORDER BY p."idPrescription" DESC`);
  return Promise.all(rows.map(prescriptionFull));
});
route('POST', '/api/prescriptions', async ({ ctx, body }) => {
  requirePerm(ctx, 'prescription.creer');
  const c = await one('SELECT * FROM consultation WHERE "idConsultation"=?', need(body.idConsultation, 'consultation'));
  if (!c || c.idMedecin !== ctx.user.idUtilisateur) throw forbidden();
  const lignes = Array.isArray(body.lignes) ? body.lignes : [];
  if (lignes.length < 1) throw bad('Une prescription contient au moins une ligne (composition 1..*)')
  const id = await tx(async (client) => {
    const r1 = await client.query(
      `INSERT INTO prescription("idConsultation","dateCreation",statut,instructions) VALUES($1,$2,$3,$4) RETURNING "idPrescription" AS id`,
      [c.idConsultation, today(), 'creee', body.instructions || null]
    );
    const pid = r1.rows[0].id;
    for (const l of lignes) {
      if (!await txone(client, 'SELECT 1 FROM medicament WHERE "idMedicament"=?', l.idMedicament)) throw bad('Médicament inconnu');
      await client.query(
        `INSERT INTO ligne_prescription("idPrescription","idMedicament",posologie,duree,quantite) VALUES($1,$2,$3,$4,$5)`,
        [pid, l.idMedicament, l.posologie || null, Number(l.duree) || null, Number(l.quantite) || 1]
      );
    }
    return pid;
  });
  return prescriptionFull(await one(PRESC_SELECT + ' WHERE p."idPrescription"=?', id));
});
route('POST', '/api/prescriptions/:id/ordonnance', async ({ ctx, params }) => {
  requirePerm(ctx, 'prescription.creer');
  const p = await one(PRESC_SELECT + ' WHERE p."idPrescription"=?', params.id);
  if (!p) throw notFound();
  if (!await one('SELECT 1 FROM consultation WHERE "idConsultation"=? AND "idMedecin"=?', p.idConsultation, ctx.user.idUtilisateur)) throw forbidden();
  if (p.numeroOrdonnance) return prescriptionFull(p);
  const num = `ORD-${new Date().getFullYear()}-${String(p.idPrescription).padStart(4, '0')}`;
  await run(`UPDATE prescription SET "numeroOrdonnance"=?, "dateOrdonnance"=?, statut='ordonnance_generee' WHERE "idPrescription"=?`, num, today(), params.id);
  return prescriptionFull(await one(PRESC_SELECT + ' WHERE p."idPrescription"=?', params.id));
});
route('POST', '/api/prescriptions/:id/traiter', async ({ ctx, params }) => {
  requirePerm(ctx, 'prescription.traiter');
  const p = await one('SELECT * FROM prescription WHERE "idPrescription"=?', params.id);
  if (!p) throw notFound();
  if (p.statut !== 'ordonnance_generee') throw bad("Seule une prescription dont l'ordonnance est générée peut être traitée");
  // Délivrance : décrémente le stock (dans la limite du disponible) et trace les mouvements, puis passe la prescription à « traitée ».
  await tx((client) => secondaires.delivrer(client, Number(params.id), ctx.user.idUtilisateur));
  return prescriptionFull(await one(PRESC_SELECT + ' WHERE p."idPrescription"=?', params.id));
});

// ---- Facturation simplifiée ----
route('GET', '/api/factures', async ({ ctx }) => {
  requirePerm(ctx, 'facture.consulter');
  const rows = ctx.user.type === 'Patient' ? await q(FACT_SELECT + ' WHERE f."idPatient"=? ORDER BY f."idFacture" DESC', ctx.user.idUtilisateur) : await q(FACT_SELECT + ' ORDER BY f."idFacture" DESC');
  return Promise.all(rows.map(factureFull));
});
route('POST', '/api/factures', async ({ ctx, body }) => {
  requirePerm(ctx, 'facture.gerer');
  need(body.idPatient, 'patient');
  const prest = Array.isArray(body.prestations) ? body.prestations : [];
  if (prest.length < 1) throw bad('Une facture regroupe au moins une prestation (1..*)')
  const id = await tx(async (client) => {
    const cnt = await client.query('SELECT COUNT(*)+1 AS n FROM facture');
    const n = cnt.rows[0].n;
    const r1 = await client.query(
      `INSERT INTO facture("idPatient","idComptable",numero,"dateEmission","dateEcheance",statut) VALUES($1,$2,$3,$4,$5,$6) RETURNING "idFacture" AS id`,
      [Number(body.idPatient), ctx.user.idUtilisateur, `FAC-${new Date().getFullYear()}-${String(n).padStart(4, '0')}`, today(), body.dateEcheance || null, 'emise']
    );
    const f = r1.rows[0].id;
    for (const p of prest) await client.query(`INSERT INTO prestation("idFacture",libelle,type,tarif,"datePrestation") VALUES($1,$2,$3,$4,$5)`, [f, need(p.libelle, 'libellé'), p.type || null, Number(need(p.tarif, 'tarif')), today()]);
    await client.query('UPDATE facture SET "montantTotal"=COALESCE((SELECT SUM(tarif) FROM prestation WHERE "idFacture"=$1),0) WHERE "idFacture"=$1', [f]);
    return f;
  });
  return factureFull(await one(FACT_SELECT + ' WHERE f."idFacture"=?', id));
});
route('POST', '/api/factures/:id/prestations', async ({ ctx, params, body }) => {
  requirePerm(ctx, 'facture.gerer');
  if (!await one('SELECT 1 FROM facture WHERE "idFacture"=?', params.id)) throw notFound();
  await tx(async (client) => {
    await client.query(`INSERT INTO prestation("idFacture",libelle,type,tarif,"datePrestation") VALUES($1,$2,$3,$4,$5)`, [params.id, need(body.libelle, 'libellé'), body.type || null, Number(need(body.tarif, 'tarif')), today()]);
    await client.query('UPDATE facture SET "montantTotal"=COALESCE((SELECT SUM(tarif) FROM prestation WHERE "idFacture"=$1),0) WHERE "idFacture"=$1', [params.id]);
  });
  return factureFull(await one(FACT_SELECT + ' WHERE f."idFacture"=?', params.id));
});
route('POST', '/api/factures/:id/statut', async ({ ctx, params, body }) => {
  requirePerm(ctx, 'facture.gerer');
  if (!['emise', 'payee', 'annulee'].includes(body.statut)) throw bad('Statut invalide');
  if (!await one('SELECT 1 FROM facture WHERE "idFacture"=?', params.id)) throw notFound();
  await run('UPDATE facture SET statut=? WHERE "idFacture"=?', body.statut, params.id);
  return factureFull(await one(FACT_SELECT + ' WHERE f."idFacture"=?', params.id));
});

// ---- Fonctionnalités secondaires : hospitalisations, lits, pharmacie complémentaire, analyses, statistiques, exports ----
secondaires.register({ route, requirePerm, requireType, need, bad, notFound, forbidden, HttpError });

// ---- Administration : comptes, rôles, permissions ----
route('GET', '/api/utilisateurs', async ({ ctx }) => {
  requirePerm(ctx, 'utilisateur.gerer');
  return q('SELECT u."idUtilisateur",u.type,u.nom,u.prenom,u.email,u.telephone,u.actif,r.nom AS role FROM utilisateur u JOIN role r ON r."idRole"=u."idRole" ORDER BY u."idUtilisateur"');
});
route('POST', '/api/utilisateurs', async ({ ctx, body }) => {
  requirePerm(ctx, 'utilisateur.gerer');
  const { hashPassword } = require('./auth');
  const type = need(body.type, 'type');
  const role = await one('SELECT "idRole" FROM role WHERE nom=?', type);
  if (!role) throw bad('Type inconnu');
  const email = String(need(body.email, 'email')).trim().toLowerCase();
  if (await one('SELECT 1 FROM utilisateur WHERE email=?', email)) throw new HttpError(409, 'Email déjà utilisé');
  const pw = String(need(body.motDePasse, 'mot de passe'));
  if (pw.length < 8) throw bad('Mot de passe : 8 caractères minimum');
  const id = await tx(async (client) => {
    const r1 = await client.query(
      `INSERT INTO utilisateur(type,nom,prenom,email,"motDePasse",telephone,"idRole") VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING "idUtilisateur" AS id`,
      [type, need(body.nom, 'nom'), need(body.prenom, 'prénom'), email, hashPassword(pw), body.telephone || null, role.idRole]
    );
    const uid = r1.rows[0].id;
    if (type === 'Patient') { await client.query(`INSERT INTO patient("idUtilisateur","dateNaissance",sexe,adresse) VALUES($1,$2,$3,$4)`, [uid, body.dateNaissance || null, body.sexe || null, body.adresse || null]); await client.query(`INSERT INTO dossier_medical("idPatient","dateCreation","dateMiseAJour") VALUES($1,$2,$3)`, [uid, today(), today()]); }
    if (type === 'Medecin') await client.query(`INSERT INTO medecin("idUtilisateur",specialite,"numeroOrdre") VALUES($1,$2,$3)`, [uid, body.specialite || null, body.numeroOrdre || null]);
    if (type === 'Infirmier') await client.query(`INSERT INTO infirmier("idUtilisateur",matricule,service) VALUES($1,$2,$3)`, [uid, body.matricule || null, body.service || null]);
    if (type === 'Pharmacien') await client.query(`INSERT INTO pharmacien("idUtilisateur","numeroLicence") VALUES($1,$2)`, [uid, body.numeroLicence || null]);
    return uid;
  });
  return publicUser(await one('SELECT * FROM utilisateur WHERE "idUtilisateur"=?', id));
});
route('PUT', '/api/utilisateurs/:id', async ({ ctx, params, body }) => {
  requirePerm(ctx, 'utilisateur.gerer');
  const u = await one('SELECT * FROM utilisateur WHERE "idUtilisateur"=?', params.id);
  if (!u) throw notFound();
  await run('UPDATE utilisateur SET nom=?, prenom=?, telephone=?, email=? WHERE "idUtilisateur"=?', body.nom || u.nom, body.prenom || u.prenom, body.telephone ?? u.telephone, (body.email || u.email).toLowerCase(), params.id);
  if (body.motDePasse) { if (String(body.motDePasse).length < 8) throw bad('Mot de passe : 8 caractères minimum'); await run('UPDATE utilisateur SET "motDePasse"=? WHERE "idUtilisateur"=?', require('./auth').hashPassword(String(body.motDePasse)), params.id); }
  return publicUser(await one('SELECT * FROM utilisateur WHERE "idUtilisateur"=?', params.id));
});
route('POST', '/api/utilisateurs/:id/actif', async ({ ctx, params, body }) => {
  requirePerm(ctx, 'utilisateur.gerer');
  if (Number(params.id) === ctx.user.idUtilisateur) throw bad('Vous ne pouvez pas désactiver votre propre compte');
  if (!await one('SELECT 1 FROM utilisateur WHERE "idUtilisateur"=?', params.id)) throw notFound();
  await run('UPDATE utilisateur SET actif=? WHERE "idUtilisateur"=?', body.actif ? true : false, params.id);
  return { ok: true };
});
route('GET', '/api/roles', async ({ ctx }) => {
  requirePerm(ctx, 'role.gerer');
  return Promise.all((await q('SELECT * FROM role ORDER BY "idRole"')).map(async (r) => ({ ...r, permissions: await permissionsOf(r.idRole) })));
});
route('GET', '/api/permissions', async ({ ctx }) => { requirePerm(ctx, 'role.gerer'); return q('SELECT * FROM permission ORDER BY code'); });
route('PUT', '/api/roles/:id/permissions', async ({ ctx, params, body }) => {
  requirePerm(ctx, 'role.gerer');
  const role = await one('SELECT * FROM role WHERE "idRole"=?', params.id);
  if (!role) throw notFound();
  const codes = Array.isArray(body.permissions) ? body.permissions : [];
  if (role.nom === 'Administrateur' && !(codes.includes('role.gerer') && codes.includes('utilisateur.gerer'))) throw bad("L'Administrateur doit conserver la gestion des comptes et des rôles");
  await tx(async (client) => {
    await client.query('DELETE FROM role_permission WHERE "idRole"=$1', [params.id]);
    for (const c of codes) { const p = await txone(client, 'SELECT "idPermission" FROM permission WHERE code=?', c); if (!p) throw bad('Permission inconnue : ' + c); await client.query('INSERT INTO role_permission VALUES($1,$2)', [params.id, p.idPermission]); }
  });
  return { ...role, permissions: await permissionsOf(role.idRole) };
});

// ---------- Serveur ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon' };
const SEC = { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin', 'Content-Security-Policy': `default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-src https://${JITSI_DOMAIN}; frame-ancestors 'none'` };

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > 8 * 1024 * 1024) { reject(new HttpError(413, 'Requête trop volumineuse')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}); } catch { reject(bad('JSON invalide')); } });
    req.on('error', reject);
  });
}
const send = (res, status, obj) => { const b = JSON.stringify(obj); res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SEC }); res.end(b); };

async function handleApi(req, res, url) {
  const r = routes.find((x) => x.method === req.method && x.re.test(url.pathname));
  if (!r) {
    if (routes.some((x) => x.re.test(url.pathname))) throw new HttpError(405, 'Méthode non autorisée');
    throw notFound('Route inconnue');
  }
  const m = url.pathname.match(r.re);
  const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
  let ctx = null;
  if (!r.public) {
    const auth = (req.headers.authorization || '').replace(/^Bearer /, '');
    const payload = verify(auth);
    const user = payload && await one('SELECT * FROM utilisateur WHERE "idUtilisateur"=? AND actif=TRUE', payload.id);
    if (!user) throw new HttpError(401, 'Session expirée, reconnectez-vous');
    ctx = { user, role: (await one('SELECT nom FROM role WHERE "idRole"=?', user.idRole)).nom, perms: await permissionsOf(user.idRole) };
  }
  const body = ['POST', 'PUT', 'PATCH'].includes(req.method) ? await readBody(req) : {};
  const out = await r.handler({ ctx, params, body, query: Object.fromEntries(url.searchParams), ip: req.socket.remoteAddress || '?' });
  if (out && out.raw) { res.writeHead(200, { 'Content-Type': out.type || 'application/octet-stream', 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(out.nom)}`, ...SEC }); return res.end(out.raw); }
  send(res, 200, out);
}

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404, SEC); return res.end('Not found'); }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', ...SEC });
  fs.createReadStream(file).pipe(res);
}

async function start() {
  await initSchema();
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
      else serveStatic(req, res, url);
    } catch (e) {
      if (!(e instanceof HttpError)) console.error(e);
      send(res, e.status || 500, { erreur: e instanceof HttpError ? e.message : 'Erreur interne du serveur' });
    }
  });
  server.listen(PORT, () => console.log(`MediCare Pro disponible sur http://localhost:${PORT}`));
  return server;
}

if (require.main === module) {
  start().catch((err) => { console.error('Erreur au démarrage:', err); process.exit(1); });
}

module.exports = { start };
