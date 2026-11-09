'use strict';
/* MediCare Pro — fonctionnalités secondaires (hors périmètre obligatoire du mémoire) :
   hospitalisations, lits et chambres, pharmacie complémentaire, résultats d'analyses,
   statistiques et documents administratifs.
   Chargé après app.js : réutilise ses outils (h, icon, get, post, modal, badge…) et s'insère dans NAV / PAGES.
   Même règle de sécurité : tout texte dynamique passe par textContent, jamais par innerHTML. */

// ---------- Icônes, statuts, navigation ----------
Object.assign(ICON, {
  bed: '<path d="M3 19V6M3 15h18v4M21 15v-3a3 3 0 0 0-3-3h-7v6"/><circle cx="7" cy="11.5" r="1.8"/>',
  flask: '<path d="M9 3h6M10 3v6l-5.2 8.6A2 2 0 0 0 6.5 20h11a2 2 0 0 0 1.7-2.4L14 9V3M7.5 14h9"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  printer: '<path d="M7 9V3h10v6M7 17H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2"/><rect x="7" y="14" width="10" height="7" rx="1.5"/>',
  down: '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>',
  box: '<path d="M3 8l9-5 9 5v8l-9 5-9-5zM3 8l9 5 9-5M12 13v8"/>',
});
Object.assign(STATUT, { active: ['En cours', 'ok'] });

const HAS = (p) => (ME && ME.permissions || []).includes(p);
const EXTRA_NAV = {
  Medecin: [['hospitalisations', 'Hospitalisés', 'bed'], ['statistiques', 'Statistiques', 'chart'], ['documents', 'Documents', 'printer']],
  Patient: [['analyses', 'Analyses', 'flask'], ['documents', 'Documents', 'printer']],
  Infirmier: [['hospitalisations', 'Hospitalisés', 'bed'], ['documents', 'Documents', 'printer']],
  Pharmacien: [['pharmacie', 'Pharmacie', 'box'], ['documents', 'Documents', 'printer']],
  Comptable: [['statistiques', 'Statistiques', 'chart'], ['documents', 'Documents', 'printer']],
  Administrateur: [['lits', 'Lits', 'bed'], ['statistiques', 'Statistiques', 'chart'], ['documents', 'Documents', 'printer']],
};
const EXTRA_PAGES = {
  Medecin: { hospitalisations: () => pageHospitalisations(), statistiques: () => pageStatistiques(), documents: () => pageDocuments() },
  Patient: { analyses: () => pageAnalysesPatient(), documents: () => pageDocuments() },
  Infirmier: { hospitalisations: () => pageHospitalisations(), documents: () => pageDocuments() },
  Pharmacien: { pharmacie: () => pagePharmacie(), documents: () => pageDocuments() },
  Comptable: { statistiques: () => pageStatistiques(), documents: () => pageDocuments() },
  Administrateur: { lits: () => pageLits(), statistiques: () => pageStatistiques(), documents: () => pageDocuments() },
};
for (const role of Object.keys(EXTRA_NAV)) { NAV[role].push(...EXTRA_NAV[role]); Object.assign(PAGES[role], EXTRA_PAGES[role]); }

// ---------- Outils communs ----------
const go = (hash) => { location.hash = hash; };
const reload = () => { stopTimers(); renderPage(); };
const daysSince = (from, to) => Math.max(0, Math.floor(((to ? new Date(to) : new Date()) - new Date(from)) / 86400000));
const sejourLabel = (n) => (n === 0 ? "Aujourd'hui" : `${n} j`);
const litLabel = (x) => (x.litNumero ? `Chambre ${x.chambreNumero} · ${x.litNumero}` : 'Lit non affecté');
const nameOf = (o) => `${o.prenom} ${o.nom}`;
const compact = (v) => (Math.abs(v) >= 10000 ? new Intl.NumberFormat('fr-FR', { notation: 'compact', maximumFractionDigits: 1 }).format(v) : String(v));
const tile = (label, sub, ico, onclick) => h('button', { class: 'doc-tile', type: 'button', onclick }, h('span', { class: 'dot' }, icon(ico)), h('span', { class: 'grow' }, h('b', null, label), h('small', null, sub)), icon('down'));

// Choix segmenté (boutons radio stylés comme le choix Consultation / Téléconsultation)
function segmented(name, options, initial, cls) {
  let value = initial;
  const wrap = h('div', { class: 'seg ' + (cls || ''), role: 'radiogroup' });
  const sync = () => wrap.querySelectorAll('.seg-opt').forEach((l) => l.classList.toggle('on', l.dataset.v === value));
  options.forEach(([v, title, sub, ico]) => wrap.append(h('label', { class: 'seg-opt', 'data-v': v },
    h('input', { type: 'radio', name, value: v, checked: v === value, onchange: () => { value = v; sync(); } }), ico && icon(ico), h('span', null, h('b', null, title), sub && h('small', null, sub)))));
  sync();
  return { el: wrap, get value() { return value; } };
}

// ---------- Cartes de tableau de bord (appelées par app.js) ----------
function dashHospitalisation(d) {
  const x = d.hospitalisation;
  if (!x) return null;
  return h('div', { class: 'card c-12' }, h('div', { class: 'card-head' }, h('h2', null, 'Mon hospitalisation'), h('a', { href: '#/hospitalisation/' + x.idHospitalisation }, 'Voir le suivi')),
    h('div', { class: 'item' }, h('div', { class: 'dot' }, icon('bed')), h('div', { class: 'grow' }, h('div', { class: 't' }, x.motif),
      h('div', { class: 's' }, `${litLabel(x)}${x.service ? ' · ' + x.service : ''} · depuis le ${fDay(x.dateEntree)} (${sejourLabel(daysSince(x.dateEntree))}) · Dr ${x.medecin}`)), h('span', { class: 'badge ok' }, 'En cours')));
}
function dashHospitalises(d) {
  const x = d.hospitalises;
  if (!x) return null;
  return [h('div', { class: 'card c-12' }, h('div', { class: 'card-head' }, h('h2', null, `Patients hospitalisés (${x.total})`), h('a', { href: '#/hospitalisations' }, 'Tout voir')),
      h('div', { class: 'list' }, x.liste.length ? x.liste.map((s) => h('button', { class: 'item click', onclick: () => go('#/hospitalisation/' + s.idHospitalisation) }, h('div', { class: 'dot' }, icon('bed')),
        h('div', { class: 'grow' }, h('div', { class: 't' }, s.patient), h('div', { class: 's' }, `${s.motif} · ${litLabel(s)} · ${sejourLabel(daysSince(s.dateEntree))}`)))) : h('div', { class: 'empty' }, 'Aucun patient hospitalisé.')))];
}
function dashStock(d) {
  const x = d.alertesStock;
  return [statCard(x.total, 'Alertes de stock', 'box', x.total ? 'amber' : 'green'),
    h('div', { class: 'card c-12' }, h('div', { class: 'card-head' }, h('h2', null, 'Médicaments à réapprovisionner'), h('a', { href: '#/pharmacie' }, 'Ouvrir la pharmacie')),
      h('div', { class: 'list' }, x.liste.length ? x.liste.map((m) => h('div', { class: 'item' }, h('div', { class: 'dot' }, icon('box')), h('div', { class: 'grow' }, h('div', { class: 't' }, `${m.nom} ${m.dosage || ''}`), h('div', { class: 's' }, `Stock ${m.stock} · seuil ${m.seuilAlerte}`)),
        h('span', { class: 'badge ' + (m.stock <= 0 ? 'err' : 'warn') }, m.stock <= 0 ? 'Rupture' : 'Stock bas'))) : h('div', { class: 'empty' }, 'Tous les stocks sont au-dessus du seuil.')))];
}
function dashLits(d) {
  const x = d.lits, pct = x.total ? Math.round((x.occupes / x.total) * 100) : 0;
  return h('div', { class: 'card c-12' }, h('div', { class: 'card-head' }, h('h2', null, "Occupation des lits"), h('a', { href: '#/lits' }, 'Plan des lits')),
    h('p', { class: 'muted small' }, `${x.occupes} occupé${x.occupes > 1 ? 's' : ''} · ${x.libres} libre${x.libres > 1 ? 's' : ''} sur ${x.total} lits en service (${pct} %)`));
}

