'use strict';
/* MediCare Pro — dossier médical enrichi :
   1.1 informations générales (+ personne à contacter) · 1.2 antécédents · 1.3 allergies et intolérances ·
   1.4 constantes vitales et mesures médicales, avec graphiques d'évolution.
   Chargé après app.js et secondaires.js : réutilise h, get, post, modal, field, guard, toast, fDay, fDT, HAS…
   Règle de sécurité inchangée : tout texte dynamique passe par textContent (h() crée des nœuds texte), jamais innerHTML. */

const SVG_NS = 'http://www.w3.org/2000/svg';
function svgEl(tag, attrs, ...kids) {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v);
  for (const k of kids) if (k != null) e.append(typeof k === 'string' ? document.createTextNode(k) : k);
  return e;
}

const SEXE_LABEL = { F: 'Féminin', M: 'Masculin' };
const ALLERGIE_TYPE = { medicamenteuse: 'Médicamenteuse', alimentaire: 'Alimentaire', autre: 'Autre substance' };
const ALLERGIE_STATUT = { confirmee: ['Confirmée', 'err'], suspectee: ['Suspectée', 'warn'] };
const SOURCE_LABEL = { patient: 'Patient', medecin: 'Médecin', document: 'Document médical' };
const TYPES_ANTECEDENT = ['Médical', 'Chirurgical', 'Hospitalisation', 'Familial', 'Autre'];
const todo = (t = 'À renseigner') => h('span', { class: 'todo' }, t);
const fDiag = (d) => (!d ? null : /^\d{4}$/.test(d) ? d : fDay(d));
const fNum = (n, dec = 1) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: dec }).format(n);
const ageOf = (dn) => { if (!dn) return null; const b = new Date(dn), n = new Date(); let a = n.getFullYear() - b.getFullYear(); if (n.getMonth() < b.getMonth() || (n.getMonth() === b.getMonth() && n.getDate() < b.getDate())) a--; return a >= 0 ? a : null; };
const sel = (options, value) => h('select', null, options.map(([v, l]) => h('option', { value: v, selected: v === value }, l)));
const todayStr = () => new Date().toISOString().slice(0, 10);

// ---------- Vue d'ensemble : informations générales, allergies, antécédents ----------
function dossierOverview(d, p) {
  const age = ageOf(p.dateNaissance);
  const row = (k, v) => h('div', { class: 'kv' }, h('span', null, k), h('span', null, v || todo()));
  const contact = p.contactNom ? `${p.contactNom}${p.contactLien ? ' (' + p.contactLien + ')' : ''}` : null;
  const identity = h('div', { class: 'card c-5' }, h('h2', { style: 'margin-bottom:8px' }, 'Informations générales'),
    row('Nom', p.nom), row('Prénom', p.prenom),
    row('Date de naissance', p.dateNaissance ? `${fDay(p.dateNaissance)}${age !== null ? ' · ' + age + ' ans' : ''}` : null),
    row('Sexe', SEXE_LABEL[p.sexe] || p.sexe), row('Téléphone', p.telephone), row('Adresse', p.adresse), row('E-mail', p.email),
    h('div', { class: 'section-title' }, 'Personne à contacter'), row('Nom', contact), row('Téléphone', p.contactTelephone));
  const right = h('div', { class: 'card c-7' },
    h('div', { class: 'vital', style: 'margin-bottom:16px' }, h('div', { class: 'blood' }, d.groupeSanguin || '—'), h('div', null, h('h2', null, 'Groupe sanguin'), h('p', { class: 'small muted' }, d.groupeSanguin ? 'Renseigné au dossier' : 'Non renseigné'))),
    h('h2', null, 'Allergies et intolérances'), allergiesBlock(d));
  const antecedents = h('div', { class: 'card c-12' }, h('h2', { style: 'margin-bottom:10px' }, 'Antécédents médicaux'), antecedentsBlock(d));
  return h('div', { class: 'bento' }, identity, right, antecedents);
}

