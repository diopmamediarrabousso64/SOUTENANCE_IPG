'use strict';
// Routes du dossier médical enrichi : informations générales, complétion (antécédents, allergies), constantes vitales.
const { q, one, tx } = require('../db');

const nowIso = () => new Date().toISOString();
const today = () => nowIso().slice(0, 10);

const SEXES = ['Féminin', 'Masculin', 'Autre'];
const GROUPES = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const TYPES_ANTECEDENT = ['Médical', 'Chirurgical', 'Hospitalisation', 'Familial', 'Autre'];
const TYPES_ALLERGIE = ['medicamenteuse', 'alimentaire', 'autre'];
const STATUTS_ALLERGIE = ['confirmee', 'suspectee'];
const SOURCES = ['patient', 'medecin', 'document'];
const GRAVITES = ['Légère', 'Modérée', 'Sévère'];

// Limites de plausibilité des mesures (rejette les fautes de frappe, pas les valeurs cliniques extrêmes)
const MESURES = {
  temperature: { label: 'Température', min: 30, max: 45, decimals: 1 },
  systolique: { label: 'Tension systolique', min: 50, max: 260, int: true },
  diastolique: { label: 'Tension diastolique', min: 20, max: 160, int: true },
  frequenceCardiaque: { label: 'Fréquence cardiaque', min: 20, max: 250, int: true },
  frequenceRespiratoire: { label: 'Fréquence respiratoire', min: 4, max: 80, int: true },
  saturation: { label: 'Saturation en oxygène', min: 50, max: 100, int: true },
  poids: { label: 'Poids', min: 0.3, max: 500, decimals: 1 },
  taille: { label: 'Taille', min: 20, max: 250, decimals: 1 },
};