// ---------- Aperçu et impression des documents ----------
function docPreview(title, sheetNode) {
  const close = () => { overlay.remove(); document.removeEventListener('keydown', esc); };
  const esc = (e) => { if (e.key === 'Escape') close(); };
  const overlay = h('div', { class: 'overlay doc-overlay', onclick: (e) => { if (e.target === overlay) close(); } },
    h('div', { class: 'doc-wrap', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'doc-bar no-print' }, h('div', null, h('b', null, title), h('small', { class: 'muted' }, 'Aperçu avant impression')),
        h('div', { class: 'row' }, h('button', { class: 'btn ghost', onclick: close }, 'Fermer'), h('button', { class: 'btn', onclick: () => window.print() }, icon('printer'), 'Imprimer / PDF'))),
      sheetNode));
  document.addEventListener('keydown', esc);
  document.body.append(overlay);
}
const sec = (title, node) => h('section', { class: 'sh-sec' }, h('h2', null, title), node);
const shTable = (heads, rows, cls) => h('table', { class: 'sh-table ' + (cls || '') }, h('thead', null, h('tr', null, heads.map((x) => h('th', null, x)))), h('tbody', null, rows.map((r) => h('tr', null, r.map((c) => h('td', null, c))))));
function sheet({ titre, ref, meta, blocks, signature }) {
  const kv = (meta || []).filter(([, v]) => v);
  return h('article', { class: 'sheet' },
    h('header', { class: 'sh-head' }, h('div', { class: 'sh-brand' }, h('img', { src: 'logo.svg', alt: '' }), h('div', null, h('b', null, 'MediCare Pro'), h('small', null, 'Système de gestion hospitalière'))),
      h('div', { class: 'sh-title' }, h('h1', null, titre), ref && h('p', null, ref))),
    kv.length > 0 && h('div', { class: 'sh-meta' }, kv.map(([k, v]) => h('div', null, h('span', null, k), h('b', null, v)))),
    blocks,
    signature && h('div', { class: 'sh-sign' }, h('span', null, 'Fait le ' + fDay(new Date())), h('div', { class: 'box' }, signature)),
    h('footer', { class: 'sh-foot' }, `Document généré par MediCare Pro le ${fDT(new Date())} · ${nameOf(ME)}`));
}
const INTERP = { normal: 'Normal', anormal: 'Anormal', critique: 'Critique' };
const INTERP_BADGE = { normal: 'ok', anormal: 'warn', critique: 'err' };