function allergiesBlock(d) {
  const edit = HAS('dossier.completer');
  if (d.statutAllergies === 'aucune_connue' && !d.allergies.length) return h('div', { class: 'banner ok', style: 'margin-top:10px' }, h('b', null, 'Aucune allergie connue'), h('span', null, 'Aucune allergie connue à ce jour.'));
  if (!d.allergies.length) return h('div', { class: 'banner grey', style: 'margin-top:10px' }, h('b', null, 'Information non renseignée'), h('span', null, edit ? "Aucune information disponible dans le dossier. Utilisez « Compléter le dossier » pour l'indiquer." : 'Aucune information disponible dans le dossier.'));
  return h('div', { class: 'allergies', style: 'margin-top:10px' }, d.allergies.map((a) => {
    const [stLabel, stCls] = ALLERGIE_STATUT[a.statut] || [a.statut, 'grey'];
    const meta = [a.reaction && `Réaction : ${a.reaction}`, a.gravite && `Gravité : ${a.gravite}`, a.dateDeclaration && `Déclarée le ${fDay(a.dateDeclaration)}`, `Source : ${SOURCE_LABEL[a.source] || a.source}`].filter(Boolean);
    return h('div', { class: 'allergy ' + a.statut },
      h('div', { class: 'row between', style: 'gap:8px;flex-wrap:wrap' }, h('strong', null, a.substance),
        h('div', { class: 'row', style: 'gap:6px' }, h('span', { class: 'badge grey' }, ALLERGIE_TYPE[a.type] || a.type), h('span', { class: 'badge ' + stCls }, stLabel))),
      h('p', { class: 'small muted', style: 'margin-top:4px' }, meta.join(' · ')),
      edit && h('div', { class: 'row', style: 'margin-top:8px' }, a.statut === 'suspectee'
        ? h('button', { class: 'btn sm soft', onclick: guard(async () => { await post(`/api/allergies/${a.idAllergie}/statut`, { statut: 'confirmee' }); toast('Allergie confirmée'); renderPage(); }) }, 'Confirmer')
        : h('button', { class: 'btn sm ghost', onclick: guard(async () => { await post(`/api/allergies/${a.idAllergie}/statut`, { statut: 'suspectee' }); toast('Allergie marquée comme suspectée'); renderPage(); }) }, 'Marquer comme suspectée')));
  }));
}

function antecedentsBlock(d) {
  if (!d.antecedents.length) return h('div', { class: 'empty' }, 'Aucun antécédent enregistré.');
  return h('div', { class: 'table-wrap' }, h('table', null,
    h('thead', null, h('tr', null, ['Maladie ou antécédent', 'Type', 'Date', 'Observation'].map((t) => h('th', null, t)))),
    h('tbody', null, d.antecedents.map((a) => h('tr', null, h('td', null, h('strong', null, a.description)), h('td', null, h('span', { class: 'badge grey' }, a.type || 'Médical')),
      h('td', null, fDiag(a.date) || todo('Non datée')), h('td', null, a.observation || todo('À renseigner')))))));
}

// ---------- Modifier les informations générales ----------
function informationsModal(p) {
  const f = {
    sexe: sel([['', 'Non précisé'], ['Féminin', 'Féminin'], ['Masculin', 'Masculin'], ['Autre', 'Autre']], SEXE_LABEL[p.sexe] || p.sexe || ''),
    dn: h('input', { type: 'date', max: todayStr(), value: p.dateNaissance ? String(p.dateNaissance).slice(0, 10) : '' }),
    tel: h('input', { maxlength: 20, placeholder: '+221 77 000 00 00', value: p.telephone || '' }),
    adr: h('input', { maxlength: 200, placeholder: 'Ex. : Dakar, Plateau', value: p.adresse || '' }),
    cn: h('input', { maxlength: 80, placeholder: 'Nom et prénom', value: p.contactNom || '' }),
    cl: h('input', { maxlength: 60, placeholder: 'Ex. : Conjoint, mère, ami…', value: p.contactLien || '' }),
    ct: h('input', { maxlength: 20, placeholder: '+221 77 000 00 00', value: p.contactTelephone || '' }),
  };
  modal('Informations générales', `${p.prenom} ${p.nom}`, h('div', null,
    h('div', { class: 'two' }, field('Date de naissance', f.dn), field('Sexe', f.sexe)), h('div', { class: 'two' }, field('Téléphone', f.tel), field('Adresse', f.adr)),
    h('div', { class: 'section-title' }, 'Personne à contacter'), field('Nom', f.cn), h('div', { class: 'two' }, field('Lien avec le patient', f.cl), field('Téléphone', f.ct))),
  (close) => [h('button', { class: 'btn ghost', onclick: close }, 'Annuler'), h('button', { class: 'btn', onclick: guard(async () => {
    const body = { sexe: f.sexe.value, adresse: f.adr.value, telephone: f.tel.value, contactNom: f.cn.value, contactLien: f.cl.value, contactTelephone: f.ct.value };
    if (f.dn.value) body.dateNaissance = f.dn.value;
    await api('PUT', `/api/patients/${p.idUtilisateur}/informations`, body); close(); toast('Informations enregistrées'); renderPage();
  }) }, 'Enregistrer')]);
}

