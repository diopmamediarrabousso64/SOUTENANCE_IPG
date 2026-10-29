'use strict';
// Routes REST des fonctionnalités secondaires :
// hospitalisations, lits et chambres, pharmacie complémentaire, résultats d'analyses, statistiques, exports.
const { pool, q, one, run, tx } = require('../db');

const nowIso = () => new Date().toISOString();
const today = () => nowIso().slice(0, 10);

// ---------- Pharmacie : délivrance d'une prescription (appelée par la route « traiter ») ----------
// Délivre ce qui est en stock (au plus la quantité prescrite), décrémente le stock et trace les mouvements.
async function delivrer(client, idPrescription, idPharmacien) {
  const lignes = (await client.query(
    `SELECT l."idLigne", l."idMedicament", l.quantite, m.stock FROM ligne_prescription l
     JOIN medicament m ON m."idMedicament"=l."idMedicament" WHERE l."idPrescription"=$1 ORDER BY l."idLigne" FOR UPDATE OF m`, [idPrescription])).rows;
  const p = (await client.query('SELECT "numeroOrdonnance" FROM prescription WHERE "idPrescription"=$1', [idPrescription])).rows[0];
  const vus = new Map(); // deux lignes sur le même médicament consomment le même stock
  for (const l of lignes) {
    const dispo = vus.has(l.idMedicament) ? vus.get(l.idMedicament) : l.stock;
    const delivre = Math.max(0, Math.min(dispo, l.quantite || 0));
    vus.set(l.idMedicament, dispo - delivre);
    await client.query('UPDATE ligne_prescription SET "quantiteDelivree"=$1 WHERE "idLigne"=$2', [delivre, l.idLigne]);
    if (delivre > 0) {
      await client.query('UPDATE medicament SET stock = stock - $1 WHERE "idMedicament"=$2', [delivre, l.idMedicament]);
      await client.query(`INSERT INTO mouvement_stock("idMedicament","idPharmacien","idPrescription",type,quantite,motif,"dateMouvement") VALUES($1,$2,$3,'delivrance',$4,$5,$6)`,
        [l.idMedicament, idPharmacien, idPrescription, -delivre, `Délivrance ${p.numeroOrdonnance || 'ordonnance'}`, nowIso()]);
    }
  }
  await client.query(`UPDATE prescription SET statut='traitee', "idPharmacien"=$1, "dateDelivrance"=$2 WHERE "idPrescription"=$3`, [idPharmacien, nowIso(), idPrescription]);
}

// ---------- CSV ----------
// Séparateur « ; » et BOM UTF-8 pour une ouverture directe dans Excel en français.
// Les cellules commençant par = + - @ sont neutralisées (injection de formules).
function csvCell(v) {
  if (v === null || v === undefined) return '';
  let s = v instanceof Date ? v.toISOString() : typeof v === 'boolean' ? (v ? 'oui' : 'non') : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+([.,]\d+)?$/.test(s) && !/^\+[\d\s().-]{5,}$/.test(s)) s = "'" + s;
  return /[";\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function toCsv(cols, rows) {
  const head = cols.map(([, label]) => csvCell(label)).join(';');
  const body = rows.map((r) => cols.map(([key]) => csvCell(r[key])).join(';'));
  return Buffer.from('﻿' + [head, ...body].join('\r\n') + '\r\n', 'utf8');
}