function printOrdonnance(p) {
  docPreview('Ordonnance', sheet({
    titre: p.numeroOrdonnance ? 'Ordonnance' : 'Prescription', ref: p.numeroOrdonnance,
    meta: [['Patient', p.patient], ['Médecin', 'Dr ' + p.medecin], ['Date', fDay(p.dateOrdonnance || p.dateCreation)], ['Motif', p.consultationMotif]],
    blocks: [sec('Médicaments prescrits', shTable(['Médicament', 'Posologie', 'Durée', 'Quantité'], p.lignes.map((l) => [`${l.medicament}${l.dosage ? ' ' + l.dosage : ''}`, l.posologie || '—', l.duree ? l.duree + ' j' : '—', l.quantite]))),
      p.instructions && sec('Instructions', h('p', null, p.instructions))],
    signature: 'Cachet et signature du médecin',
  }));
}
function printFacture(f) {
  docPreview('Facture', sheet({
    titre: 'Facture', ref: f.numero,
    meta: [['Patient', f.patient], ['Émission', fDay(f.dateEmission)], ['Échéance', f.dateEcheance ? fDay(f.dateEcheance) : null], ['Statut', (STATUT[f.statut] || [f.statut])[0]]],
    blocks: [sec('Prestations', shTable(['Libellé', 'Type', 'Tarif'], f.prestations.map((p) => [p.libelle, p.type || '—', money(p.tarif)]))),
      h('div', { class: 'sh-total' }, h('span', null, 'Montant total'), h('b', null, money(f.montantTotal)))],
    signature: f.statut === 'payee' ? 'Acquittée — cachet du service comptable' : 'Cachet du service comptable',
  }));
}
function analysesTable(rows) {
  return shTable(['Date', 'Analyse', 'Résultat', 'Référence', 'Interprétation'], rows.map((a) => [fDay(a.dateAnalyse), `${a.libelle}${a.categorie ? ' (' + a.categorie + ')' : ''}`, `${a.valeur}${a.unite ? ' ' + a.unite : ''}`, a.reference || '—', INTERP[a.interpretation] + (a.commentaire ? ' — ' + a.commentaire : '')]), 'zebra');
}
function printAnalyses(patient, rows) {
  docPreview("Résultats d'analyses", sheet({
    titre: "Résultats d'analyses", ref: nameOf(patient), meta: [['Patient', nameOf(patient)], ['Date de naissance', patient.dateNaissance ? fDay(patient.dateNaissance) : null], ['Résultats', String(rows.length)]],
    blocks: [rows.length ? sec('Résultats', analysesTable(rows)) : h('p', null, 'Aucun résultat enregistré.')], signature: 'Cachet du praticien',
  }));
}
function printHistorique(d) {
  const p = d.patient;
  docPreview('Historique des consultations', sheet({
    titre: 'Historique des consultations', ref: nameOf(p), meta: [['Patient', nameOf(p)], ['Date de naissance', p.dateNaissance ? fDay(p.dateNaissance) : null], ['Consultations', String(d.historique.length)]],
    blocks: [d.historique.length ? sec('Consultations', shTable(['Date', 'Médecin', 'Motif', 'Diagnostic'], d.historique.map((c) => [fDT(c.dateHeure), 'Dr ' + c.medecin, c.motif || '—', c.diagnostic || '—']), 'zebra')) : h('p', null, 'Aucune consultation enregistrée.')],
    signature: 'Cachet du praticien',
  }));
}
function printCompteRendu(c, d) {
  docPreview('Compte rendu', sheet({
    titre: 'Compte rendu de consultation', ref: fDay(c.dateHeure), meta: [['Patient', nameOf(d.patient)], ['Médecin', 'Dr ' + c.medecin], ['Date', fDT(c.dateHeure)], ['Type', c.teleconsultation ? 'Téléconsultation' : 'Consultation']],
    blocks: [sec('Motif', h('p', null, c.motif || '—')), sec('Diagnostic', h('p', null, c.diagnostic || 'Non précisé')), sec('Compte rendu', h('p', null, c.compteRendu || '—'))], signature: 'Cachet et signature du médecin',
  }));
}
function printResumeDossier(d, analyses, mesures) {
  const p = d.patient, sexe = { F: 'Féminin', M: 'Masculin' }[p.sexe] || p.sexe;
  const T = { medicamenteuse: 'Médicamenteuse', alimentaire: 'Alimentaire', autre: 'Autre' }, ST = { confirmee: 'Confirmée', suspectee: 'Suspectée' }, SRC = { patient: 'Patient', medecin: 'Médecin', document: 'Document médical' };
  const diag = (x) => (!x ? '—' : /^\d{4}$/.test(x) ? x : fDay(x));
  const allergies = d.allergies.length
    ? shTable(['Substance', 'Type', 'Statut', 'Réaction', 'Gravité', 'Source'], d.allergies.map((a) => [a.substance, T[a.type] || a.type, ST[a.statut] || a.statut, a.reaction || '—', a.gravite || '—', SRC[a.source] || a.source]))
    : h('p', null, d.statutAllergies === 'aucune_connue' ? 'Aucune allergie connue à ce jour.' : 'Information non renseignée.');
  const derniere = (k) => (mesures || []).find((m) => m[k] != null);
  const lignes = [['Température', 'temperature', '°C'], ['Fréquence cardiaque', 'frequenceCardiaque', 'bpm'], ['Fréquence respiratoire', 'frequenceRespiratoire', '/min'], ['Saturation en oxygène', 'saturation', '%'], ['Poids', 'poids', 'kg'], ['Taille', 'taille', 'cm']]
    .map(([l, k, u]) => [l, derniere(k)]).filter(([, m]) => m);
  const ta = derniere('systolique');
  const constantes = [...(ta ? [['Tension artérielle', `${ta.systolique}/${ta.diastolique} mmHg`, fDay(ta.dateMesure)]] : []),
    ...lignes.map(([l, m]) => { const k = { 'Température': ['temperature', '°C'], 'Fréquence cardiaque': ['frequenceCardiaque', 'bpm'], 'Fréquence respiratoire': ['frequenceRespiratoire', '/min'], 'Saturation en oxygène': ['saturation', '%'], Poids: ['poids', 'kg'], Taille: ['taille', 'cm'] }[l]; return [l, `${m[k[0]]} ${k[1]}`, fDay(m.dateMesure)]; })];
  docPreview('Résumé du dossier médical', sheet({
    titre: 'Résumé du dossier médical', ref: nameOf(p),
    meta: [['Patient', nameOf(p)], ['Date de naissance', p.dateNaissance ? fDay(p.dateNaissance) : null], ['Sexe', sexe], ['Groupe sanguin', d.groupeSanguin], ['Téléphone', p.telephone], ['Adresse', p.adresse],
      ['Personne à contacter', p.contactNom ? `${p.contactNom}${p.contactLien ? ' (' + p.contactLien + ')' : ''}${p.contactTelephone ? ' · ' + p.contactTelephone : ''}` : null], ['Dossier mis à jour le', fDay(d.dateMiseAJour)]],
    blocks: [
      sec('Allergies et intolérances', allergies),
      sec('Antécédents', d.antecedents.length ? shTable(['Type', 'Description', 'Date', 'Observation'], d.antecedents.map((a) => [a.type || '—', a.description, diag(a.date), a.observation || '—'])) : h('p', null, 'Aucun antécédent.')),
      constantes.length > 0 && sec('Dernières constantes vitales', shTable(['Mesure', 'Valeur', 'Date'], constantes)),
      sec('Dernières consultations', d.historique.length ? shTable(['Date', 'Médecin', 'Motif', 'Diagnostic'], d.historique.slice(0, 5).map((c) => [fDay(c.dateHeure), 'Dr ' + c.medecin, c.motif || '—', c.diagnostic || '—'])) : h('p', null, 'Aucune consultation.')),
      analyses && analyses.length > 0 && sec("Derniers résultats d'analyses", analysesTable(analyses.slice(0, 6)))],
    signature: 'Cachet du praticien',
  }));
}
function printHospitalisation(hs) {
  const fin = hs.statut === 'terminee';
  docPreview(fin ? 'Bulletin de sortie' : "Attestation d'hospitalisation", sheet({
    titre: fin ? "Bulletin de sortie d'hospitalisation" : "Attestation d'hospitalisation", ref: `Séjour n° ${String(hs.idHospitalisation).padStart(4, '0')}`,
    meta: [['Patient', hs.patient], ['Médecin responsable', 'Dr ' + hs.medecin], ["Date d'entrée", fDT(hs.dateEntree)], ['Date de sortie', fin ? fDT(hs.dateSortie) : null], ['Durée', `${daysSince(hs.dateEntree, hs.dateSortie)} jour(s)`], ['Hébergement', hs.litNumero ? `${litLabel(hs)}${hs.service ? ' — ' + hs.service : ''}` : null]],
    blocks: [sec("Motif d'hospitalisation", h('p', null, hs.motif)),
      fin ? sec('Résumé de sortie', h('p', null, hs.resumeSortie || '—')) : h('p', null, `Le patient est actuellement hospitalisé depuis le ${fDay(hs.dateEntree)}.`)],
    signature: 'Cachet et signature du médecin',
  }));
}