// ---------- Compléter le dossier : groupe sanguin, allergies, antécédents ----------
function completerModal(id, d) {
  const dos = d || { allergies: [], statutAllergies: 'non_renseigne' };
  const gs = sel([['', 'Inchangé'], ...['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((g) => [g, g])], '');
  const statutOpts = [['', 'Inchangé']];
  if (!dos.allergies.length) statutOpts.push(['aucune_connue', 'Aucune allergie connue']);
  const statut = sel(statutOpts, '');
  const a = {
    substance: h('input', { maxlength: 100, placeholder: 'Substance (ex. pénicilline, arachide, latex)' }),
    type: sel([['medicamenteuse', 'Médicamenteuse'], ['alimentaire', 'Alimentaire'], ['autre', 'Autre substance']], 'medicamenteuse'),
    statut: sel([['confirmee', 'Allergie confirmée'], ['suspectee', 'Allergie suspectée']], 'confirmee'),
    source: sel([['medecin', 'Médecin'], ['patient', 'Patient'], ['document', 'Document médical']], 'medecin'),
    reaction: h('input', { maxlength: 200, placeholder: 'Symptômes ou réaction rapportés' }),
    gravite: sel([['', 'Gravité'], ['Légère', 'Légère'], ['Modérée', 'Modérée'], ['Sévère', 'Sévère']], ''),
    date: h('input', { type: 'date', max: todayStr(), value: todayStr() }),
  };
  const n = {
    type: sel(TYPES_ANTECEDENT.map((t) => [t, t]), 'Médical'), desc: h('input', { maxlength: 200, placeholder: 'Maladie, intervention, hospitalisation…' }),
    date: h('input', { maxlength: 10, placeholder: 'Année (2022) ou 2022-03-15' }), obs: h('textarea', { maxlength: 500, placeholder: 'Observation du médecin (facultatif)' }),
  };
  modal('Compléter le dossier', 'Renseignez uniquement ce que vous souhaitez ajouter.', h('div', null, field('Groupe sanguin', gs),
    h('div', { class: 'section-title' }, 'Allergies et intolérances'),
    dos.allergies.length === 0 && field('Statut global', statut),
    h('p', { class: 'small muted', style: 'margin:6px 0' }, 'Nouvelle allergie :'), a.substance,
    h('div', { class: 'two' }, field('Type', a.type), field('Statut', a.statut)), h('div', { class: 'two' }, field('Source', a.source), field('Date de déclaration', a.date)),
    h('div', { class: 'two' }, a.reaction, a.gravite),
    h('div', { class: 'section-title' }, 'Nouvel antécédent'), h('div', { class: 'two' }, field('Type', n.type), field('Date de diagnostic', n.date)), n.desc, field('Observation', n.obs)),
  (close) => [h('button', { class: 'btn ghost', onclick: close }, 'Annuler'), h('button', { class: 'btn', onclick: guard(async () => {
    const body = {};
    if (gs.value) body.groupeSanguin = gs.value;
    if (a.substance.value.trim()) body.allergie = { substance: a.substance.value.trim(), type: a.type.value, statut: a.statut.value, source: a.source.value, reaction: a.reaction.value.trim(), gravite: a.gravite.value, dateDeclaration: a.date.value || undefined };
    else if (statut.value) body.statutAllergies = statut.value;
    if (n.desc.value.trim()) body.antecedent = { type: n.type.value, description: n.desc.value.trim(), date: n.date.value.trim() || undefined, observation: n.obs.value.trim() };
    if (!Object.keys(body).length) throw new Error('Rien à enregistrer');
    await post(`/api/patients/${id}/dossier/completer`, body); close(); toast('Dossier mis à jour'); renderPage();
  }) }, 'Enregistrer')]);
}

// ---------- 1.4 Constantes vitales et mesures médicales ----------
const METRICS = [
  { key: 'temperature', label: 'Température', unit: '°C', dec: 1 },
  { key: 'tension', label: 'Tension artérielle', unit: 'mmHg' },
  { key: 'frequenceCardiaque', label: 'Fréquence cardiaque', unit: 'bpm', dec: 0 },
  { key: 'frequenceRespiratoire', label: 'Fréquence respiratoire', unit: '/min', dec: 0 },
  { key: 'saturation', label: 'Saturation en oxygène', unit: '%', dec: 0 },
  { key: 'poids', label: 'Poids', unit: 'kg', dec: 1 },
  { key: 'taille', label: 'Taille', unit: 'cm', dec: 0 },
];
const hasMetric = (r, k) => (k === 'tension' ? r.systolique != null : r[k] != null);
const fmtMetric = (r, m) => (m.key === 'tension' ? `${r.systolique}/${r.diastolique}` : fNum(r[m.key], m.dec));
const PERIODS = [['3m', '3 mois', 92], ['6m', '6 mois', 183], ['1a', '1 an', 366], ['all', 'Tout', null]];

function imcOf(rows) {
  const w = rows.find((r) => r.poids != null), t = rows.find((r) => r.taille != null);
  if (!w || !t) return null;
  const v = w.poids / ((t.taille / 100) ** 2);
  return { v, cat: v < 18.5 ? 'Insuffisance pondérale' : v < 25 ? 'Corpulence normale' : v < 30 ? 'Surpoids' : 'Obésité' };
}

// Graphique linéaire SVG : axes, grille, courbes, points avec infobulle. Les couleurs viennent du thème (clair / sombre).
function lineChart(rows, series, { unit, dec = 0, title }) {
  const pts = series.map((s) => ({ s, p: rows.filter((r) => r[s.key] != null).map((r) => ({ t: new Date(r.dateMesure).getTime(), v: Number(r[s.key]), r })) }));
  const all = pts.flatMap((x) => x.p);
  if (!all.length) return null;
  const W = 600, H = 230, L = 48, R = 16, T = 16, B = 30;
  let t0 = Math.min(...all.map((x) => x.t)), t1 = Math.max(...all.map((x) => x.t));
  if (t0 === t1) { t0 -= 3 * 86400000; t1 += 3 * 86400000; }
  let lo = Math.min(...all.map((x) => x.v)), hi = Math.max(...all.map((x) => x.v));
  const span = hi - lo || Math.max(1, Math.abs(hi) * 0.1);
  lo -= span * 0.15; hi += span * 0.15;
  // Graduations « rondes » (pas de 1, 2, 5 × 10ⁿ ; entier minimum pour les mesures entières) : jamais deux libellés identiques
  const raw = (hi - lo) / 4, mag = 10 ** Math.floor(Math.log10(raw)), norm = raw / mag;
  let step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
  if (dec === 0 && step < 1) step = 1;
  lo = Math.floor(lo / step + 1e-9) * step; hi = Math.ceil(hi / step - 1e-9) * step;
  const ticks = []; for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  const tdec = step >= 1 ? 0 : Math.min(2, Math.ceil(-Math.log10(step)));
  const X = (t) => L + ((t - t0) / (t1 - t0)) * (W - L - R), Y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'lc', role: 'img', preserveAspectRatio: 'xMidYMid meet' });
  const first = all.reduce((a, b) => (a.t <= b.t ? a : b)), last = all.reduce((a, b) => (a.t >= b.t ? a : b));
  svg.setAttribute('aria-label', `${title} : de ${fNum(first.v, dec)} à ${fNum(last.v, dec)} ${unit} entre le ${fDay(first.t)} et le ${fDay(last.t)}`);
  for (const v of ticks) {
    const y = Y(v);
    svg.append(svgEl('line', { x1: L, x2: W - R, y1: y, y2: y, class: 'lc-grid' }), svgEl('text', { x: L - 8, y: y + 4, class: 'lc-tick', 'text-anchor': 'end' }, fNum(v, tdec)));
  }
  const longRange = t1 - t0 > 300 * 86400000;
  for (let i = 0; i <= 3; i++) {
    const t = t0 + ((t1 - t0) * i) / 3, dt = new Date(t);
    const label = longRange ? dt.toLocaleDateString('fr-FR', { month: 'short', year: '2-digit' }) : dt.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });
    svg.append(svgEl('text', { x: X(t), y: H - 8, class: 'lc-tick', 'text-anchor': i === 0 ? 'start' : i === 3 ? 'end' : 'middle' }, label));
  }
  pts.forEach(({ s, p }, i) => {
    const cls = 's' + (i + 1);
    if (p.length > 1) svg.append(svgEl('path', { d: p.map((q, j) => `${j ? 'L' : 'M'}${X(q.t).toFixed(1)} ${Y(q.v).toFixed(1)}`).join(' '), class: 'lc-line ' + cls }));
    p.forEach((q) => svg.append(svgEl('circle', { cx: X(q.t).toFixed(1), cy: Y(q.v).toFixed(1), r: 4.5, class: 'lc-dot ' + cls }, svgEl('title', null, `${series.length > 1 ? s.label + ' : ' : ''}${fNum(q.v, dec)} ${unit} — ${fDT(q.r.dateMesure)}`))));
  });
  return svg;
}