function register(kit) {
  const { route, requirePerm, need, bad, notFound, forbidden, HttpError, dossierOf, assertDossierAccess, fullDossier } = kit;

  const txt = (v, label, max = 200, required = false) => {
    const t = v == null ? '' : String(v).trim();
    if (!t) { if (required) throw bad(`Champ requis : ${label}`); return null; }
    if (t.length > max) throw bad(`${label} : ${max} caractères maximum`);
    return t;
  };
  const oneOf = (v, list, label, def) => {
    if (v === undefined || v === null || v === '') return def;
    if (!list.includes(v)) throw bad(`${label} invalide`);
    return v;
  };
  const phone = (v, label) => {
    const t = txt(v, label, 20);
    if (t && !/^[+\d][\d\s().-]{5,19}$/.test(t)) throw bad(`${label} : numéro invalide`);
    return t;
  };
  // Date de diagnostic : année (« 2024 ») ou date complète, jamais dans le futur
  const dateDiag = (v) => {
    const t = txt(v, 'date', 10);
    if (!t) return null;
    if (/^\d{4}$/.test(t)) { if (Number(t) < 1900 || Number(t) > new Date().getUTCFullYear()) throw bad('Date invalide'); return t; }
    const d = new Date(t + 'T00:00:00Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(t) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== t || t > today() || d.getUTCFullYear() < 1900) throw bad('Date invalide');
    return t;
  };

  // ---- 1.1 Informations générales ----
  route('PUT', '/api/patients/:id/informations', async ({ ctx, params, body }) => {
    const id = Number(params.id);
    const self = ctx.user.type === 'Patient' && ctx.user.idUtilisateur === id;
    if (!self) requirePerm(ctx, 'dossier.completer');
    if (!await one('SELECT 1 FROM patient WHERE "idUtilisateur"=?', id)) throw notFound('Patient introuvable');
    const set = {}; // colonnes patient
    if (body.sexe !== undefined) set.sexe = oneOf(body.sexe || null, SEXES, 'Sexe', null);
    if (body.adresse !== undefined) set.adresse = txt(body.adresse, 'Adresse', 200);
    if (body.dateNaissance !== undefined) {
      const dn = String(body.dateNaissance || '').trim(), d = new Date(dn + 'T00:00:00Z');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dn) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== dn || dn > today() || d.getUTCFullYear() < 1900) throw bad('Date de naissance invalide');
      set.dateNaissance = dn;
    }
    if (body.contactNom !== undefined) set.contactNom = txt(body.contactNom, 'Nom du contact', 80);
    if (body.contactLien !== undefined) set.contactLien = txt(body.contactLien, 'Lien avec le patient', 60);
    if (body.contactTelephone !== undefined) set.contactTelephone = phone(body.contactTelephone, 'Téléphone du contact');
    const tel = body.telephone !== undefined ? phone(body.telephone, 'Téléphone') : undefined;
    await tx(async (client) => {
      const keys = Object.keys(set);
      if (keys.length) await client.query(`UPDATE patient SET ${keys.map((k, i) => `"${k}"=$${i + 1}`).join(', ')} WHERE "idUtilisateur"=$${keys.length + 1}`, [...keys.map((k) => set[k]), id]);
      if (tel !== undefined) await client.query('UPDATE utilisateur SET telephone=$1 WHERE "idUtilisateur"=$2', [tel, id]);
      await client.query('UPDATE dossier_medical SET "dateMiseAJour"=$1 WHERE "idPatient"=$2', [today(), id]);
    });
    return fullDossier(id);
  });

  // ---- 1.2 / 1.3 Complétion du dossier : groupe sanguin, allergies, antécédents ----
  route('POST', '/api/patients/:id/dossier/completer', async ({ ctx, params, body }) => {
    requirePerm(ctx, 'dossier.completer');
    const d = await dossierOf(params.id);
    const groupe = body.groupeSanguin ? oneOf(body.groupeSanguin, GROUPES, 'Groupe sanguin') : null;
    let allergie = null, antecedent = null;
    if (body.allergie) {
      const a = body.allergie;
      allergie = {
        substance: txt(a.substance, 'Substance', 100, true), reaction: txt(a.reaction, 'Réaction', 200),
        gravite: a.gravite ? oneOf(a.gravite, GRAVITES, 'Gravité') : null,
        type: oneOf(a.type, TYPES_ALLERGIE, "Type d'allergie", 'autre'), statut: oneOf(a.statut, STATUTS_ALLERGIE, "Statut de l'allergie", 'confirmee'),
        source: oneOf(a.source, SOURCES, 'Source', 'medecin'), dateDeclaration: a.dateDeclaration ? dateDiag(a.dateDeclaration) : today(),
      };
    }
    if (body.antecedent) {
      const a = body.antecedent;
      antecedent = { type: oneOf(a.type || null, TYPES_ANTECEDENT, "Type d'antécédent", 'Médical'), description: txt(a.description, 'Description', 200, true), date: dateDiag(a.date) || today().slice(0, 4), observation: txt(a.observation, 'Observation', 500) };
    }
    const statutGlobal = body.statutAllergies ? oneOf(body.statutAllergies, ['aucune_connue', 'non_renseigne'], "Statut des allergies") : null;
    await tx(async (client) => {
      if (groupe) await client.query('UPDATE dossier_medical SET "groupeSanguin"=$1 WHERE "idDossier"=$2', [groupe, d.idDossier]);
      if (allergie) {
        await client.query('INSERT INTO allergie("idDossier",substance,reaction,gravite,type,statut,source,"dateDeclaration") VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
          [d.idDossier, allergie.substance, allergie.reaction, allergie.gravite, allergie.type, allergie.statut, allergie.source, allergie.dateDeclaration]);
        await client.query(`UPDATE dossier_medical SET "statutAllergies"='renseigne' WHERE "idDossier"=$1`, [d.idDossier]);
      } else if (statutGlobal) {
        const n = (await client.query('SELECT COUNT(*)::int AS n FROM allergie WHERE "idDossier"=$1', [d.idDossier])).rows[0].n;
        if (n > 0) throw new HttpError(409, 'Des allergies sont déjà enregistrées : le statut « aucune allergie connue » est impossible');
        await client.query('UPDATE dossier_medical SET "statutAllergies"=$1 WHERE "idDossier"=$2', [statutGlobal, d.idDossier]);
      }
      if (antecedent) await client.query('INSERT INTO antecedent("idDossier",type,description,date,observation) VALUES($1,$2,$3,$4,$5)', [d.idDossier, antecedent.type, antecedent.description, antecedent.date, antecedent.observation]);
      await client.query('UPDATE dossier_medical SET "dateMiseAJour"=$1 WHERE "idDossier"=$2', [today(), d.idDossier]);
    });
    return fullDossier(params.id);
  });

  // Confirmer ou rétrograder une allergie (confirmée / suspectée)
  route('POST', '/api/allergies/:id/statut', async ({ ctx, params, body }) => {
    requirePerm(ctx, 'dossier.completer');
    const statut = oneOf(body.statut, STATUTS_ALLERGIE, 'Statut', null);
    if (!statut) throw bad('Champ requis : statut');
    const a = await one('SELECT a."idAllergie", d."idPatient" FROM allergie a JOIN dossier_medical d ON d."idDossier"=a."idDossier" WHERE a."idAllergie"=?', params.id);
    if (!a) throw notFound('Allergie introuvable');
    await q('UPDATE allergie SET statut=? WHERE "idAllergie"=?', statut, a.idAllergie);
    return fullDossier(a.idPatient);
  });

  // ---- 1.4 Constantes vitales et mesures médicales ----
  const lecture = (ctx, idPatient) => {
    requirePerm(ctx, 'constante.consulter');
    if (ctx.user.type === 'Patient' && ctx.user.idUtilisateur !== Number(idPatient)) throw forbidden('Vous ne pouvez consulter que vos propres constantes');
  };
  const MESURE_SELECT = `SELECT m.*, u.prenom||' '||u.nom AS auteur, u.type AS "auteurType" FROM mesure_medicale m JOIN utilisateur u ON u."idUtilisateur"=m."idAuteur"`;

  route('GET', '/api/patients/:id/constantes', async ({ ctx, params }) => {
    lecture(ctx, params.id);
    const d = await dossierOf(params.id);
    return q(MESURE_SELECT + ' WHERE m."idDossier"=? ORDER BY m."dateMesure" DESC, m."idMesure" DESC LIMIT 500', d.idDossier);
  });

  route('POST', '/api/patients/:id/constantes', async ({ ctx, params, body }) => {
    requirePerm(ctx, 'constante.saisir');
    const d = await dossierOf(params.id);
    const v = {};
    for (const [k, m] of Object.entries(MESURES)) {
      const raw = body[k];
      if (raw === undefined || raw === null || raw === '') continue;
      const n = Number(String(raw).replace(',', '.'));
      if (!Number.isFinite(n) || n < m.min || n > m.max) throw bad(`${m.label} : valeur comprise entre ${m.min} et ${m.max}`);
      if (m.int && !Number.isInteger(n)) throw bad(`${m.label} : nombre entier`);
      v[k] = m.decimals ? Math.round(n * 10 ** m.decimals) / 10 ** m.decimals : n;
    }
    if ((v.systolique === undefined) !== (v.diastolique === undefined)) throw bad('Tension : renseignez la systolique et la diastolique');
    if (v.systolique !== undefined && v.systolique <= v.diastolique) throw bad('Tension : la systolique doit être supérieure à la diastolique');
    if (!Object.keys(v).length) throw bad('Renseignez au moins une mesure');
    let date = nowIso();
    if (body.dateMesure) {
      const t = new Date(body.dateMesure);
      if (Number.isNaN(t.getTime()) || t.getTime() > Date.now() + 3600000 || t.getUTCFullYear() < 1900) throw bad('Date de la mesure invalide');
      date = t.toISOString();
    }
    const contexte = txt(body.contexte, 'Contexte', 200);
    const id = (await one(
      `INSERT INTO mesure_medicale("idDossier","idAuteur","dateMesure",contexte,temperature,systolique,diastolique,"frequenceCardiaque","frequenceRespiratoire",saturation,poids,taille)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?) RETURNING "idMesure" AS id`,
      d.idDossier, ctx.user.idUtilisateur, date, contexte, v.temperature ?? null, v.systolique ?? null, v.diastolique ?? null, v.frequenceCardiaque ?? null, v.frequenceRespiratoire ?? null, v.saturation ?? null, v.poids ?? null, v.taille ?? null)).id;
    await q('UPDATE dossier_medical SET "dateMiseAJour"=? WHERE "idDossier"=?', today(), d.idDossier);
    return one(MESURE_SELECT + ' WHERE m."idMesure"=?', id);
  });
}

module.exports = { register, MESURES };