// ---------- Hospitalisations ----------
async function admissionModal(preset = {}) {
  let pats, lits, actifs, meds = null;
  try {
    [pats, lits, actifs] = await Promise.all([get('/api/patients'), get('/api/lits?disponibles=1'), get('/api/hospitalisations?statut=active')]);
    if (ME.type !== 'Medecin') meds = await get('/api/medecins');
  } catch (e) { return toast(e.message, true); }
  const deja = new Set(actifs.map((x) => x.idPatient));
  const pat = h('select', null, h('option', { value: '' }, 'Choisir un patient'), pats.map((p) => h('option', { value: p.idUtilisateur, disabled: deja.has(p.idUtilisateur), selected: p.idUtilisateur === preset.idPatient }, `${p.prenom} ${p.nom}${deja.has(p.idUtilisateur) ? ' — déjà hospitalisé' : ''}`)));
  const med = meds && h('select', null, h('option', { value: '' }, 'Choisir un médecin'), meds.map((m) => h('option', { value: m.idUtilisateur }, `Dr ${m.prenom} ${m.nom} — ${m.specialite || ''}`)));
  const motif = h('input', { type: 'text', maxlength: 200, placeholder: 'Ex. : surveillance post-opératoire, bilan…' });
  const lit = h('select', null, h('option', { value: '' }, 'Affecter plus tard'), lits.map((l) => h('option', { value: l.idLit, selected: l.idLit === preset.idLit }, `Chambre ${l.chambreNumero} · ${l.litNumero}${l.service ? ' — ' + l.service : ''}`)));
  const date = h('input', { type: 'datetime-local', max: toLocalInput(new Date()), value: toLocalInput(new Date()) });
  modal("Admission d'un patient", lits.length ? `${lits.length} lit(s) libre(s) en service.` : 'Aucun lit libre : le patient pourra être admis sans lit.',
    h('div', null, field('Patient', pat), med && field('Médecin responsable', med), field("Motif d'hospitalisation", motif), field('Lit', lit), field("Date et heure d'entrée", date)),
    (close) => [h('button', { class: 'btn ghost', onclick: close }, 'Annuler'), h('button', { class: 'btn', onclick: guard(async () => {
      if (!pat.value) throw new Error('Choisissez un patient');
      if (med && !med.value) throw new Error('Choisissez le médecin responsable');
      if (!motif.value.trim()) throw new Error("Indiquez le motif d'hospitalisation");
      const r = await post('/api/hospitalisations', { idPatient: Number(pat.value), idMedecin: med ? Number(med.value) : undefined, motif: motif.value.trim(), idLit: lit.value ? Number(lit.value) : undefined, dateEntree: date.value ? new Date(date.value).toISOString() : undefined });
      close(); toast('Patient admis'); go('#/hospitalisation/' + r.idHospitalisation);
    }) }, 'Admettre')]);
}
async function affectationModal(hs) {
  let lits;
  try { lits = await get('/api/lits?disponibles=1'); } catch (e) { return toast(e.message, true); }
  const sel = h('select', null, lits.length ? lits.map((l) => h('option', { value: l.idLit }, `Chambre ${l.chambreNumero} · ${l.litNumero}${l.service ? ' — ' + l.service : ''}`)) : h('option', { value: '' }, 'Aucun lit libre'));
  modal(hs.litNumero ? 'Changer de lit' : 'Affecter un lit', `${hs.patient} · ${litLabel(hs)}`, h('div', null, field('Lit disponible', sel)),
    (close) => [h('button', { class: 'btn ghost', onclick: close }, 'Annuler'), h('button', { class: 'btn', disabled: !lits.length, onclick: guard(async () => {
      await post(`/api/hospitalisations/${hs.idHospitalisation}/affecter`, { idLit: Number(sel.value) }); close(); toast('Lit affecté'); reload();
    }) }, 'Affecter')]);
}
function sortieModal(hs) {
  const resume = h('textarea', { maxlength: 1500, placeholder: "État à la sortie, traitement, consignes, rendez-vous de contrôle…" });
  modal('Sortie du patient', `${hs.patient} · hospitalisé depuis le ${fDay(hs.dateEntree)}`, h('div', null, field('Résumé de sortie', resume), h('p', { class: 'small muted', style: 'margin-top:10px' }, 'Le lit sera libéré et le séjour clôturé.')),
    (close) => [h('button', { class: 'btn ghost', onclick: close }, 'Annuler'), h('button', { class: 'btn danger', onclick: guard(async () => {
      if (!resume.value.trim()) throw new Error('Rédigez le résumé de sortie');
      await post(`/api/hospitalisations/${hs.idHospitalisation}/sortie`, { resume: resume.value.trim() }); close(); toast('Sortie enregistrée'); reload();
    }) }, 'Enregistrer la sortie')]);
}

function pageHospitalisations() {
  const root = h('div');
  const canAdmit = HAS('hospitalisation.gerer');
  root.append(pageHead('Hospitalisations', 'Admissions, suivi des séjours et affectation des lits.', canAdmit && h('button', { class: 'btn', onclick: () => admissionModal() }, icon('bed'), 'Admettre un patient')));
  let tab = 'cours';
  mount(root, async () => {
    const [rows, rooms] = await Promise.all([get('/api/hospitalisations'), get('/api/chambres')]);
    const actifs = rows.filter((x) => x.statut === 'active'), finis = rows.filter((x) => x.statut === 'terminee');
    const lits = rooms.flatMap((r) => r.lits).filter((l) => l.actif);
    const libres = lits.filter((l) => !l.occupe).length;
    const sansLit = actifs.filter((x) => !x.idLit).length;
    const body = h('div');
    const tabs = h('div', { class: 'tabs', role: 'tablist' });
    const draw = () => {
      tabs.replaceChildren(...[['cours', `En cours (${actifs.length})`], ['finis', `Terminées (${finis.length})`], ['lits', 'Lits et chambres']].map(([k, l]) => h('button', { type: 'button', role: 'tab', 'aria-selected': k === tab ? 'true' : 'false', onclick: () => { tab = k; draw(); } }, l)));
      if (tab === 'cours') body.replaceChildren(h('div', { class: 'card' }, actifs.length ? actifs.map((x) => h('div', { class: 'rdv-row' },
        h('div', { class: 'time' }, x.litNumero ? `${x.chambreNumero}·${x.litNumero}` : '—'),
        h('div', { class: 'main' }, h('button', { class: 'link t', onclick: () => go('#/hospitalisation/' + x.idHospitalisation) }, x.patient), h('div', { class: 's' }, `${x.motif} · Dr ${x.medecin}`)),
        h('div', { class: 'row', style: 'gap:6px' }, x.idLit ? null : h('span', { class: 'badge warn' }, 'Sans lit'), h('span', { class: 'badge grey' }, 'Depuis ' + sejourLabel(daysSince(x.dateEntree)).toLowerCase())),
        h('div', { class: 'acts' }, h('button', { class: 'btn sm soft', onclick: () => go('#/hospitalisation/' + x.idHospitalisation) }, 'Ouvrir le suivi')))) : emptyMsg('Aucun patient hospitalisé actuellement.')));
      else if (tab === 'finis') body.replaceChildren(h('div', { class: 'card table-wrap' }, finis.length ? h('table', null, h('thead', null, h('tr', null, ['Patient', 'Motif', 'Entrée', 'Sortie', 'Durée', ''].map((t) => h('th', null, t)))),
        h('tbody', null, finis.map((x) => h('tr', null, h('td', null, x.patient), h('td', null, x.motif), h('td', null, fDay(x.dateEntree)), h('td', null, fDay(x.dateSortie)), h('td', null, `${daysSince(x.dateEntree, x.dateSortie)} j`),
          h('td', null, h('div', { class: 'row', style: 'justify-content:flex-end' }, h('button', { class: 'btn sm ghost', onclick: () => go('#/hospitalisation/' + x.idHospitalisation) }, 'Ouvrir'))))))) : emptyMsg('Aucun séjour terminé.')));
      else body.replaceChildren(bedMap(rooms, { admit: canAdmit }));
    };
    draw();
    return h('div', null,
      h('div', { class: 'bento', style: 'margin-bottom:18px' }, statCard(actifs.length, 'Patients hospitalisés', 'bed', 'tint'), statCard(libres, 'Lits libres', 'bed', 'green'), statCard(`${lits.length - libres} / ${lits.length}`, 'Lits occupés', 'pulse', 'dark', null, true), statCard(sansLit, 'Séjours sans lit', 'users', 'amber')),
      tabs, body);
  });
  return root;
}