function chartCard(title, rows, series, opts) {
  const chart = lineChart(rows, series, { ...opts, title });
  const n = new Set(rows.filter((r) => series.some((s) => r[s.key] != null)).map((r) => r.idMesure)).size;
  return h('div', { class: 'card c-6 chart-card' }, h('div', { class: 'card-head' }, h('h2', null, title),
    series.length > 1 && h('div', { class: 'lc-legend' }, series.map((s, i) => h('span', null, h('i', { class: 's' + (i + 1) }), s.label)))),
  chart || h('div', { class: 'empty' }, 'Aucune mesure sur cette période.'),
  chart && n === 1 && h('p', { class: 'small muted', style: 'margin-top:6px' }, "Une seule mesure : la courbe apparaîtra avec les prochaines prises."));
}

function constantesModal(idPatient, name, done) {
  const num = (ph, attrs) => h('input', { type: 'number', inputmode: 'decimal', step: 'any', placeholder: ph, ...attrs });
  const f = {
    temperature: num('37,2'), systolique: num('120', { step: 1 }), diastolique: num('80', { step: 1 }), frequenceCardiaque: num('75', { step: 1 }),
    frequenceRespiratoire: num('16', { step: 1 }), saturation: num('98', { step: 1, max: 100 }), poids: num('65'), taille: num('170'),
  };
  const nowLocal = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  const date = h('input', { type: 'datetime-local', value: nowLocal, max: nowLocal });
  const ctxList = h('datalist', { id: 'ctx-list' }, ['Consultation', 'Hospitalisation', 'Domicile', 'Urgence', 'Contrôle de routine'].map((c) => h('option', { value: c })));
  const ctx = h('input', { maxlength: 200, list: 'ctx-list', placeholder: 'Ex. : consultation, domicile…' });
  modal('Enregistrer des constantes', `${name} — renseignez uniquement les mesures prises`, h('div', null,
    h('div', { class: 'two' }, field('Température (°C)', f.temperature), field('Fréquence cardiaque (bpm)', f.frequenceCardiaque)),
    h('div', { class: 'two' }, field('Tension systolique (mmHg)', f.systolique), field('Tension diastolique (mmHg)', f.diastolique)),
    h('div', { class: 'two' }, field('Fréquence respiratoire (/min)', f.frequenceRespiratoire), field('Saturation en oxygène (%)', f.saturation)),
    h('div', { class: 'two' }, field('Poids (kg)', f.poids), field('Taille (cm)', f.taille)),
    h('div', { class: 'two' }, field('Date et heure', date), field('Contexte', ctx)), ctxList),
  (close) => [h('button', { class: 'btn ghost', onclick: close }, 'Annuler'), h('button', { class: 'btn', onclick: guard(async () => {
    const body = {};
    for (const [k, el] of Object.entries(f)) if (el.value !== '') body[k] = el.value;
    if (!Object.keys(body).length) throw new Error('Renseignez au moins une mesure');
    if (date.value) body.dateMesure = new Date(date.value).toISOString();
    if (ctx.value.trim()) body.contexte = ctx.value.trim();
    await post(`/api/patients/${idPatient}/constantes`, body); close(); toast('Constantes enregistrées'); done();
  }) }, 'Enregistrer')]);
}