function register(kit) {
  const { route, requirePerm, requireType, need, bad, notFound, forbidden, HttpError } = kit;

  const conflit = (e) => { if (e && e.code === '23505') throw new HttpError(409, 'Conflit : cette ressource est déjà utilisée'); throw e; };
  const txt = (v, label, max = 200, required = true) => {
    const t = v == null ? '' : String(v).trim();
    if (!t) { if (required) throw bad(`Champ requis : ${label}`); return null; }
    if (t.length > max) throw bad(`${label} : ${max} caractères maximum`);
    return t;
  };
  const num = (v, label, min, max, required = false) => {
    if (v === undefined || v === null || v === '') { if (required) throw bad(`Champ requis : ${label}`); return null; }
    const n = Number(String(v).replace(',', '.'));
    if (!Number.isFinite(n) || n < min || n > max) throw bad(`${label} : valeur comprise entre ${min} et ${max}`);
    return n;
  };
  const isPatientUser = (ctx) => ctx.user.type === 'Patient';

  // =====================================================================
  // 1 & 2. Chambres, lits et hospitalisations (simplifiées)
  // =====================================================================
  const HOSP_SELECT = `SELECT h.*, up.nom||' '||up.prenom AS patient, um.nom||' '||um.prenom AS medecin,
      l.numero AS "litNumero", c."idChambre", c.numero AS "chambreNumero", c.type AS "chambreType", c.service
    FROM hospitalisation h
    JOIN utilisateur up ON up."idUtilisateur"=h."idPatient" JOIN utilisateur um ON um."idUtilisateur"=h."idMedecin"
    LEFT JOIN lit l ON l."idLit"=h."idLit" LEFT JOIN chambre c ON c."idChambre"=l."idChambre"`;

  async function hospLoad(ctx, id) {
    const h = await one(HOSP_SELECT + ' WHERE h."idHospitalisation"=?', id);
    if (!h) throw notFound('Hospitalisation introuvable');
    if (isPatientUser(ctx) && h.idPatient !== ctx.user.idUtilisateur) throw forbidden('Vous ne pouvez consulter que vos hospitalisations');
    return h;
  }
  const addSuivi = (client, idHosp, auteur, type, contenu, v = {}) => client.query(
    'INSERT INTO hospitalisation_suivi("idHospitalisation","idAuteur","dateHeure",type,contenu,temperature,pouls,tension,saturation) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
    [idHosp, auteur, nowIso(), type, contenu, v.temperature ?? null, v.pouls ?? null, v.tension ?? null, v.saturation ?? null]);

  // Verrouille un lit et vérifie qu'il peut accueillir un patient (existant, en service, libre).
  async function litLibre(client, idLit, sauf = 0) {
    const lit = (await client.query(
      `SELECT l.*, c.numero AS "chambreNumero" FROM lit l JOIN chambre c ON c."idChambre"=l."idChambre" WHERE l."idLit"=$1 FOR UPDATE OF l`, [idLit])).rows[0];
    if (!lit) throw notFound('Lit introuvable');
    if (!lit.actif) throw new HttpError(409, 'Ce lit est hors service');
    const occ = await client.query(`SELECT 1 FROM hospitalisation WHERE "idLit"=$1 AND statut='active' AND "idHospitalisation"<>$2`, [idLit, sauf]);
    if (occ.rowCount) throw new HttpError(409, 'Ce lit est déjà occupé');
    return lit;
  }

  route('GET', '/api/chambres', async ({ ctx }) => {
    requirePerm(ctx, 'lit.consulter');
    const voitPatients = ctx.perms.includes('hospitalisation.consulter');
    const rows = await q(`SELECT c.*, l."idLit", l.numero AS "litNumero", l.actif, h."idHospitalisation", up.nom||' '||up.prenom AS patient
      FROM chambre c LEFT JOIN lit l ON l."idChambre"=c."idChambre"
      LEFT JOIN hospitalisation h ON h."idLit"=l."idLit" AND h.statut='active'
      LEFT JOIN utilisateur up ON up."idUtilisateur"=h."idPatient" ORDER BY c.numero, l.numero`);
    const out = new Map();
    for (const r of rows) {
      if (!out.has(r.idChambre)) out.set(r.idChambre, { idChambre: r.idChambre, numero: r.numero, type: r.type, service: r.service, capacite: r.capacite, lits: [] });
      if (r.idLit) out.get(r.idChambre).lits.push({
        idLit: r.idLit, numero: r.litNumero, actif: r.actif, occupe: !!r.idHospitalisation,
        ...(voitPatients && r.idHospitalisation ? { idHospitalisation: r.idHospitalisation, patient: r.patient } : {}),
      });
    }
    return [...out.values()];
  });
  route('POST', '/api/chambres', async ({ ctx, body }) => {
    requirePerm(ctx, 'lit.gerer');
    const numero = txt(body.numero, 'numéro', 20), type = txt(body.type, 'type', 40, false) || 'Standard', service = txt(body.service, 'service', 60, false);
    const nb = num(body.capacite, 'capacité', 1, 8, true);
    const id = await tx(async (client) => {
      const c = (await client.query('INSERT INTO chambre(numero,type,service,capacite) VALUES($1,$2,$3,$4) RETURNING "idChambre" AS id', [numero, type, service, nb])).rows[0].id;
      for (let i = 1; i <= nb; i++) await client.query('INSERT INTO lit("idChambre",numero) VALUES($1,$2)', [c, 'L' + i]);
      return c;
    }).catch((e) => { if (e.code === '23505') throw new HttpError(409, `La chambre ${numero} existe déjà`); throw e; });
    return { idChambre: id };
  });
  route('POST', '/api/chambres/:id/lits', async ({ ctx, params }) => {
    requirePerm(ctx, 'lit.gerer');
    return tx(async (client) => {
      const c = (await client.query('SELECT * FROM chambre WHERE "idChambre"=$1 FOR UPDATE', [params.id])).rows[0];
      if (!c) throw notFound('Chambre introuvable');
      const n = (await client.query('SELECT COUNT(*)::int AS n FROM lit WHERE "idChambre"=$1', [c.idChambre])).rows[0].n;
      if (n >= 8) throw bad('Une chambre compte 8 lits au maximum');
      const r = await client.query('INSERT INTO lit("idChambre",numero) VALUES($1,$2) RETURNING "idLit"', [c.idChambre, 'L' + (n + 1)]);
      await client.query('UPDATE chambre SET capacite=$1 WHERE "idChambre"=$2', [n + 1, c.idChambre]);
      return { idLit: r.rows[0].idLit };
    }).catch(conflit);
  });
  route('POST', '/api/lits/:id/actif', async ({ ctx, params, body }) => {
    requirePerm(ctx, 'lit.gerer');
    const actif = body.actif === true;
    await tx(async (client) => {
      const lit = (await client.query('SELECT * FROM lit WHERE "idLit"=$1 FOR UPDATE', [params.id])).rows[0];
      if (!lit) throw notFound('Lit introuvable');
      if (!actif && (await client.query(`SELECT 1 FROM hospitalisation WHERE "idLit"=$1 AND statut='active'`, [lit.idLit])).rowCount) throw new HttpError(409, 'Ce lit est occupé : impossible de le mettre hors service');
      await client.query('UPDATE lit SET actif=$1 WHERE "idLit"=$2', [actif, lit.idLit]);
    });
    return { ok: true, actif };
  });
  // Lits libres et en service (pour l'admission et l'affectation)
  route('GET', '/api/lits', async ({ ctx, query }) => {
    if (!ctx.perms.includes('lit.consulter') && !ctx.perms.includes('hospitalisation.gerer')) throw forbidden('Permission requise : lit.consulter');
    const libres = query.disponibles === '1';
    return q(`SELECT l."idLit", l.numero AS "litNumero", l.actif, c."idChambre", c.numero AS "chambreNumero", c.type, c.service,
        EXISTS (SELECT 1 FROM hospitalisation h WHERE h."idLit"=l."idLit" AND h.statut='active') AS occupe
      FROM lit l JOIN chambre c ON c."idChambre"=l."idChambre"
      ${libres ? `WHERE l.actif AND NOT EXISTS (SELECT 1 FROM hospitalisation h WHERE h."idLit"=l."idLit" AND h.statut='active')` : ''}
      ORDER BY c.numero, l.numero`);
  });

  route('GET', '/api/hospitalisations', async ({ ctx, query }) => {
    requirePerm(ctx, 'hospitalisation.consulter');
    const where = []; const args = [];
    if (isPatientUser(ctx)) { args.push(ctx.user.idUtilisateur); where.push(`h."idPatient"=$${args.length}`); }
    else if (query.patient) { args.push(Number(query.patient) || 0); where.push(`h."idPatient"=$${args.length}`); }
    if (query.statut === 'active' || query.statut === 'terminee') { args.push(query.statut); where.push(`h.statut=$${args.length}`); }
    const sql = HOSP_SELECT + (where.length ? ' WHERE ' + where.join(' AND ') : '') + ` ORDER BY (h.statut='active') DESC, h."dateEntree" DESC LIMIT 300`;
    return (await pool.query(sql, args)).rows;
  });
  route('GET', '/api/hospitalisations/:id', async ({ ctx, params }) => {
    requirePerm(ctx, 'hospitalisation.consulter');
    const h = await hospLoad(ctx, params.id);
    const suivis = await q(`SELECT s.*, u.prenom||' '||u.nom AS auteur, u.type AS "auteurType" FROM hospitalisation_suivi s JOIN utilisateur u ON u."idUtilisateur"=s."idAuteur"
      WHERE s."idHospitalisation"=? ORDER BY s."dateHeure" DESC, s."idSuivi" DESC`, h.idHospitalisation);
    return { ...h, suivis };
  });
  route('POST', '/api/hospitalisations', async ({ ctx, body }) => {
    requirePerm(ctx, 'hospitalisation.gerer');
    const idPatient = Number(need(body.idPatient, 'patient'));
    if (!await one('SELECT 1 FROM patient p JOIN utilisateur u ON u."idUtilisateur"=p."idUtilisateur" WHERE p."idUtilisateur"=? AND u.actif=TRUE', idPatient)) throw bad('Patient inconnu ou désactivé');
    const idMedecin = ctx.user.type === 'Medecin' ? ctx.user.idUtilisateur : Number(need(body.idMedecin, 'médecin responsable'));
    if (!await one('SELECT 1 FROM medecin WHERE "idUtilisateur"=?', idMedecin)) throw bad('Médecin inconnu');
    const motif = txt(body.motif, 'motif', 200);
    const idLit = body.idLit ? Number(body.idLit) : null;
    let dateEntree = nowIso();
    if (body.dateEntree) {
      const d = new Date(body.dateEntree);
      if (Number.isNaN(d.getTime()) || d.getTime() > Date.now() + 3600000) throw bad("Date d'entrée invalide");
      dateEntree = d.toISOString();
    }
    const id = await tx(async (client) => {
      if ((await client.query(`SELECT 1 FROM hospitalisation WHERE "idPatient"=$1 AND statut='active'`, [idPatient])).rowCount) throw new HttpError(409, 'Ce patient est déjà hospitalisé');
      let lit = null;
      if (idLit) lit = await litLibre(client, idLit);
      const h = (await client.query(
        `INSERT INTO hospitalisation("idPatient","idMedecin","idLit",motif,"dateEntree",statut) VALUES($1,$2,$3,$4,$5,'active') RETURNING "idHospitalisation" AS id`,
        [idPatient, idMedecin, idLit, motif, dateEntree])).rows[0].id;
      await addSuivi(client, h, ctx.user.idUtilisateur, 'admission', `Admission : ${motif}.${lit ? ` Lit ${lit.numero}, chambre ${lit.chambreNumero}.` : " Lit à affecter."}`);
      return h;
    }).catch(conflit);
    return hospLoad(ctx, id);
  });
  route('POST', '/api/hospitalisations/:id/affecter', async ({ ctx, params, body }) => {
    requirePerm(ctx, 'hospitalisation.gerer');
    const idLit = Number(need(body.idLit, 'lit'));
    await tx(async (client) => {
      const h = (await client.query('SELECT * FROM hospitalisation WHERE "idHospitalisation"=$1 FOR UPDATE', [params.id])).rows[0];
      if (!h) throw notFound('Hospitalisation introuvable');
      if (h.statut !== 'active') throw bad('Cette hospitalisation est terminée');
      if (h.idLit === idLit) throw bad('Le patient occupe déjà ce lit');
      const lit = await litLibre(client, idLit, h.idHospitalisation);
      await client.query('UPDATE hospitalisation SET "idLit"=$1 WHERE "idHospitalisation"=$2', [idLit, h.idHospitalisation]);
      await addSuivi(client, h.idHospitalisation, ctx.user.idUtilisateur, 'transfert', `${h.idLit ? 'Transfert' : 'Affectation'} : lit ${lit.numero}, chambre ${lit.chambreNumero}.`);
    }).catch(conflit);
    return hospLoad(ctx, params.id);
  });
  route('POST', '/api/hospitalisations/:id/suivi', async ({ ctx, params, body }) => {
    requirePerm(ctx, 'hospitalisation.gerer');
    const contenu = txt(body.contenu, 'observation', 1500);
    const v = {
      temperature: num(body.temperature, 'Température', 30, 45), pouls: num(body.pouls, 'Pouls', 20, 250),
      saturation: num(body.saturation, 'Saturation', 50, 100), tension: txt(body.tension, 'Tension', 12, false),
    };
    if (v.tension && !/^\d{1,2}([.,]\d)?\/\d{1,2}([.,]\d)?$/.test(v.tension)) throw bad('Tension : format attendu 12/8');
    const h = await one('SELECT * FROM hospitalisation WHERE "idHospitalisation"=?', params.id);
    if (!h) throw notFound('Hospitalisation introuvable');
    if (h.statut !== 'active') throw bad('Cette hospitalisation est terminée');
    await tx((client) => addSuivi(client, h.idHospitalisation, ctx.user.idUtilisateur, 'note', contenu, v));
    return hospLoad(ctx, params.id);
  });
  route('POST', '/api/hospitalisations/:id/sortie', async ({ ctx, params, body }) => {
    requirePerm(ctx, 'hospitalisation.gerer');
    requireType(ctx, 'Medecin');
    const resume = txt(body.resume, 'résumé de sortie', 1500);
    await tx(async (client) => {
      const h = (await client.query('SELECT * FROM hospitalisation WHERE "idHospitalisation"=$1 FOR UPDATE', [params.id])).rows[0];
      if (!h) throw notFound('Hospitalisation introuvable');
      if (h.statut !== 'active') throw bad('Cette hospitalisation est déjà terminée');
      await client.query(`UPDATE hospitalisation SET statut='terminee', "dateSortie"=$1, "resumeSortie"=$2 WHERE "idHospitalisation"=$3`, [nowIso(), resume, h.idHospitalisation]);
      await addSuivi(client, h.idHospitalisation, ctx.user.idUtilisateur, 'sortie', `Sortie : ${resume}`);
    });
    return hospLoad(ctx, params.id);
  });

  // =====================================================================
  // 3. Pharmacie complémentaire : catalogue, stock, mouvements, délivrances
  // =====================================================================
  const etatStock = (m) => (m.stock <= 0 ? 'rupture' : m.stock <= m.seuilAlerte ? 'bas' : 'ok');
  route('GET', '/api/pharmacie/stock', async ({ ctx }) => {
    requirePerm(ctx, 'pharmacie.consulter');
    return (await q('SELECT * FROM medicament ORDER BY nom')).map((m) => ({ ...m, etat: etatStock(m) }));
  });
  route('POST', '/api/pharmacie/medicaments', async ({ ctx, body }) => {
    requirePerm(ctx, 'pharmacie.gerer');
    const m = {
      nom: txt(body.nom, 'nom', 80), dci: txt(body.dci, 'DCI', 80, false), forme: txt(body.forme, 'forme', 40, false), dosage: txt(body.dosage, 'dosage', 40, false),
      fournisseur: txt(body.fournisseur, 'fournisseur', 80, false),
      prix: num(body.prixUnitaire, 'Prix unitaire', 0, 10000000), stock: num(body.stock ?? 0, 'Stock', 0, 1000000), seuil: num(body.seuilAlerte ?? 10, "Seuil d'alerte", 0, 1000000),
    };
    if (!Number.isInteger(m.stock) || !Number.isInteger(m.seuil)) throw bad('Stock et seuil : nombres entiers');
    const id = await tx(async (client) => {
      const r = (await client.query('INSERT INTO medicament(nom,dci,forme,dosage,"prixUnitaire",stock,"seuilAlerte",fournisseur) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING "idMedicament" AS id',
        [m.nom, m.dci, m.forme, m.dosage, m.prix, m.stock, m.seuil, m.fournisseur])).rows[0].id;
      if (m.stock > 0) await client.query(`INSERT INTO mouvement_stock("idMedicament","idPharmacien",type,quantite,motif,"dateMouvement") VALUES($1,$2,'entree',$3,'Stock initial',$4)`, [r, ctx.user.idUtilisateur, m.stock, nowIso()]);
      return r;
    });
    return { idMedicament: id };
  });
  route('POST', '/api/pharmacie/medicaments/:id/mouvement', async ({ ctx, params, body }) => {
    requirePerm(ctx, 'pharmacie.gerer');
    const type = String(body.type || '');
    if (!['entree', 'sortie', 'ajustement'].includes(type)) throw bad('Type de mouvement invalide');
    const qte = num(need(body.quantite, 'quantité'), 'Quantité', 0, 1000000, true);
    if (!Number.isInteger(qte)) throw bad('Quantité : nombre entier');
    if (type !== 'ajustement' && qte < 1) throw bad('Quantité : au moins 1');
    const motif = txt(body.motif, 'motif', 120, false);
    return tx(async (client) => {
      const m = (await client.query('SELECT * FROM medicament WHERE "idMedicament"=$1 FOR UPDATE', [params.id])).rows[0];
      if (!m) throw notFound('Médicament introuvable');
      const delta = type === 'entree' ? qte : type === 'sortie' ? -qte : qte - m.stock; // ajustement : « qte » est le nouveau stock
      if (m.stock + delta < 0) throw bad(`Stock insuffisant : ${m.stock} en stock`);
      if (delta === 0) throw bad('Aucun changement de stock');
      await client.query('UPDATE medicament SET stock = stock + $1 WHERE "idMedicament"=$2', [delta, m.idMedicament]);
      await client.query('INSERT INTO mouvement_stock("idMedicament","idPharmacien",type,quantite,motif,"dateMouvement") VALUES($1,$2,$3,$4,$5,$6)', [m.idMedicament, ctx.user.idUtilisateur, type, delta, motif, nowIso()]);
      const r = (await client.query('SELECT * FROM medicament WHERE "idMedicament"=$1', [m.idMedicament])).rows[0];
      return { ...r, etat: etatStock(r) };
    });
  });
  route('GET', '/api/pharmacie/mouvements', async ({ ctx }) => {
    requirePerm(ctx, 'pharmacie.consulter');
    return q(`SELECT s.*, m.nom AS medicament, u.prenom||' '||u.nom AS pharmacien FROM mouvement_stock s JOIN medicament m ON m."idMedicament"=s."idMedicament"
      LEFT JOIN utilisateur u ON u."idUtilisateur"=s."idPharmacien" ORDER BY s."idMouvement" DESC LIMIT 100`);
  });
  route('GET', '/api/pharmacie/delivrances', async ({ ctx }) => {
    requirePerm(ctx, 'pharmacie.consulter');
    const rows = await q(`SELECT p."idPrescription", p."numeroOrdonnance", p."dateDelivrance", p."dateCreation", up.nom||' '||up.prenom AS patient, um.nom||' '||um.prenom AS medecin, ph.nom||' '||ph.prenom AS pharmacien
      FROM prescription p JOIN consultation c ON c."idConsultation"=p."idConsultation" JOIN dossier_medical d ON d."idDossier"=c."idDossier"
      JOIN utilisateur up ON up."idUtilisateur"=d."idPatient" JOIN utilisateur um ON um."idUtilisateur"=c."idMedecin" LEFT JOIN utilisateur ph ON ph."idUtilisateur"=p."idPharmacien"
      WHERE p.statut='traitee' ORDER BY COALESCE(p."dateDelivrance", p."dateCreation") DESC LIMIT 100`);
    for (const r of rows) r.lignes = await q('SELECT l.quantite, l."quantiteDelivree", m.nom AS medicament, m.dosage FROM ligne_prescription l JOIN medicament m ON m."idMedicament"=l."idMedicament" WHERE l."idPrescription"=? ORDER BY l."idLigne"', r.idPrescription);
    return rows;
  });

  // =====================================================================
  // 4. Résultats d'analyses
  // =====================================================================
  const CATEGORIES = ['Hématologie', 'Biochimie', 'Sérologie', 'Microbiologie', 'Imagerie', 'Autre'];
  route('GET', '/api/analyses', async ({ ctx, query }) => {
    requirePerm(ctx, 'analyse.consulter');
    const idPatient = isPatientUser(ctx) ? ctx.user.idUtilisateur : Number(need(query.patient, 'patient'));
    return q(`SELECT r.*, u.prenom||' '||u.nom AS auteur FROM resultat_analyse r JOIN dossier_medical d ON d."idDossier"=r."idDossier"
      JOIN utilisateur u ON u."idUtilisateur"=r."idAuteur" WHERE d."idPatient"=? ORDER BY r."dateAnalyse" DESC, r."idResultat" DESC`, idPatient);
  });
  route('POST', '/api/analyses', async ({ ctx, body }) => {
    requirePerm(ctx, 'analyse.saisir');
    const idPatient = Number(need(body.idPatient, 'patient'));
    const d = await one('SELECT "idDossier" FROM dossier_medical WHERE "idPatient"=?', idPatient);
    if (!d) throw notFound('Dossier introuvable');
    const categorie = CATEGORIES.includes(body.categorie) ? body.categorie : 'Autre';
    const interpretation = ['normal', 'anormal', 'critique'].includes(body.interpretation) ? body.interpretation : 'normal';
    const dateAnalyse = body.dateAnalyse ? String(body.dateAnalyse).slice(0, 10) : today();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateAnalyse) || Number.isNaN(new Date(dateAnalyse + 'T00:00:00Z').getTime()) || dateAnalyse > today()) throw bad("Date d'analyse invalide");
    const id = (await one(
      `INSERT INTO resultat_analyse("idDossier","idAuteur",categorie,libelle,valeur,unite,reference,interpretation,commentaire,"dateAnalyse","dateSaisie")
       VALUES(?,?,?,?,?,?,?,?,?,?,?) RETURNING "idResultat" AS id`,
      d.idDossier, ctx.user.idUtilisateur, categorie, txt(body.libelle, 'analyse', 100), txt(body.valeur, 'valeur', 60), txt(body.unite, 'unité', 20, false), txt(body.reference, 'valeurs de référence', 60, false),
      interpretation, txt(body.commentaire, 'commentaire', 500, false), dateAnalyse, nowIso())).id;
    await run('UPDATE dossier_medical SET "dateMiseAJour"=? WHERE "idDossier"=?', today(), d.idDossier);
    return one('SELECT r.*, u.prenom||\' \'||u.nom AS auteur FROM resultat_analyse r JOIN utilisateur u ON u."idUtilisateur"=r."idAuteur" WHERE r."idResultat"=?', id);
  });

  // =====================================================================
  // 5. Tableaux de bord et statistiques (indicateurs simples, selon le rôle)
  // =====================================================================
  const MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  const derniersMois = (n) => { const out = []; const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - (n - 1)); for (let i = 0; i < n; i++) { out.push({ cle: d.toISOString().slice(0, 7), label: MOIS[d.getMonth()] }); d.setMonth(d.getMonth() + 1); } return out; };
  const parMois = async (sql, ...params) => { const rows = await q(sql, ...params); const m = new Map(rows.map((r) => [r.mois, Number(r.n)])); return derniersMois(6).map((x) => ({ label: x.label, value: m.get(x.cle) || 0 })); };
  const distrib = (rows, labels = {}) => rows.map((r) => ({ label: labels[r.k] || r.k, value: Number(r.n) }));
  const nb = async (sql, ...p) => Number((await one(sql, ...p)).n);
  const STATUT_RDV = { planifie: 'Planifiés', confirme: 'Confirmés', termine: 'Terminés', annule: 'Annulés' };
  const depuis = (jours) => new Date(Date.now() - jours * 86400000).toISOString();

  route('GET', '/api/statistiques', async ({ ctx }) => {
    requirePerm(ctx, 'statistiques.consulter');
    const t = ctx.user.type;
    const kpis = [], charts = [];
    if (t === 'Administrateur') {
      const lits = await one(`SELECT COUNT(*) FILTER (WHERE l.actif)::int AS total, COUNT(*) FILTER (WHERE l.actif AND h."idHospitalisation" IS NOT NULL)::int AS occupes
        FROM lit l LEFT JOIN hospitalisation h ON h."idLit"=l."idLit" AND h.statut='active'`);
      const taux = lits.total ? Math.round((lits.occupes / lits.total) * 100) : 0;
      kpis.push(
        { label: 'Patients actifs', value: await nb(`SELECT COUNT(*) AS n FROM utilisateur WHERE type='Patient' AND actif=TRUE`), icon: 'users', tone: 'tint' },
        { label: 'Rendez-vous ce mois', value: await nb(`SELECT COUNT(*) AS n FROM rendez_vous WHERE LEFT("dateHeure",7)=?`, today().slice(0, 7)), icon: 'cal', tone: 'dark' },
        { label: "Taux d'occupation des lits", value: taux + ' %', icon: 'bed', tone: 'amber', hint: `${lits.occupes} / ${lits.total} lits` });
      charts.push(
        { id: 'rdv-mois', title: 'Rendez-vous par mois', kind: 'bars', data: await parMois('SELECT LEFT("dateHeure",7) AS mois, COUNT(*) AS n FROM rendez_vous GROUP BY 1') },
        { id: 'adm-mois', title: 'Admissions par mois', kind: 'bars', data: await parMois('SELECT LEFT("dateEntree",7) AS mois, COUNT(*) AS n FROM hospitalisation GROUP BY 1') },
        { id: 'rdv-statut', title: 'Rendez-vous par statut', kind: 'hbars', data: distrib(await q('SELECT statut AS k, COUNT(*) AS n FROM rendez_vous GROUP BY 1 ORDER BY 2 DESC'), STATUT_RDV) },
        { id: 'rdv-type', title: 'Consultations / téléconsultations', kind: 'hbars', data: distrib(await q(`SELECT "typeRdv" AS k, COUNT(*) AS n FROM rendez_vous GROUP BY 1 ORDER BY 2 DESC`), { consultation: 'Consultations', teleconsultation: 'Téléconsultations' }) },
        { id: 'comptes', title: 'Comptes par rôle', kind: 'hbars', data: distrib(await q('SELECT type AS k, COUNT(*) AS n FROM utilisateur GROUP BY 1 ORDER BY 2 DESC'), { Medecin: 'Médecins' }) });
      const sejour = await one(`SELECT AVG(EXTRACT(EPOCH FROM ("dateSortie"::timestamptz - "dateEntree"::timestamptz))/86400) AS j FROM hospitalisation WHERE statut='terminee'`);
      // Quatre indicateurs exactement (grille alignée) : la durée de séjour n'existe qu'une fois un séjour terminé.
      kpis.push(sejour.j !== null
        ? { label: 'Durée moyenne de séjour', value: (Math.round(Number(sejour.j) * 10) / 10).toString().replace('.', ',') + ' j', icon: 'pulse', tone: 'green' }
        : { label: 'Consultations (30 j)', value: await nb('SELECT COUNT(*) AS n FROM consultation WHERE "dateHeure">=?', depuis(30)), icon: 'file', tone: 'green' });
    } else if (t === 'Medecin') {
      const me = ctx.user.idUtilisateur;
      kpis.push(
        { label: "Rendez-vous aujourd'hui", value: await nb(`SELECT COUNT(*) AS n FROM rendez_vous WHERE "idMedecin"=? AND LEFT("dateHeure",10)=? AND statut<>'annule'`, me, today()), icon: 'cal', tone: 'tint' },
        { label: 'Consultations (30 j)', value: await nb('SELECT COUNT(*) AS n FROM consultation WHERE "idMedecin"=? AND "dateHeure">=?', me, depuis(30)), icon: 'file', tone: 'dark' },
        { label: 'Patients hospitalisés', value: await nb(`SELECT COUNT(*) AS n FROM hospitalisation WHERE "idMedecin"=? AND statut='active'`, me), icon: 'bed', tone: 'green' },
        { label: 'Prescriptions émises', value: await nb('SELECT COUNT(*) AS n FROM prescription p JOIN consultation c ON c."idConsultation"=p."idConsultation" WHERE c."idMedecin"=?', me), icon: 'pill', tone: 'amber' });
      charts.push(
        { id: 'cons-mois', title: 'Mes consultations par mois', kind: 'bars', data: await parMois('SELECT LEFT("dateHeure",7) AS mois, COUNT(*) AS n FROM consultation WHERE "idMedecin"=? GROUP BY 1', me) },
        { id: 'rdv-mois', title: 'Mes rendez-vous par mois', kind: 'bars', data: await parMois('SELECT LEFT("dateHeure",7) AS mois, COUNT(*) AS n FROM rendez_vous WHERE "idMedecin"=? GROUP BY 1', me) },
        { id: 'rdv-statut', title: 'Mes rendez-vous par statut', kind: 'hbars', data: distrib(await q('SELECT statut AS k, COUNT(*) AS n FROM rendez_vous WHERE "idMedecin"=? GROUP BY 1 ORDER BY 2 DESC', me), STATUT_RDV) },
        { id: 'diag', title: 'Diagnostics les plus fréquents', kind: 'hbars', data: distrib(await q(`SELECT diagnostic AS k, COUNT(*) AS n FROM consultation WHERE "idMedecin"=? AND diagnostic IS NOT NULL AND diagnostic<>'' GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 5`, me)) });
    } else if (t === 'Comptable') {
      const total = await one(`SELECT COALESCE(SUM("montantTotal") FILTER (WHERE statut='payee'),0) AS payee, COALESCE(SUM("montantTotal") FILTER (WHERE statut='emise'),0) AS attente, COUNT(*) FILTER (WHERE statut='emise')::int AS nb_attente FROM facture`);
      const fmt = (n) => new Intl.NumberFormat('fr-FR').format(Number(n)) + ' FCFA';
      kpis.push(
        { label: 'Encaissé', value: fmt(total.payee), icon: 'euro', tone: 'green', small: true },
        { label: 'En attente de paiement', value: fmt(total.attente), icon: 'euro', tone: 'amber', small: true },
        { label: 'Factures en attente', value: total.nb_attente, icon: 'file', tone: 'tint' },
        { label: 'Factures émises (30 j)', value: await nb('SELECT COUNT(*) AS n FROM facture WHERE "dateEmission">=?', depuis(30).slice(0, 10)), icon: 'file', tone: 'dark' });
      charts.push(
        { id: 'ca-mois', title: 'Montants facturés par mois (FCFA)', kind: 'bars', data: await parMois(`SELECT LEFT("dateEmission",7) AS mois, SUM("montantTotal") AS n FROM facture WHERE statut<>'annulee' GROUP BY 1`) },
        { id: 'fact-statut', title: 'Factures par statut', kind: 'hbars', data: distrib(await q('SELECT statut AS k, COUNT(*) AS n FROM facture GROUP BY 1 ORDER BY 2 DESC'), { emise: 'En attente', payee: 'Payées', annulee: 'Annulées' }) },
        { id: 'prest', title: 'Prestations par type (FCFA)', kind: 'hbars', data: distrib(await q(`SELECT COALESCE(NULLIF(p.type,''),'Autre') AS k, SUM(p.tarif) AS n FROM prestation p JOIN facture f ON f."idFacture"=p."idFacture" WHERE f.statut<>'annulee' GROUP BY 1 ORDER BY 2 DESC LIMIT 5`)) });
    }
    return { type: t, kpis, charts };
  });

  // =====================================================================
  // 6. Documents administratifs : exports CSV
  // =====================================================================
  const nomFichier = (base) => `${base}-${today()}.csv`;
  const EXPORTS = {
    utilisateurs: { label: 'Comptes utilisateurs', desc: 'Nom, e-mail, rôle et statut de chaque compte.', who: ['Administrateur'],
      cols: [['idUtilisateur', 'ID'], ['nom', 'Nom'], ['prenom', 'Prénom'], ['email', 'E-mail'], ['telephone', 'Téléphone'], ['role', 'Rôle'], ['actif', 'Actif']],
      rows: () => q('SELECT u."idUtilisateur",u.nom,u.prenom,u.email,u.telephone,r.nom AS role,u.actif FROM utilisateur u JOIN role r ON r."idRole"=u."idRole" ORDER BY u."idUtilisateur"') },
    lits: { label: 'Chambres et lits', desc: "État d'occupation des lits (sans identité des patients).", who: ['Administrateur'],
      cols: [['chambre', 'Chambre'], ['type', 'Type'], ['service', 'Service'], ['lit', 'Lit'], ['etat', 'État']],
      rows: () => q(`SELECT c.numero AS chambre, c.type, c.service, l.numero AS lit,
        CASE WHEN NOT l.actif THEN 'Hors service' WHEN EXISTS (SELECT 1 FROM hospitalisation h WHERE h."idLit"=l."idLit" AND h.statut='active') THEN 'Occupé' ELSE 'Libre' END AS etat
        FROM lit l JOIN chambre c ON c."idChambre"=l."idChambre" ORDER BY c.numero, l.numero`) },
    patients: { label: 'Liste des patients', desc: 'Identité et coordonnées des patients actifs.', who: ['Medecin', 'Infirmier'],
      cols: [['nom', 'Nom'], ['prenom', 'Prénom'], ['dateNaissance', 'Date de naissance'], ['sexe', 'Sexe'], ['telephone', 'Téléphone'], ['adresse', 'Adresse']],
      rows: () => q('SELECT u.nom,u.prenom,p."dateNaissance",p.sexe,u.telephone,p.adresse FROM utilisateur u JOIN patient p ON p."idUtilisateur"=u."idUtilisateur" WHERE u.actif=TRUE ORDER BY u.nom, u.prenom') },
    rendezvous: { label: 'Rendez-vous', desc: 'Historique et planning des rendez-vous (les vôtres pour un médecin).', who: ['Medecin', 'Infirmier'],
      cols: [['dateHeure', 'Date et heure'], ['patient', 'Patient'], ['medecin', 'Médecin'], ['typeRdv', 'Type'], ['motif', 'Motif'], ['statut', 'Statut']],
      rows: (ctx) => {
        const base = `SELECT r."dateHeure", up.nom||' '||up.prenom AS patient, um.nom||' '||um.prenom AS medecin, r."typeRdv", r.motif, r.statut
          FROM rendez_vous r JOIN utilisateur up ON up."idUtilisateur"=r."idPatient" JOIN utilisateur um ON um."idUtilisateur"=r."idMedecin"`;
        return ctx.user.type === 'Medecin' ? q(base + ' WHERE r."idMedecin"=? ORDER BY r."dateHeure" DESC', ctx.user.idUtilisateur) : q(base + ' ORDER BY r."dateHeure" DESC');
      } },
    hospitalisations: { label: 'Hospitalisations', desc: 'Séjours : patient, lit, dates et statut.', who: ['Medecin', 'Infirmier'],
      cols: [['patient', 'Patient'], ['medecin', 'Médecin responsable'], ['chambre', 'Chambre'], ['lit', 'Lit'], ['motif', 'Motif'], ['dateEntree', "Date d'entrée"], ['dateSortie', 'Date de sortie'], ['statut', 'Statut']],
      rows: () => q(`SELECT up.nom||' '||up.prenom AS patient, um.nom||' '||um.prenom AS medecin, c.numero AS chambre, l.numero AS lit, h.motif, h."dateEntree", h."dateSortie", h.statut
        FROM hospitalisation h JOIN utilisateur up ON up."idUtilisateur"=h."idPatient" JOIN utilisateur um ON um."idUtilisateur"=h."idMedecin"
        LEFT JOIN lit l ON l."idLit"=h."idLit" LEFT JOIN chambre c ON c."idChambre"=l."idChambre" ORDER BY h."dateEntree" DESC`) },
    factures: { label: 'Factures', desc: 'Numéro, patient, dates, montant et statut.', who: ['Comptable'],
      cols: [['numero', 'N°'], ['patient', 'Patient'], ['dateEmission', 'Émission'], ['dateEcheance', 'Échéance'], ['montantTotal', 'Montant (FCFA)'], ['statut', 'Statut']],
      rows: () => q(`SELECT f.numero, up.nom||' '||up.prenom AS patient, f."dateEmission", f."dateEcheance", f."montantTotal", f.statut FROM facture f JOIN utilisateur up ON up."idUtilisateur"=f."idPatient" ORDER BY f."idFacture" DESC`) },
    stock: { label: 'Stock de médicaments', desc: 'Catalogue avec quantités, seuils et fournisseurs.', who: ['Pharmacien'],
      cols: [['nom', 'Médicament'], ['dci', 'DCI'], ['forme', 'Forme'], ['dosage', 'Dosage'], ['stock', 'Stock'], ['seuilAlerte', "Seuil d'alerte"], ['prixUnitaire', 'Prix unitaire'], ['fournisseur', 'Fournisseur']],
      rows: () => q('SELECT nom,dci,forme,dosage,stock,"seuilAlerte","prixUnitaire",fournisseur FROM medicament ORDER BY nom') },
    mouvements: { label: 'Mouvements de stock', desc: 'Entrées, sorties, ajustements et délivrances.', who: ['Pharmacien'],
      cols: [['dateMouvement', 'Date'], ['medicament', 'Médicament'], ['type', 'Type'], ['quantite', 'Quantité'], ['motif', 'Motif'], ['pharmacien', 'Pharmacien']],
      rows: () => q(`SELECT s."dateMouvement", m.nom AS medicament, s.type, s.quantite, s.motif, u.prenom||' '||u.nom AS pharmacien FROM mouvement_stock s JOIN medicament m ON m."idMedicament"=s."idMedicament"
        LEFT JOIN utilisateur u ON u."idUtilisateur"=s."idPharmacien" ORDER BY s."idMouvement" DESC`) },
  };
  route('GET', '/api/export', async ({ ctx }) => {
    requirePerm(ctx, 'document.exporter');
    return Object.entries(EXPORTS).filter(([, e]) => e.who.includes(ctx.user.type)).map(([type, e]) => ({ type, label: e.label, desc: e.desc }));
  });
  route('GET', '/api/export/:type', async ({ ctx, params }) => {
    requirePerm(ctx, 'document.exporter');
    const e = Object.hasOwn(EXPORTS, params.type) ? EXPORTS[params.type] : null;
    if (!e) throw notFound('Export inconnu');
    if (!e.who.includes(ctx.user.type)) throw forbidden('Cet export ne vous est pas accessible');
    return { raw: toCsv(e.cols, await e.rows(ctx)), type: 'text/csv; charset=utf-8', nom: nomFichier(params.type) };
  });
}

module.exports = { register, delivrer, toCsv };