// Plan des chambres : chaque lit est libre, occupé ou hors service. Sans algorithme de disponibilité : état lu tel quel.
function bedMap(rooms, { admit, manage }) {
  if (!rooms.length) return h('div', { class: 'card' }, emptyMsg('Aucune chambre enregistrée.'));
  const bed = (l) => {
    const etat = !l.actif ? 'hs' : l.occupe ? 'occ' : 'libre';
    const label = etat === 'hs' ? 'Hors service' : etat === 'occ' ? (l.patient || 'Occupé') : 'Libre';
    const clickable = (etat === 'occ' && l.idHospitalisation) || (etat === 'libre' && admit);
    const main = h(clickable ? 'button' : 'div', { class: 'bed-main', type: clickable ? 'button' : null, title: etat === 'libre' && admit ? 'Admettre un patient dans ce lit' : null,
      onclick: clickable ? () => (etat === 'occ' ? go('#/hospitalisation/' + l.idHospitalisation) : admissionModal({ idLit: l.idLit })) : null }, icon('bed'), h('span', { class: 'grow' }, h('b', null, l.numero), h('small', null, label)));
    return h('div', { class: 'bed ' + etat }, main,
      manage && etat !== 'occ' && h('button', { class: 'link', type: 'button', onclick: guard(async () => { await post(`/api/lits/${l.idLit}/actif`, { actif: !l.actif }); toast(l.actif ? 'Lit mis hors service' : 'Lit remis en service'); reload(); }) }, l.actif ? 'Mettre hors service' : 'Remettre en service'));
  };
  return h('div', null,
    h('div', { class: 'legend' }, h('span', null, h('i', { class: 'lg libre' }), 'Libre'), h('span', null, h('i', { class: 'lg occ' }), 'Occupé'), h('span', null, h('i', { class: 'lg hs' }), 'Hors service')),
    h('div', { class: 'rooms' }, rooms.map((r) => {
      const occ = r.lits.filter((l) => l.occupe).length, actifs = r.lits.filter((l) => l.actif).length;
      return h('div', { class: 'card room' }, h('div', { class: 'card-head' }, h('div', null, h('h2', null, 'Chambre ' + r.numero), h('p', { class: 'small muted' }, `${r.type}${r.service ? ' · ' + r.service : ''} · ${occ}/${actifs} occupé(s)`)),
        manage && r.lits.length < 8 && h('button', { class: 'btn sm ghost', onclick: guard(async () => { await post(`/api/chambres/${r.idChambre}/lits`); toast('Lit ajouté'); reload(); }) }, '+ Lit')),
        h('div', { class: 'beds' }, r.lits.map(bed)));
    })));
}
function chambreModal() {
  const numero = h('input', { maxlength: 20, placeholder: 'Ex. : 305' });
  const type = h('select', null, ['Standard', 'Double', 'Individuelle', 'Soins intensifs'].map((t) => h('option', null, t)));
  const service = h('input', { maxlength: 60, placeholder: 'Ex. : Cardiologie' });
  const cap = h('input', { type: 'number', min: 1, max: 8, value: 2 });
  modal('Nouvelle chambre', 'Les lits sont créés automatiquement (L1, L2…).', h('div', null, field('Numéro', numero), h('div', { class: 'two' }, field('Type', type), field('Nombre de lits', cap)), field('Service', service)),
    (close) => [h('button', { class: 'btn ghost', onclick: close }, 'Annuler'), h('button', { class: 'btn', onclick: guard(async () => {
      if (!numero.value.trim()) throw new Error('Indiquez le numéro de la chambre');
      await post('/api/chambres', { numero: numero.value.trim(), type: type.value, service: service.value.trim(), capacite: Number(cap.value) }); close(); toast('Chambre créée'); reload();
    }) }, 'Créer')]);
}
function pageLits() {
  const root = h('div', null, pageHead('Chambres et lits', "Gérez la capacité d'accueil de l'établissement.", h('button', { class: 'btn', onclick: chambreModal }, '+ Chambre')));
  mount(root, async () => {
    const rooms = await get('/api/chambres');
    const lits = rooms.flatMap((r) => r.lits);
    const actifs = lits.filter((l) => l.actif);
    return h('div', null, h('div', { class: 'bento', style: 'margin-bottom:18px' },
      statCard(rooms.length, 'Chambres', 'home', 'tint'), statCard(actifs.length, 'Lits en service', 'bed', 'dark'), statCard(actifs.filter((l) => l.occupe).length, 'Lits occupés', 'pulse', 'amber'), statCard(actifs.filter((l) => !l.occupe).length, 'Lits libres', 'bed', 'green')),
      bedMap(rooms, { manage: true }));
  });
  return root;
}

function pageHospitalisation(id) {
  const root = h('div');
  mount(root, async () => {
    const hs = await get('/api/hospitalisations/' + id);
    const staff = HAS('hospitalisation.gerer'), actif = hs.statut === 'active';
    const obs = h('textarea', { maxlength: 1500, placeholder: 'Observation, évolution, soins réalisés…', 'aria-label': 'Observation' });
    const vit = (label, attrs) => h('label', { class: 'f vit' }, label, h('input', attrs));
    const t = vit('Temp. (°C)', { type: 'number', step: '0.1', min: 30, max: 45, placeholder: '37.0', inputmode: 'decimal' });
    const p = vit('Pouls (/min)', { type: 'number', min: 20, max: 250, placeholder: '80' });
    const ta = vit('Tension', { type: 'text', maxlength: 12, placeholder: '12/8' });
    const sp = vit('SpO₂ (%)', { type: 'number', min: 50, max: 100, placeholder: '98' });
    const val = (l) => l.querySelector('input').value.trim();
    const kv = (k, v) => h('div', { class: 'kv' }, h('span', null, k), h('span', null, v));
    const head = pageHead(hs.patient, hs.motif, h('div', { class: 'row' },
      actif ? h('span', { class: 'live' }, 'Hospitalisé') : badge('terminee'),
      staff && actif && h('button', { class: 'btn soft', onclick: () => affectationModal(hs) }, icon('bed'), hs.idLit ? 'Changer de lit' : 'Affecter un lit'),
      HAS('hospitalisation.gerer') && ME.type === 'Medecin' && actif && h('button', { class: 'btn danger', onclick: () => sortieModal(hs) }, 'Sortie'),
      h('button', { class: 'btn ghost', onclick: () => printHospitalisation(hs) }, icon('printer'), actif ? 'Attestation' : 'Bulletin de sortie'),
      h('button', { class: 'btn ghost', onclick: () => history.back() }, 'Retour')));
    const suivi = hs.suivis.length ? h('ol', { class: 'tl' }, hs.suivis.map((s) => h('li', { class: s.type }, h('div', { class: 'when' }, fDT(s.dateHeure)),
      h('div', { class: 'row between' }, h('div', { class: 'what' }, { admission: 'Admission', transfert: 'Transfert de lit', sortie: 'Sortie', note: 'Observation' }[s.type]), h('span', { class: 'small muted' }, s.auteur)),
      h('p', { class: 'small', style: 'margin-top:2px' }, s.contenu),
      (s.temperature != null || s.pouls != null || s.tension || s.saturation != null) && h('div', { class: 'vitals' },
        s.temperature != null && h('span', { class: 'chip' }, `${String(s.temperature).replace('.', ',')} °C`), s.pouls != null && h('span', { class: 'chip' }, `${s.pouls} /min`),
        s.tension && h('span', { class: 'chip' }, `TA ${s.tension}`), s.saturation != null && h('span', { class: 'chip' }, `SpO₂ ${s.saturation} %`))))) : emptyMsg('Aucun suivi.');
    return h('div', null, head, h('div', { class: 'bento' },
      h('div', { class: 'card c-4' }, h('h2', { style: 'margin-bottom:8px' }, 'Séjour'),
        kv('Patient', ME.type === 'Patient' ? hs.patient : h('button', { class: 'link', onclick: () => go('#/dossier/' + hs.idPatient) }, hs.patient)), kv('Médecin responsable', 'Dr ' + hs.medecin),
        kv('Hébergement', hs.litNumero ? `Chambre ${hs.chambreNumero} · ${hs.litNumero}` : 'Lit non affecté'), hs.service && kv('Service', hs.service), kv("Date d'entrée", fDT(hs.dateEntree)),
        kv('Durée', actif ? sejourLabel(daysSince(hs.dateEntree)) : `${daysSince(hs.dateEntree, hs.dateSortie)} j`), !actif && kv('Date de sortie', fDT(hs.dateSortie)), !actif && hs.resumeSortie && h('p', { class: 'small muted', style: 'margin-top:10px' }, hs.resumeSortie)),
      staff && actif ? h('div', { class: 'card c-8' }, h('h2', { style: 'margin-bottom:6px' }, 'Nouvelle observation'), obs, h('div', { class: 'vit-grid' }, t, p, ta, sp),
        h('div', { class: 'row', style: 'justify-content:flex-end;margin-top:14px' }, h('button', { class: 'btn', onclick: guard(async () => {
          if (!obs.value.trim()) throw new Error('Saisissez une observation');
          await post(`/api/hospitalisations/${hs.idHospitalisation}/suivi`, { contenu: obs.value.trim(), temperature: val(t) || undefined, pouls: val(p) || undefined, tension: val(ta) || undefined, saturation: val(sp) || undefined });
          toast('Observation enregistrée'); reload();
        }) }, 'Enregistrer l\'observation'))) : h('div', { class: 'card c-8' }, h('h2', { style: 'margin-bottom:6px' }, 'Suivi médical'), h('p', { class: 'muted' }, actif ? "Votre suivi est renseigné par l'équipe soignante." : 'Séjour terminé : le suivi est en lecture seule.')),
      h('div', { class: 'card c-12' }, h('h2', { style: 'margin-bottom:14px' }, 'Suivi de l\'hospitalisation'), suivi)));
  });
  return root;
}