function constantesTab(d, p) {
  return { k: 'constantes', label: 'Constantes', build: async () => {
    const all = await get(`/api/patients/${p.idUtilisateur}/constantes`); // du plus récent au plus ancien
    let period = '6m';
    const root = h('div'), body = h('div');
    const draw = () => {
      const days = PERIODS.find((x) => x[0] === period)[2];
      const rows = days ? all.filter((r) => Date.now() - new Date(r.dateMesure).getTime() <= days * 86400000) : all;
      const asc = [...rows].reverse();
      // Dernières valeurs connues (toutes périodes confondues)
      const tiles = METRICS.map((m) => {
        const r = all.find((x) => hasMetric(x, m.key));
        return h('div', { class: 'cv-tile' }, h('span', { class: 'cv-l' }, m.label), r ? h('b', null, fmtMetric(r, m), h('small', null, ' ' + m.unit)) : h('b', { class: 'todo' }, '—'), h('span', { class: 'cv-d' }, r ? fDay(r.dateMesure) : 'Non mesuré'));
      });
      const imc = imcOf(all);
      tiles.push(h('div', { class: 'cv-tile' }, h('span', { class: 'cv-l' }, 'IMC (indicatif)'), imc ? h('b', null, fNum(imc.v, 1), h('small', null, ' kg/m²')) : h('b', { class: 'todo' }, '—'), h('span', { class: 'cv-d' }, imc ? imc.cat : 'Poids et taille requis')));
      body.replaceChildren(
        h('div', { class: 'cv-grid' }, tiles),
        all.length === 0 ? h('div', { class: 'card', style: 'margin-top:14px' }, h('div', { class: 'empty' }, 'Aucune constante enregistrée pour ce patient.'))
          : h('div', null,
            h('div', { class: 'bento', style: 'margin-top:14px' },
              chartCard('Poids', asc, [{ key: 'poids', label: 'Poids' }], { unit: 'kg', dec: 1 }),
              chartCard('Tension artérielle', asc, [{ key: 'systolique', label: 'Systolique' }, { key: 'diastolique', label: 'Diastolique' }], { unit: 'mmHg' }),
              chartCard('Température', asc, [{ key: 'temperature', label: 'Température' }], { unit: '°C', dec: 1 }),
              chartCard('Fréquence cardiaque', asc, [{ key: 'frequenceCardiaque', label: 'Fréquence cardiaque' }], { unit: 'bpm' }),
              chartCard('Saturation en oxygène', asc, [{ key: 'saturation', label: 'Saturation' }], { unit: '%' }),
              chartCard('Fréquence respiratoire', asc, [{ key: 'frequenceRespiratoire', label: 'Fréquence respiratoire' }], { unit: '/min' })),
            h('div', { class: 'card', style: 'margin-top:14px' }, h('h2', { style: 'margin-bottom:10px' }, `Historique des mesures (${rows.length})`),
              rows.length ? h('div', { class: 'table-wrap' }, h('table', { class: 'cv-table' },
                h('thead', null, h('tr', null, ['Date', 'T°', 'Tension', 'FC', 'FR', 'SpO₂', 'Poids', 'Taille', 'Auteur', 'Contexte'].map((t) => h('th', null, t)))),
                h('tbody', null, rows.map((r) => h('tr', null, h('td', null, fDT(r.dateMesure)), h('td', null, r.temperature != null ? fNum(r.temperature) + ' °C' : '—'), h('td', null, r.systolique != null ? `${r.systolique}/${r.diastolique}` : '—'),
                  h('td', null, r.frequenceCardiaque ?? '—'), h('td', null, r.frequenceRespiratoire ?? '—'), h('td', null, r.saturation != null ? r.saturation + ' %' : '—'),
                  h('td', null, r.poids != null ? fNum(r.poids) + ' kg' : '—'), h('td', null, r.taille != null ? fNum(r.taille) + ' cm' : '—'), h('td', null, r.auteur), h('td', null, r.contexte || '—')))))) : h('div', { class: 'empty' }, 'Aucune mesure sur cette période.'))));
    };
    const seg = h('div', { class: 'tabs', role: 'group', 'aria-label': 'Période affichée', style: 'margin:0' }, PERIODS.map(([k, l]) => h('button', { type: 'button', 'aria-pressed': String(k === period), 'data-k': k, onclick: (e) => {
      period = k; seg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.k === k))); draw();
    } }, l)));
    root.append(h('div', { class: 'row between', style: 'margin-bottom:14px;flex-wrap:wrap;gap:10px' }, seg,
      HAS('constante.saisir') && h('button', { class: 'btn sm', onclick: () => constantesModal(p.idUtilisateur, `${p.prenom} ${p.nom}`, reload) }, '+ Enregistrer des constantes')), body);
    draw();
    return root;
  } };
}