// ---------- Résultats d'analyses ----------
function analysesView(rows, { onAdd, onPrint }) {
  let only = false;
  const box = h('div');
  const draw = () => {
    const shown = only ? rows.filter((a) => a.interpretation !== 'normal') : rows;
    box.replaceChildren(shown.length ? h('div', { class: 'table-wrap' }, h('table', null, h('thead', null, h('tr', null, ['Date', 'Analyse', 'Résultat', 'Référence', 'Interprétation', 'Saisi par'].map((x) => h('th', null, x)))),
      h('tbody', null, shown.map((a) => h('tr', null, h('td', null, fDay(a.dateAnalyse)), h('td', null, h('div', null, a.libelle), h('div', { class: 'small muted' }, a.categorie + (a.commentaire ? ' · ' + a.commentaire : ''))),
        h('td', null, h('strong', { class: 'interp ' + a.interpretation }, `${a.valeur}${a.unite ? ' ' + a.unite : ''}`)), h('td', null, a.reference || '—'), h('td', null, h('span', { class: 'badge ' + INTERP_BADGE[a.interpretation] }, INTERP[a.interpretation])), h('td', { class: 'small muted' }, a.auteur)))))) : emptyMsg(only ? 'Aucun résultat anormal.' : "Aucun résultat d'analyse enregistré."));
  };
  draw();
  const abn = rows.filter((a) => a.interpretation !== 'normal').length;
  return h('div', { class: 'card' }, h('div', { class: 'row between', style: 'margin-bottom:14px' },
    h('label', { class: 'check', style: 'margin:0' }, h('input', { type: 'checkbox', onchange: (e) => { only = e.target.checked; draw(); } }), `Afficher uniquement les résultats anormaux (${abn})`),
    h('div', { class: 'row' }, onAdd && h('button', { class: 'btn sm', onclick: onAdd }, '+ Résultat'), rows.length > 0 && h('button', { class: 'btn sm ghost', onclick: onPrint }, icon('printer'), 'Imprimer'))), box);
}
function analyseModal(idPatient, patientName, done) {
  const cat = h('select', null, ['Hématologie', 'Biochimie', 'Sérologie', 'Microbiologie', 'Imagerie', 'Autre'].map((c) => h('option', null, c)));
  const lib = h('input', { maxlength: 100, placeholder: 'Ex. : Glycémie à jeun' });
  const val = h('input', { maxlength: 60, placeholder: 'Ex. : 1.02' }), unite = h('input', { maxlength: 20, placeholder: 'g/L' });
  const ref = h('input', { maxlength: 60, placeholder: 'Ex. : 0.70 – 1.10' });
  const date = h('input', { type: 'date', max: new Date().toISOString().slice(0, 10), value: new Date().toISOString().slice(0, 10) });
  const com = h('input', { maxlength: 500, placeholder: 'Facultatif' });
  const interp = segmented('interp', [['normal', 'Normal'], ['anormal', 'Anormal'], ['critique', 'Critique']], 'normal', 'three');
  modal("Enregistrer un résultat d'analyse", patientName, h('div', null, h('div', { class: 'two' }, field('Catégorie', cat), field("Date de l'analyse", date)), field('Analyse', lib), h('div', { class: 'two' }, field('Résultat', val), field('Unité', unite)), field('Valeurs de référence', ref),
    h('div', { class: 'f-label' }, 'Interprétation'), interp.el, field('Commentaire', com)),
  (close) => [h('button', { class: 'btn ghost', onclick: close }, 'Annuler'), h('button', { class: 'btn', onclick: guard(async () => {
    if (!lib.value.trim() || !val.value.trim()) throw new Error("Renseignez l'analyse et son résultat");
    await post('/api/analyses', { idPatient, categorie: cat.value, libelle: lib.value.trim(), valeur: val.value.trim(), unite: unite.value.trim(), reference: ref.value.trim(), interpretation: interp.value, commentaire: com.value.trim(), dateAnalyse: date.value });
    close(); toast('Résultat enregistré'); done();
  }) }, 'Enregistrer')]);
}
function pageAnalysesPatient() {
  const root = h('div', null, pageHead("Mes résultats d'analyses", 'Résultats enregistrés dans votre dossier médical.'));
  mount(root, async () => {
    const rows = await get('/api/analyses');
    const d = await get(`/api/patients/${ME.idUtilisateur}/dossier`);
    return analysesView(rows, { onPrint: () => printAnalyses(d.patient, rows) });
  });
  return root;
}

// ---------- Onglets supplémentaires du dossier médical (appelés par dossierTabs) ----------
function dossierExtraTabs(d, p) {
  const id = p.idUtilisateur;
  return [
    ...(HAS('constante.consulter') ? [constantesTab(d, p)] : []),
    { k: 'hosp', label: 'Hospitalisations', build: async () => {
      const rows = await get('/api/hospitalisations?patient=' + id);
      const canAdmit = HAS('hospitalisation.gerer') && !rows.some((x) => x.statut === 'active');
      return h('div', { class: 'card' }, canAdmit && h('div', { class: 'row', style: 'justify-content:flex-end;margin-bottom:10px' }, h('button', { class: 'btn sm soft', onclick: () => admissionModal({ idPatient: id }) }, icon('bed'), 'Admettre ce patient')),
        rows.length ? h('div', { class: 'list' }, rows.map((x) => h('button', { class: 'item click', onclick: () => go('#/hospitalisation/' + x.idHospitalisation) }, h('div', { class: 'dot' }, icon('bed')),
          h('div', { class: 'grow' }, h('div', { class: 't' }, x.motif), h('div', { class: 's' }, `${fDay(x.dateEntree)}${x.dateSortie ? ' → ' + fDay(x.dateSortie) : ''} · ${litLabel(x)}`)), x.statut === 'active' ? h('span', { class: 'badge ok' }, 'En cours') : badge('terminee')))) : emptyMsg('Aucune hospitalisation.'));
    } },
    { k: 'analyses', label: 'Analyses', build: async () => {
      const rows = await get(ME.type === 'Patient' ? '/api/analyses' : '/api/analyses?patient=' + id);
      return analysesView(rows, { onAdd: HAS('analyse.saisir') ? () => analyseModal(id, nameOf(p), reload) : null, onPrint: () => printAnalyses(p, rows) });
    } },
  ].filter((t) => HAS({ constantes: 'constante.consulter', hosp: 'hospitalisation.consulter', analyses: 'analyse.consulter' }[t.k]));
}
async function imprimerDossier(id) {
  const d = await get(`/api/patients/${id}/dossier`);
  let a = []; try { a = await get(ME.type === 'Patient' ? '/api/analyses' : '/api/analyses?patient=' + id); } catch { /* droits insuffisants : résumé sans analyses */ }
  let m = []; try { m = await get(`/api/patients/${id}/constantes`); } catch { /* droits insuffisants : résumé sans constantes */ }
  printResumeDossier(d, a, m);
}

// ---------- Pharmacie ----------
const ETAT_STOCK = { ok: ['En stock', 'ok'], bas: ['Stock bas', 'warn'], rupture: ['Rupture', 'err'] };
const MVT = { entree: ['Entrée', 'ok'], sortie: ['Sortie', 'warn'], ajustement: ['Ajustement', ''], delivrance: ['Délivrance', ''] };
function mouvementModal(m) {
  const type = segmented('mvt', [['entree', 'Entrée', 'Réception'], ['sortie', 'Sortie', 'Perte, péremption'], ['ajustement', 'Inventaire', 'Nouveau stock']], 'entree', 'three');
  const qte = h('input', { type: 'number', min: 0, step: 1, inputmode: 'numeric', placeholder: '0' });
  const motif = h('input', { maxlength: 120, placeholder: 'Ex. : livraison fournisseur, inventaire…' });
  modal('Mouvement de stock', `${m.nom} ${m.dosage || ''} · stock actuel : ${m.stock}`, h('div', null, type.el, field('Quantité (ou nouveau stock pour un inventaire)', qte), field('Motif', motif)),
    (close) => [h('button', { class: 'btn ghost', onclick: close }, 'Annuler'), h('button', { class: 'btn', onclick: guard(async () => {
      if (qte.value === '') throw new Error('Indiquez une quantité');
      await post(`/api/pharmacie/medicaments/${m.idMedicament}/mouvement`, { type: type.value, quantite: Number(qte.value), motif: motif.value.trim() || undefined }); close(); toast('Stock mis à jour'); reload();
    }) }, 'Enregistrer')]);
}
function medicamentModal() {
  const f = {};
  const inp = (k, ph, attrs) => (f[k] = h('input', { placeholder: ph, ...attrs }));
  modal('Nouveau médicament', 'Ajoutez une référence au catalogue de la pharmacie.', h('div', null, field('Nom commercial', inp('nom', 'Ex. : Doliprane', { maxlength: 80 })), h('div', { class: 'two' }, field('DCI', inp('dci', 'Paracétamol', { maxlength: 80 })), field('Forme', inp('forme', 'Comprimé', { maxlength: 40 }))),
    h('div', { class: 'two' }, field('Dosage', inp('dosage', '500 mg', { maxlength: 40 })), field('Prix unitaire (FCFA)', inp('prix', '0', { type: 'number', min: 0 }))),
    h('div', { class: 'two' }, field('Stock initial', inp('stock', '0', { type: 'number', min: 0, step: 1 })), field("Seuil d'alerte", inp('seuil', '10', { type: 'number', min: 0, step: 1 }))), field('Fournisseur', inp('fournisseur', 'Facultatif', { maxlength: 80 }))),
  (close) => [h('button', { class: 'btn ghost', onclick: close }, 'Annuler'), h('button', { class: 'btn', onclick: guard(async () => {
    if (!f.nom.value.trim()) throw new Error('Indiquez le nom du médicament');
    await post('/api/pharmacie/medicaments', { nom: f.nom.value.trim(), dci: f.dci.value.trim(), forme: f.forme.value.trim(), dosage: f.dosage.value.trim(), prixUnitaire: f.prix.value || undefined, stock: f.stock.value || 0, seuilAlerte: f.seuil.value || 10, fournisseur: f.fournisseur.value.trim() });
    close(); toast('Médicament ajouté'); reload();
  }) }, 'Ajouter')]);
}
function pagePharmacie() {
  const root = h('div', null, pageHead('Pharmacie', 'Stock de médicaments, délivrances et mouvements.', h('button', { class: 'btn', onclick: medicamentModal }, '+ Médicament')));
  let tab = 'stock', q = '';
  mount(root, async () => {
    const [stock, deliv, mouv] = await Promise.all([get('/api/pharmacie/stock'), get('/api/pharmacie/delivrances'), get('/api/pharmacie/mouvements')]);
    const body = h('div'), tabs = h('div', { class: 'tabs', role: 'tablist' });
    const search = h('input', { type: 'search', placeholder: 'Rechercher un médicament…', 'aria-label': 'Rechercher un médicament', style: 'max-width:340px;margin:0 0 14px', oninput: (e) => { q = e.target.value.trim().toLowerCase(); if (tab === 'stock') drawStock(); } });
    const tblWrap = h('div', { class: 'table-wrap' });
    const drawStock = () => {
      const rows = stock.filter((m) => !q || `${m.nom} ${m.dci || ''}`.toLowerCase().includes(q));
      tblWrap.replaceChildren(rows.length ? h('table', null, h('thead', null, h('tr', null, ['Médicament', 'Stock', 'État', 'Seuil', 'Prix', 'Fournisseur', ''].map((t) => h('th', null, t)))),
        h('tbody', null, rows.map((m) => h('tr', null, h('td', null, h('div', null, m.nom), h('div', { class: 'small muted' }, [m.dci, m.forme, m.dosage].filter(Boolean).join(' · '))), h('td', null, h('strong', { class: 'interp ' + (m.etat === 'rupture' ? 'critique' : m.etat === 'bas' ? 'anormal' : 'normal') }, m.stock)),
          h('td', null, h('span', { class: 'badge ' + ETAT_STOCK[m.etat][1] }, ETAT_STOCK[m.etat][0])), h('td', null, m.seuilAlerte), h('td', null, m.prixUnitaire != null ? money(m.prixUnitaire) : '—'), h('td', { class: 'small muted' }, m.fournisseur || '—'),
          h('td', null, h('div', { class: 'row', style: 'justify-content:flex-end' }, h('button', { class: 'btn sm soft', onclick: () => mouvementModal(m) }, 'Mouvement'))))))) : emptyMsg('Aucun médicament trouvé.'));
    };
    const draw = () => {
      tabs.replaceChildren(...[['stock', `Stock (${stock.length})`], ['deliv', `Délivrances (${deliv.length})`], ['mouv', 'Mouvements']].map(([k, l]) => h('button', { type: 'button', role: 'tab', 'aria-selected': k === tab ? 'true' : 'false', onclick: () => { tab = k; draw(); } }, l)));
      if (tab === 'stock') { drawStock(); body.replaceChildren(h('div', { class: 'card' }, search, tblWrap)); }
      else if (tab === 'deliv') body.replaceChildren(deliv.length ? h('div', { class: 'bento' }, deliv.map((x) => h('div', { class: 'card c-6' }, h('div', { class: 'rx' }, h('div', { class: 'h' }, h('strong', null, x.patient), x.lignes.some((l) => l.quantiteDelivree < l.quantite) ? h('span', { class: 'badge warn' }, 'Partielle') : h('span', { class: 'badge ok' }, 'Complète')),
        h('p', { class: 'small muted', style: 'margin:4px 0' }, `${x.numeroOrdonnance || 'Ordonnance'} · Dr ${x.medecin} · délivrée le ${x.dateDelivrance ? fDay(x.dateDelivrance) : fDay(x.dateCreation)}${x.pharmacien ? ' par ' + x.pharmacien : ''}`),
        x.lignes.map((l) => h('div', { class: 'med small' }, h('b', null, `${l.medicament} ${l.dosage || ''}`), h('span', { class: 'muted' }, `délivré ${l.quantiteDelivree} / ${l.quantite}`))))))) : h('div', { class: 'card' }, emptyMsg('Aucune ordonnance délivrée.')));
      else body.replaceChildren(h('div', { class: 'card table-wrap' }, mouv.length ? h('table', null, h('thead', null, h('tr', null, ['Date', 'Médicament', 'Type', 'Quantité', 'Motif', 'Par'].map((t) => h('th', null, t)))),
        h('tbody', null, mouv.map((x) => h('tr', null, h('td', null, fDT(x.dateMouvement)), h('td', null, x.medicament), h('td', null, h('span', { class: 'badge ' + MVT[x.type][1] }, MVT[x.type][0])), h('td', null, h('strong', null, (x.quantite > 0 ? '+' : '') + x.quantite)), h('td', { class: 'small muted' }, x.motif || '—'), h('td', { class: 'small muted' }, x.pharmacien || '—'))))) : emptyMsg('Aucun mouvement.')));
    };
    draw();
    const valeur = stock.reduce((s, m) => s + m.stock * (m.prixUnitaire || 0), 0);
    return h('div', null, h('div', { class: 'bento', style: 'margin-bottom:18px' },
      statCard(stock.length, 'Références', 'box', 'tint'), statCard(stock.filter((m) => m.etat === 'bas').length, 'Stock bas', 'pill', 'amber'), statCard(stock.filter((m) => m.etat === 'rupture').length, 'Ruptures', 'pill', 'dark'), statCard(money(valeur), 'Valeur du stock', 'euro', 'green', null, true)), tabs, body);
  });
  return root;
}

// ---------- Statistiques ----------
function barChart(data) {
  const max = Math.max(1, ...data.map((x) => x.value));
  return h('div', { class: 'bars', style: 'margin-top:14px', role: 'img', 'aria-label': data.map((x) => `${x.label} : ${x.value}`).join(', ') },
    data.map((x, i) => h('div', { class: 'bar' + (i === data.length - 1 ? ' today' : '') }, h('b', null, compact(x.value)), h('i', { style: `height:${Math.round((x.value / max) * 70)}px` }), h('span', null, x.label))));
}
function hBarChart(data) {
  if (!data.length) return emptyMsg('Pas encore de données.');
  const max = Math.max(1, ...data.map((x) => x.value));
  return h('div', { class: 'hbars' }, data.map((x) => h('div', { class: 'hbar' }, h('div', { class: 'hl' }, h('span', null, x.label), h('b', null, compact(x.value))), h('div', { class: 'track' }, h('i', { style: `width:${Math.max(3, Math.round((x.value / max) * 100))}%` })))));
}
function pageStatistiques() {
  const root = h('div', null, pageHead('Tableaux de bord et statistiques', 'Indicateurs simples sur l\'activité de l\'établissement.'));
  mount(root, async () => {
    const d = await get('/api/statistiques');
    return h('div', { class: 'bento' }, d.kpis.map((k) => statCard(k.value, k.hint ? `${k.label} · ${k.hint}` : k.label, k.icon, k.tone, null, k.small || String(k.value).length > 6)),
      d.charts.map((c) => h('div', { class: 'card c-6' }, h('h2', null, c.title), c.kind === 'bars' ? barChart(c.data) : h('div', { style: 'margin-top:14px' }, hBarChart(c.data)))));
  });
  return root;
}

// ---------- Documents administratifs : impressions et exports ----------
const download = (blob, nom) => { const a = h('a', { href: URL.createObjectURL(blob), download: nom }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); };
function pageDocuments() {
  const root = h('div', null, pageHead('Documents', 'Imprimez vos documents et exportez les données de gestion.'));
  const isPatient = ME.type === 'Patient', isStaff = ['Medecin', 'Infirmier'].includes(ME.type);
  if (isPatient || isStaff) {
    const sel = isStaff ? h('select', { 'aria-label': 'Patient' }, h('option', { value: '' }, 'Chargement…')) : null;
    if (sel) get('/api/patients').then((pp) => sel.replaceChildren(h('option', { value: '' }, 'Choisir un patient'), ...pp.map((x) => h('option', { value: x.idUtilisateur }, nameOf(x))))).catch(() => {});
    const target = () => { const id = isPatient ? ME.idUtilisateur : Number(sel.value); if (!id) throw new Error('Choisissez d\'abord un patient'); return id; };
    root.append(h('div', { class: 'card', style: 'margin-bottom:18px' }, h('h2', null, isPatient ? 'Mon dossier' : 'Documents du dossier patient'),
      h('p', { class: 'small muted', style: 'margin:4px 0 12px' }, isPatient ? 'Ordonnances et factures s\'impriment depuis leurs pages ; séjours depuis « Mon dossier › Hospitalisations ».' : 'Choisissez un patient, puis le document à imprimer. Ordonnances, factures et séjours s\'impriment depuis leurs pages.'), sel && h('div', { style: 'max-width:360px;margin-bottom:12px' }, sel),
      h('div', { class: 'doc-grid' },
        tile('Résumé du dossier médical', 'Identité, allergies, antécédents, derniers résultats', 'file', guard(async () => imprimerDossier(target()))),
        tile("Résultats d'analyses", 'Bulletin complet des résultats enregistrés', 'flask', guard(async () => { const id = target(); const [d, a] = await Promise.all([get(`/api/patients/${id}/dossier`), get(isPatient ? '/api/analyses' : '/api/analyses?patient=' + id)]); printAnalyses(d.patient, a); })),
        tile('Historique des consultations', 'Liste des consultations et diagnostics', 'cal', guard(async () => printHistorique(await get(`/api/patients/${target()}/dossier`)))))));
  }
  if (HAS('document.exporter')) {
    mount(root, async () => {
      const list = await get('/api/export');
      if (!list.length) return h('div', { class: 'card' }, emptyMsg('Aucun export disponible pour votre rôle.'));
      return h('div', { class: 'card' }, h('h2', null, 'Exports de données (CSV)'), h('p', { class: 'small muted', style: 'margin:4px 0 12px' }, 'Fichiers compatibles Excel (séparateur « ; », encodage UTF-8).'),
        h('div', { class: 'doc-grid' }, list.map((e) => tile(e.label, e.desc, 'down', guard(async () => { download(await get('/api/export/' + e.type), `${e.type}-${new Date().toISOString().slice(0, 10)}.csv`); toast('Export téléchargé'); })))));
    });
  }
  return root;
}
