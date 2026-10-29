'use strict';
/* MediCare Pro — interface web (JavaScript natif, aucune dépendance).
   Tout texte dynamique passe par textContent (jamais innerHTML) pour éviter les injections. */

// ---------- Outils ----------
const $app = document.getElementById('app');
const session = {
  get token() { return sessionStorage.getItem('mc_token'); },
  set token(v) { v ? sessionStorage.setItem('mc_token', v) : sessionStorage.removeItem('mc_token'); },
};
let ME = null;
let timers = [];

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
const ICON = {
  home: '<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  cal: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4M16 3v4M3 10h18"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5a6.5 6.5 0 0 1 3.5 5.5"/>',
  file: '<path d="M6 3h8l5 5v13H6z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
  pill: '<rect x="3" y="9" width="18" height="7" rx="3.5" transform="rotate(-35 12 12)"/><path d="M9.5 8.5l5 5"/>',
  video: '<rect x="3" y="6" width="13" height="12" rx="3"/><path d="M16 11l5-3v8l-5-3"/>',
  euro: '<path d="M18 6.5A7 7 0 1 0 18 17.5M4 10h9M4 14h9"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
  lock: '<rect x="4" y="10" width="16" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  heart: '<path d="M12 20s-7-4.4-9-9.2C1.8 7.6 3.6 4.5 6.8 4.5c2 0 3.6 1.1 5.2 3 1.6-1.9 3.2-3 5.2-3 3.2 0 5 3.1 3.8 6.3-2 4.8-9 9.2-9 9.2z"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3.5 7l8.5 6 8.5-6"/>',
  tel: '<path d="M5 4h4l1.5 4-2 1.5a11 11 0 0 0 6 6L16 13.5l4 1.5v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"/>',
  pulse: '<path d="M3 12h4l2.5-6 4 12 2.5-6H21"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  cam: '<rect x="3" y="6" width="13" height="12" rx="3"/><path d="M16 11l5-3v8l-5-3"/>',
  phone: '<path d="M4 15c4-4 12-4 16 0l-2.5 2.5-3-1.5v-2.5a9 9 0 0 0-3 0V16l-3 1.5z"/>',
  list: '<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
  out: '<path d="M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5M15 8l4 4-4 4M19 12H9"/>',
};
function icon(name) {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor');
  s.setAttribute('stroke-width', '1.8'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round'); s.setAttribute('aria-hidden', 'true');
  s.innerHTML = ICON[name] || ''; // chaînes statiques internes uniquement
  return s;
}
const fDate = (d) => new Date(d).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
const fTime = (d) => new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const fDT = (d) => `${fDate(d)} · ${fTime(d)}`;
const fDay = (d) => new Date(d).toLocaleDateString('fr-FR');
const money = (n) => new Intl.NumberFormat('fr-FR').format(n) + ' FCFA';
const initials = (o) => ((o.prenom || o.nom || '?')[0] + (o.nom && o.prenom ? o.nom[0] : '')).toUpperCase();
const toLocalInput = (d) => { const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 16); };
const STATUT = {
  planifie: ['Planifié', ''], confirme: ['Confirmé', 'ok'], termine: ['Terminé', 'ok'], annule: ['Annulé', 'grey'],
  creee: ['Créée', 'warn'], ordonnance_generee: ['Ordonnance prête', ''], traitee: ['Traitée', 'ok'],
  emise: ['En attente', 'warn'], payee: ['Payée', 'ok'], annulee: ['Annulée', 'grey'], en_cours: ['En cours', 'ok'], terminee: ['Terminée', 'grey'],
};
const badge = (s) => { const [l, c] = STATUT[s] || [s, 'grey']; return h('span', { class: 'badge ' + c }, l); };

async function api(method, url, body) {
  const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json', ...(session.token ? { Authorization: 'Bearer ' + session.token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const ct = r.headers.get('content-type') || '';
  const data = ct.includes('json') ? await r.json() : await r.blob();
  if (!r.ok) {
    if (r.status === 401 && ME) { logout(true); }
    throw new Error(data.erreur || 'Erreur ' + r.status);
  }
  return data;
}
const get = (u) => api('GET', u);
const post = (u, b) => api('POST', u, b || {});

function toast(msg, isErr) {
  const t = h('div', { class: 'toast' + (isErr ? ' err' : ''), role: isErr ? 'alert' : 'status' }, msg);
  document.getElementById('toasts').append(t);
  setTimeout(() => t.remove(), isErr ? 5000 : 2800);
}
const guard = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message, true); } };

function modal(title, subtitle, body, actions) {
  const close = () => { overlay.remove(); document.removeEventListener('keydown', esc); };
  const esc = (e) => { if (e.key === 'Escape') close(); };
  const overlay = h('div', { class: 'overlay', onclick: (e) => { if (e.target === overlay) close(); } },
    h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('h2', null, title), subtitle && h('p', { class: 'muted small' }, subtitle), body,
      actions && h('div', { class: 'actions' }, actions(close))));
  document.addEventListener('keydown', esc);
  document.body.append(overlay);
  const first = overlay.querySelector('input,select,textarea'); if (first) first.focus();
  return close;
}
const field = (label, input) => h('label', { class: 'f' }, label, input);
const loading = () => h('div', { class: 'empty' }, 'Chargement…');
function mount(el, promiseFn) {
  const slot = h('div', null, loading());
  promiseFn().then((n) => slot.replaceChildren(n)).catch((e) => slot.replaceChildren(h('div', { class: 'err' }, e.message)));
  el.append(slot);
  return slot;
}
const emptyMsg = (t) => h('div', { class: 'empty' }, t);
const pageHead = (title, sub, action) => h('div', { class: 'page-head' }, h('div', null, h('h1', null, title), sub && h('p', null, sub)), action);

// ---------- Connexion ----------
const DEMO = [['Médecin', 'medecin@medicare.pro'], ['Patient', 'patient@medicare.pro'], ['Infirmier', 'infirmier@medicare.pro'], ['Pharmacien', 'pharmacien@medicare.pro'], ['Comptable', 'comptable@medicare.pro'], ['Admin', 'admin@medicare.pro']];
let authView = 'login';
const authArt = () => h('section', { class: 'login-art', 'aria-hidden': 'true' },
  h('div', { class: 'brand' }, h('img', { src: 'logo.svg', alt: '' }), h('span', null, 'MediCare Pro')),
  h('div', null, ecgArt(), h('h2', null, 'La gestion hospitalière, sans friction.'), h('p', null, 'Dossiers, rendez-vous, prescriptions et facturation réunis dans un seul espace sécurisé.')),
  h('ul', null, h('li', null, icon('lock'), 'Accès par rôle'), h('li', null, icon('shield'), 'Données protégées'), h('li', null, icon('pulse'), 'Suivi centralisé')));
function ecgArt() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 560 150'); svg.setAttribute('class', 'ecg'); svg.setAttribute('fill', 'none');
  svg.innerHTML = '<defs><linearGradient id="eg" x1="0" x2="1"><stop offset="0" stop-color="#38D6F5" stop-opacity=".1"/><stop offset=".5" stop-color="#38D6F5"/><stop offset="1" stop-color="#8B7CFF"/></linearGradient></defs>' +
    '<g stroke="rgba(148,170,205,.12)"><path d="M0 25h560M0 75h560M0 125h560M70 0v150M210 0v150M350 0v150M490 0v150"/></g>' +
    '<path class="line" d="M0 80h120l14-10 12 10h34l12-62 26 110 20-70 14 22h60l12-8 12 8h90l12-30 14 52 12-22h108" stroke="url(#eg)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>';
  return svg;
}
function renderLogin(msg, opts = {}) {
  authView = 'login';
  stopTimers();
  const email = h('input', { type: 'email', required: true, autocomplete: 'username', placeholder: 'prenom.nom@medicare.pro' });
  const pw = h('input', { type: 'password', required: true, autocomplete: 'current-password', placeholder: '••••••••' });
  if (opts.email) email.value = opts.email;
  const err = h('div', { class: 'err', hidden: true, role: 'alert' });
  const submit = h('button', { class: 'btn block', type: 'submit' }, 'Se connecter');
  const form = h('form', { novalidate: true, onsubmit: async (e) => {
    e.preventDefault(); err.hidden = true;
    if (!email.value.trim() || !pw.value) { err.textContent = 'Saisissez votre e-mail et votre mot de passe.'; err.hidden = false; return; }
    submit.classList.add('busy'); submit.setAttribute('aria-busy', 'true');
    try {
      const r = await api('POST', '/api/login', { email: email.value, motDePasse: pw.value });
      session.token = r.token; ME = r.user; location.hash = ''; renderShell();
    } catch (ex) {
      err.textContent = ex.message; err.hidden = false; err.classList.remove('shake'); void err.offsetWidth; err.classList.add('shake');
      submit.classList.remove('busy'); submit.removeAttribute('aria-busy');
    }
  } },
    field('Adresse e-mail', email), field('Mot de passe', pw),
    h('button', { class: 'forgot', type: 'button', onclick: () => toast('Contactez un administrateur pour réinitialiser votre mot de passe.') }, 'Mot de passe oublié ?'),
    err, submit);
  $app.replaceChildren(h('div', { class: 'login' },
    authArt(),
    h('section', { class: 'login-pane' }, h('div', { class: 'login-card' },
      h('div', { class: 'brand' }, h('img', { src: 'logo.svg', alt: '' }), h('div', null, 'MediCare Pro', h('small', null, 'Gestion hospitalière'))),
      h('h1', null, 'Connexion'), h('p', { class: 'muted' }, 'Accédez à votre espace de travail.'),
      opts.ok && h('div', { class: 'ok-msg', role: 'status' }, icon('heart'), opts.ok),
      msg && h('div', { class: 'err', role: 'alert' }, msg), form,
      h('p', { class: 'alt-link' }, 'Pas encore de compte ? ', h('a', { href: '#/inscription' }, 'Créer un compte patient')),
      h('div', { class: 'demo' }, h('p', { class: 'small muted' }, 'Comptes de démonstration · mot de passe : medicare123'),
        h('div', { class: 'demo-grid' }, DEMO.map(([l, m]) => h('button', { class: 'chip-btn', type: 'button', onclick: () => { email.value = m; pw.value = 'medicare123'; } }, l)))),
      h('p', { class: 'secure' }, icon('lock'), 'Session limitée à 8 h · accès selon votre rôle')))));
  if (opts.email) pw.focus();
}
function renderRegister() {
  authView = 'register';
  stopTimers();
  const mk = (type, attrs) => h('input', { type, ...attrs });
  const prenom = mk('text', { autocomplete: 'given-name', placeholder: 'Votre prénom', maxlength: 60 });
  const nom = mk('text', { autocomplete: 'family-name', placeholder: 'Votre nom', maxlength: 60 });
  const naissance = mk('date', { autocomplete: 'bday', min: '1900-01-01', max: new Date().toISOString().slice(0, 10) });
  const tel = mk('tel', { autocomplete: 'tel', placeholder: '77 123 45 67', maxlength: 20 });
  const email = mk('email', { autocomplete: 'email', placeholder: 'votre@email.com', maxlength: 120 });
  const pw = mk('password', { autocomplete: 'new-password', placeholder: 'Min. 8 caractères', maxlength: 128 });
  const conf = mk('password', { autocomplete: 'new-password', placeholder: 'Confirmer', maxlength: 128 });
  const show = h('input', { type: 'checkbox', id: 'show-pw', onchange: () => { const t = show.checked ? 'text' : 'password'; pw.type = t; conf.type = t; } });
  const errs = {};
  const fld = (key, label, input, ico, cls) => {
    errs[key] = h('span', { class: 'fe', id: 'e-' + key, role: 'alert' });
    input.setAttribute('aria-describedby', 'e-' + key);
    input.addEventListener('input', () => { errs[key].textContent = ''; input.removeAttribute('aria-invalid'); });
    return h('label', { class: 'f ' + (cls || '') }, label, h('div', { class: 'inp' + (ico ? ' has-ic' : '') }, ico && icon(ico), input), errs[key]);
  };
  const globalErr = h('div', { class: 'err', hidden: true, role: 'alert' });
  const submit = h('button', { class: 'btn block heart', type: 'submit' }, icon('heart'), 'Créer mon compte patient');
  const fail = (key, msg, input) => { errs[key].textContent = msg; input.setAttribute('aria-invalid', 'true'); return input; };
  const form = h('form', { novalidate: true, class: 'reg-grid', onsubmit: async (e) => {
    e.preventDefault(); globalErr.hidden = true;
    Object.values(errs).forEach((x) => { x.textContent = ''; });
    [prenom, nom, naissance, tel, email, pw, conf].forEach((i) => i.removeAttribute('aria-invalid'));
    let first = null;
    const chk = (cond, key, msg, input) => { if (cond) { const i = fail(key, msg, input); first = first || i; } };
    chk(!prenom.value.trim(), 'prenom', 'Saisissez votre prénom.', prenom);
    chk(!nom.value.trim(), 'nom', 'Saisissez votre nom.', nom);
    chk(!naissance.value, 'naissance', 'Indiquez votre date de naissance.', naissance);
    chk(naissance.value && naissance.value > naissance.max, 'naissance', 'La date ne peut pas être dans le futur.', naissance);
    chk(tel.value.trim() && !/^[+\d][\d\s().-]{5,19}$/.test(tel.value.trim()), 'tel', 'Numéro de téléphone invalide.', tel);
    chk(!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.value.trim()), 'email', 'Saisissez une adresse e-mail valide.', email);
    chk(pw.value.length < 8, 'pw', '8 caractères minimum.', pw);
    chk(conf.value !== pw.value, 'conf', 'Les mots de passe ne correspondent pas.', conf);
    if (first) { first.focus(); return; }
    submit.classList.add('busy'); submit.setAttribute('aria-busy', 'true');
    try {
      const r = await api('POST', '/api/inscription', { prenom: prenom.value.trim(), nom: nom.value.trim(), dateNaissance: naissance.value, telephone: tel.value.trim() || undefined, email: email.value.trim(), motDePasse: pw.value, confirmation: conf.value });
      location.hash = '';
      renderLogin(null, { ok: 'Compte créé. Connectez-vous pour accéder à votre espace patient.', email: r.email });
    } catch (ex) {
      globalErr.textContent = ex.message; globalErr.hidden = false; globalErr.classList.remove('shake'); void globalErr.offsetWidth; globalErr.classList.add('shake');
      submit.classList.remove('busy'); submit.removeAttribute('aria-busy');
    }
  } },
    fld('prenom', 'Prénom *', prenom, null), fld('nom', 'Nom *', nom, null),
    fld('naissance', 'Date de naissance *', naissance, null), fld('tel', 'Téléphone', tel, 'tel'),
    fld('email', 'Email *', email, 'mail', 'full'),
    fld('pw', 'Mot de passe *', pw, 'lock'), fld('conf', 'Confirmer *', conf, 'lock'),
    h('label', { class: 'check full', for: 'show-pw' }, show, 'Afficher le mot de passe'),
    h('div', { class: 'full' }, globalErr, submit));
  $app.replaceChildren(h('div', { class: 'login' }, authArt(),
    h('section', { class: 'login-pane' }, h('div', { class: 'login-card wide' },
      h('div', { class: 'brand' }, h('img', { src: 'logo.svg', alt: '' }), h('div', null, 'MediCare Pro', h('small', null, 'Gestion hospitalière'))),
      h('h1', { class: 'reg-title' }, icon('heart'), 'Inscription Patient'),
      h('p', { class: 'muted' }, 'Créez votre compte pour accéder à votre espace santé personnel.'),
      form,
      h('p', { class: 'alt-link' }, 'Déjà inscrit ? ', h('a', { href: '#/' }, 'Se connecter'))))));
  prenom.focus();
}
function logout(expired) {
  stopTimers();
  api('POST', '/api/logout').catch(() => {});
  session.token = null; ME = null; location.hash = '';
  renderLogin(expired === true ? 'Session expirée, veuillez vous reconnecter.' : null);
}
function stopTimers() { timers.forEach(clearInterval); timers = []; }

// ---------- Navigation par rôle ----------
const ROLE_LABEL = { Medecin: 'Médecin', Patient: 'Patient', Infirmier: 'Infirmier', Pharmacien: 'Pharmacien', Comptable: 'Comptable', Administrateur: 'Administrateur' };
const NAV = {
  Medecin: [['', 'Accueil', 'home'], ['rdv', 'Mes rendez-vous', 'cal'], ['patients', 'Patients', 'users'], ['prescriptions', 'Prescriptions', 'pill'], ['tele', 'Téléconsult.', 'video']],
  Patient: [['', 'Accueil', 'home'], ['dossier', 'Mon dossier', 'file'], ['rdv', 'Rendez-vous', 'cal'], ['ordonnances', 'Ordonnances', 'pill'], ['factures', 'Factures', 'euro'], ['tele', 'Téléconsult.', 'video']],
  Infirmier: [['', 'Accueil', 'home'], ['rdv', 'Rendez-vous', 'cal'], ['patients', 'Dossiers', 'users']],
  Pharmacien: [['', 'Accueil', 'home'], ['prescriptions', 'Prescriptions', 'pill']],
  Comptable: [['', 'Accueil', 'home'], ['factures', 'Factures', 'euro']],
  Administrateur: [['', 'Accueil', 'home'], ['utilisateurs', 'Comptes', 'users'], ['roles', 'Rôles', 'shield']],
};
const PAGES = {
  Medecin: { '': dashMedecin, rdv: pageMesRdv, agenda: pageMesRdv, patients: pagePatients, prescriptions: pagePrescriptions, tele: pageTeleList },
  Patient: { '': dashPatient, dossier: () => pageDossier(ME.idUtilisateur, true), rdv: pageRdv, ordonnances: pagePrescriptions, factures: pageFactures, tele: pageTeleList },
  Infirmier: { '': dashSimple, rdv: pageRdv, patients: pagePatients },
  Pharmacien: { '': dashSimple, prescriptions: pagePrescriptions },
  Comptable: { '': dashSimple, factures: pageFactures },
  Administrateur: { '': dashSimple, utilisateurs: pageUsers, roles: pageRoles },
};
function route() { const p = (location.hash.replace(/^#\/?/, '') || '').split('/'); return { name: p[0], arg: p[1] }; }

function renderShell() {
  if (!ME) return renderLogin();
  const nav = NAV[ME.type];
  const content = h('main', { id: 'main' });
  const mkTab = (n) => h('button', { class: 'tab', 'data-r': n[0], onclick: () => { location.hash = '#/' + n[0]; }, 'aria-label': n[1] }, icon(n[2]), n[1]);
  const userBox = h('div', { class: 'user' }, h('div', { class: 'avatar' }, initials(ME)),
    h('div', { class: 'grow' }, h('div', { class: 'small', style: 'font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis' }, ME.type === 'Medecin' ? 'Dr ' + ME.nom : `${ME.prenom} ${ME.nom}`), h('div', { class: 'small muted' }, ROLE_LABEL[ME.type] || ME.type)),
    window.themeToggle(),
    h('button', { class: 'out', onclick: () => logout(), 'aria-label': 'Se déconnecter', title: 'Se déconnecter' }, icon('out')));
  $app.replaceChildren(h('div', { class: 'shell' },
    h('aside', { class: 'side' }, h('div', { class: 'brand' }, h('img', { src: 'logo.svg', alt: '' }), 'MediCare Pro'), h('div', { class: 'status' }, h('i'), 'Système opérationnel'), h('nav', null, nav.map(mkTab)), userBox),
    h('div', { class: 'content' },
      h('header', { class: 'top' }, h('div', { class: 'brand' }, h('img', { src: 'logo.svg', alt: '' }), 'MediCare Pro'),
        h('div', { class: 'row-actions' }, window.themeToggle(), h('button', { class: 'avatar', onclick: () => logout(), 'aria-label': 'Se déconnecter', title: 'Se déconnecter' }, initials(ME)))),
      content),
    h('nav', { class: 'tabbar' }, nav.map(mkTab))));
  renderPage();
}
function renderPage() {
  if (!ME) return;
  stopTimers();
  const { name, arg } = route();
  const main = document.getElementById('main'); if (!main) return;
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.dataset.r === (name === 'dossier' && ME.type !== 'Patient' ? 'patients' : name === 'salle' ? 'tele' : name === 'hospitalisation' ? 'hospitalisations' : name)));
  let view;
  if (name === 'dossier' && arg && ME.type !== 'Patient') view = pageDossier(Number(arg));
  else if (name === 'salle' && arg) view = pageSalle(Number(arg));
  else if (name === 'hospitalisation' && arg && HAS('hospitalisation.consulter')) view = pageHospitalisation(Number(arg));
  else view = (PAGES[ME.type][name] || PAGES[ME.type][''])();
  main.replaceChildren(view);
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', () => {
  if (!ME) { const want = location.hash === '#/inscription' ? 'register' : 'login'; if (want !== authView) (want === 'register' ? renderRegister() : renderLogin()); return; }
  renderPage();
});

// ---------- Tableaux de bord ----------
function dashMedecin() {
  const root = h('div');
  mount(root, async () => {
    const d = await get('/api/dashboard');
    const jours = ['dim', 'lun', 'mar', 'mer', 'jeu', 'ven', 'sam'];
    const todayKey = new Date().toISOString().slice(0, 10);
    const semaine = [];
    for (let i = -3; i <= 3; i++) { const dt = new Date(); dt.setDate(dt.getDate() + i); const k = dt.toISOString().slice(0, 10); semaine.push({ jour: k, n: (d.stats.parSemaine.find((x) => x.jour === k) || { n: 0 }).n }); }
    const max = Math.max(1, ...semaine.map((x) => x.n));
    const hour = new Date().getHours();
    const search = h('input', { type: 'search', placeholder: 'Rechercher un patient…', 'aria-label': 'Rechercher un patient' });
    const results = h('div', { class: 'list' });
    let all = null;
    search.addEventListener('input', guard(async () => {
      if (!all) all = await get('/api/patients');
      const t = search.value.trim().toLowerCase();
      results.replaceChildren(...(t ? all.filter((p) => (p.nom + ' ' + p.prenom).toLowerCase().includes(t)).slice(0, 4).map(patientRow) : []));
    }));
    return h('div', null,
      h('div', { class: 'bento' },
        h('div', { class: 'card hello c-7' }, h('div', { class: 'who' }, h('div', { class: 'avatar' }, initials(ME)), h('span', { class: 'role-tag' }, 'Médecin')),
          h('p', { class: 'muted small' }, new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })),
          h('h1', null, `${hour < 18 ? 'Bonjour' : 'Bonsoir'}, Dr ${ME.nom}`),
          h('p', { class: 'muted', style: 'margin-top:6px' }, d.stats.rdvAujourdhui ? `${d.stats.rdvAujourdhui} rendez-vous prévu${d.stats.rdvAujourdhui > 1 ? 's' : ''} aujourd'hui.` : "Aucun rendez-vous aujourd'hui.")),
        h('div', { class: 'card hero c-5' }, h('h2', null, 'Consultation à distance'), h('p', null, 'Ouvrez une salle sécurisée avec votre patient : messages et échange de documents.'),
          h('button', { class: 'btn', onclick: () => startTele() }, icon('video'), 'Démarrer une téléconsultation'),
          d.teleEnCours.length > 0 && h('p', { style: 'margin-top:12px;position:relative;z-index:1' }, 'En cours : ', d.teleEnCours.map((t) => h('button', { class: 'link', style: 'color:#fff;text-decoration:underline;margin-right:8px', onclick: () => { location.hash = '#/salle/' + t.idConsultation; } }, t.patient)))),
        statCard(d.stats.rdvAujourdhui, "Rendez-vous aujourd'hui", 'cal', 'tint', semaine.map((x) => x.n)),
        statCard(d.stats.consultationsMois, 'Consultations ce mois', 'file', 'dark'),
        statCard(d.prescriptions.length, 'Prescriptions récentes', 'pill', 'green'),
        statCard(d.prochains.length, 'Rendez-vous à venir', 'users', ''),
        dashHospitalises(d),
        h('div', { class: 'card c-6' }, h('div', { class: 'card-head' }, h('h2', null, "Agenda du jour"), h('a', { href: '#/rdv' }, 'Tout voir')),
          h('div', { class: 'list' }, d.agenda.length ? d.agenda.map((r) => agendaRow(r)) : emptyMsg('Journée libre.'))),
        h('div', { class: 'card c-6' }, h('div', { class: 'card-head' }, h('h2', null, 'Dossier médical — accès rapide')),
          search, results,
          h('div', { class: 'section-title' }, 'Patients récents'),
          h('div', { class: 'chips' }, d.patientsRecents.map((p) => h('button', { class: 'chip', onclick: () => { location.hash = '#/dossier/' + p.idUtilisateur; } }, `${p.prenom} ${p.nom}`)))),
        h('div', { class: 'card c-6' }, h('h2', null, 'Rendez-vous sur 7 jours'),
          h('div', { class: 'bars', style: 'margin-top:14px', role: 'img', 'aria-label': 'Nombre de rendez-vous par jour' },
            semaine.map((x) => h('div', { class: 'bar' + (x.jour === todayKey ? ' today' : '') }, h('b', null, x.n), h('i', { style: `height:${Math.round((x.n / max) * 70)}px` }), h('span', null, jours[new Date(x.jour + 'T12:00').getDay()] + ' ' + x.jour.slice(8)))))),
        h('div', { class: 'card c-6' }, h('h2', { style: 'margin-bottom:12px' }, 'Prochains rendez-vous'),
          h('div', { class: 'list' }, d.prochains.length ? d.prochains.map((r) => h('div', { class: 'item' }, h('div', { class: 'time' }, fDate(r.dateHeure)), h('div', null, h('div', { class: 't' }, r.patient), h('div', { class: 's' }, `${fTime(r.dateHeure)} · ${r.motif || ''}`)))) : emptyMsg('Rien de prévu.'))),
        h('div', { class: 'card c-12' }, h('div', { class: 'card-head' }, h('h2', null, 'Prescriptions récentes'), h('a', { href: '#/prescriptions' }, 'Tout voir')),
          d.prescriptions.length ? d.prescriptions.map((p) => rxCard(p, true)) : emptyMsg('Aucune prescription.'))));
  });
  return h('div', null, root);
}
function spark(vals) {
  const ns = 'http://www.w3.org/2000/svg'; const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 84 30'); svg.setAttribute('class', 'spark'); svg.setAttribute('aria-hidden', 'true');
  const max = Math.max(1, ...vals); const pts = vals.map((v, i) => [Math.round((i / Math.max(1, vals.length - 1)) * 80) + 2, 26 - Math.round((v / max) * 22)]);
  const path = document.createElementNS(ns, 'path'); path.setAttribute('d', pts.map((p, i) => (i ? 'L' : 'M') + p[0] + ' ' + p[1]).join(' ')); svg.append(path); return svg;
}
const statCard = (n, l, ico, cls, series, small) => h('div', { class: 'card stat half c-3 ' + (cls || '') },
  h('div', { class: 'top-row' }, h('div', { class: 'ico' }, icon(ico)), series && spark(series)),
  h('div', null, h('div', { class: 'n' + (small ? ' sm' : '') }, n), h('div', { class: 'l', style: 'margin-top:6px' }, l)));
const isTele = (r) => r.typeRdv === 'teleconsultation';
const actifRdv = (r) => ['planifie', 'confirme'].includes(r.statut);
const typeBadge = (r) => h('span', { class: 'badge ' + (isTele(r) ? 'violet' : 'grey') }, isTele(r) ? 'Téléconsultation' : 'Consultation');
const startTeleRdv = guard(async (r) => { const t = await post('/api/tele/demarrer', { idRdv: r.idRdv }); location.hash = '#/salle/' + t.idConsultation; });
const agendaRow = (r, reload) => h('div', { class: 'item' }, h('div', { class: 'time' }, fTime(r.dateHeure)),
  h('div', { class: 'grow' }, h('div', { class: 't' }, r.patient), h('div', { class: 's' }, r.motif || '')), typeBadge(r),
  r.statut === 'termine' ? badge('termine') : ME.type === 'Medecin'
    ? (isTele(r)
      ? h('button', { class: 'btn sm soft', onclick: () => (r.idConsultation ? (location.hash = '#/salle/' + r.idConsultation) : startTeleRdv(r)) }, r.idConsultation ? 'Reprendre' : 'Démarrer')
      : h('button', { class: 'btn sm soft', onclick: () => consultationModal(r.idPatient, r, reload) }, 'Consulter'))
    : badge(r.statut));
const patientRow = (p) => h('button', { class: 'item click', onclick: () => { location.hash = '#/dossier/' + p.idUtilisateur; } }, h('div', { class: 'dot' }, initials(p)), h('div', null, h('div', { class: 't' }, `${p.prenom} ${p.nom}`), h('div', { class: 's' }, p.dateNaissance ? 'Né(e) le ' + fDay(p.dateNaissance) : '')));

function dashPatient() {
  const root = h('div');
  mount(root, async () => {
    const d = await get('/api/dashboard');
    return h('div', null, h('div', { class: 'bento' },
      h('div', { class: 'card hello c-8' }, h('div', { class: 'who' }, h('div', { class: 'avatar' }, initials(ME)), h('span', { class: 'role-tag' }, 'Patient')), h('h1', null, `Bonjour ${ME.prenom}`), h('p', { class: 'muted', style: 'margin-top:6px' }, d.rdv.length ? `Prochain rendez-vous : ${fDT(d.rdv[0].dateHeure)} avec Dr ${d.rdv[0].medecin}.` : 'Aucun rendez-vous à venir.')),
      h('div', { class: 'card hero c-4' }, h('h2', null, 'Prendre rendez-vous'), h('p', null, 'Choisissez un médecin et un créneau.'), h('button', { class: 'btn', onclick: () => bookModal() }, 'Nouveau rendez-vous')),
      d.teleEnCours.length > 0 && h('div', { class: 'card c-12', style: 'border-color:rgba(61,220,151,.35);background:linear-gradient(135deg,rgba(61,220,151,.12),transparent),var(--surface)' }, h('div', { class: 'row between' }, h('div', null, h('span', { class: 'live' }, 'Téléconsultation en cours'), h('p', { style: 'margin-top:6px' }, 'Dr ' + d.teleEnCours[0].medecin + ' vous attend.')), h('button', { class: 'btn', onclick: () => { location.hash = '#/salle/' + d.teleEnCours[0].idConsultation; } }, 'Rejoindre'))),
      dashHospitalisation(d),
      h('div', { class: 'card c-6' }, h('div', { class: 'card-head' }, h('h2', null, 'Mes rendez-vous'), h('a', { href: '#/rdv' }, 'Tout voir')), h('div', { class: 'list' }, d.rdv.length ? d.rdv.map(rdvItem) : emptyMsg('Aucun rendez-vous.'))),
      h('div', { class: 'card c-6' }, h('div', { class: 'card-head' }, h('h2', null, 'Mes ordonnances'), h('a', { href: '#/ordonnances' }, 'Tout voir')), d.ordonnances.length ? d.ordonnances.map((p) => rxCard(p)) : emptyMsg('Aucune ordonnance.')),
      h('div', { class: 'card c-12' }, h('div', { class: 'card-head' }, h('h2', null, 'Mes factures'), h('a', { href: '#/factures' }, 'Tout voir')), d.factures.length ? factureTable(d.factures, false) : emptyMsg('Aucune facture.'))));
  });
  return h('div', null, root);
}
function dashSimple() {
  const root = h('div');
  mount(root, async () => {
    const d = await get('/api/dashboard');
    const tile = (n, l, cls, ico, small) => statCard(n, l, ico, cls, null, small);
    let tiles, extra;
    if (d.type === 'Pharmacien') tiles = [tile(d.aTraiter, 'Prescriptions à traiter', 'amber', 'pill'), tile(d.traitees, 'Prescriptions traitées', 'green', 'pill')];
    else if (d.type === 'Comptable') tiles = [tile(d.emises, 'Factures en attente', 'amber', 'euro'), tile(d.payees, 'Factures payées', 'green', 'euro'), tile(money(d.montantAttendu), 'Montant en attente', 'tint', 'euro', true)];
    else if (d.type === 'Administrateur') tiles = [tile(d.utilisateurs, 'Comptes', 'tint', 'users'), tile(d.actifs, 'Comptes actifs', 'green', 'pulse'), tile(d.roles, 'Rôles', 'dark', 'shield')];
    else { tiles = []; extra = [dashHospitalises(d), h('div', { class: 'card c-12' }, h('div', { class: 'card-head' }, h('h2', null, 'Rendez-vous à venir'), h('a', { href: '#/rdv' }, 'Gérer')), h('div', { class: 'list' }, d.rdv.length ? d.rdv.map(rdvItem) : emptyMsg('Aucun rendez-vous.')))]; }
    if (d.type === 'Pharmacien') extra = dashStock(d);
    if (d.type === 'Administrateur') { tiles.push(statCard(`${d.lits.occupes} / ${d.lits.total}`, 'Lits occupés', 'bed', 'amber', null, true)); extra = dashLits(d); }
    return h('div', null, h('div', { class: 'bento' }, h('div', { class: 'card hello c-12' }, h('div', { class: 'who' }, h('div', { class: 'avatar' }, initials(ME)), h('span', { class: 'role-tag' }, ROLE_LABEL[ME.type])), h('h1', null, `Bonjour ${ME.prenom}`), h('p', { class: 'muted', style: 'margin-top:4px' }, 'Espace ' + (ROLE_LABEL[ME.type] || ME.type).toLowerCase())), tiles, extra));
  });
  return h('div', null, root);
}
const rdvItem = (r) => h('div', { class: 'item' }, h('div', { class: 'time' }, fDate(r.dateHeure)), h('div', { class: 'grow' }, h('div', { class: 't' }, ME.type === 'Patient' ? 'Dr ' + r.medecin : r.patient), h('div', { class: 's' }, `${fTime(r.dateHeure)} · ${r.motif || ''}`)), typeBadge(r), badge(r.statut));

// ---------- Rendez-vous ----------
function pageRdv() {
  const root = h('div');
  const isPatient = ME.type === 'Patient';
  const reload = () => { stopTimers(); renderPage(); };
  root.append(pageHead('Rendez-vous', isPatient ? 'Prenez et suivez vos rendez-vous.' : 'Planification et rappels.', h('button', { class: 'btn', onclick: () => bookModal(reload) }, '+ Nouveau')));
  mount(root, async () => {
    const rows = await get('/api/rdv');
    if (!rows.length) return h('div', { class: 'card' }, emptyMsg('Aucun rendez-vous.'));
    return h('div', { class: 'card table-wrap' }, h('table', null,
      h('thead', null, h('tr', null, ['Date', isPatient ? 'Médecin' : 'Patient', ...(isPatient ? [] : ['Médecin']), 'Motif', 'Type', 'Statut', ''].map((t) => h('th', null, t)))),
      h('tbody', null, rows.map((r) => h('tr', null,
        h('td', null, fDT(r.dateHeure)), h('td', null, isPatient ? 'Dr ' + r.medecin : r.patient), !isPatient && h('td', null, 'Dr ' + r.medecin), h('td', null, r.motif || ''), h('td', null, typeBadge(r)),
        h('td', null, badge(r.statut), r.rappelEnvoye ? h('span', { class: 'badge grey', style: 'margin-left:6px' }, 'Rappel envoyé') : null),
        h('td', null, h('div', { class: 'row', style: 'justify-content:flex-end' },
          isPatient && isTele(r) && r.teleStatut === 'en_cours' && h('button', { class: 'btn sm', onclick: () => { location.hash = '#/salle/' + r.idConsultation; } }, 'Rejoindre'),
          ME.type === 'Medecin' && r.statut === 'planifie' && h('button', { class: 'btn sm soft', onclick: () => consultationModal(r.idPatient, r, reload) }, 'Consulter'),
          !isPatient && ['planifie', 'confirme'].includes(r.statut) && !r.rappelEnvoye && h('button', { class: 'btn sm ghost', onclick: guard(async () => { await post(`/api/rdv/${r.idRdv}/rappel`); toast('Rappel envoyé au patient'); reload(); }) }, 'Rappel'),
          ['planifie', 'confirme'].includes(r.statut) && h('button', { class: 'btn sm danger', onclick: guard(async () => { if (confirm('Annuler ce rendez-vous ?')) { await post(`/api/rdv/${r.idRdv}/annuler`); toast('Rendez-vous annulé'); reload(); } }) }, 'Annuler'))))))));
  });
  return root;
}
// ---------- Mes rendez-vous (médecin) ----------
let mesRdvFiltre = null, mesRdvType = 'all';
function reporterModal(r, done) {
  const date = h('input', { type: 'datetime-local', min: toLocalInput(new Date()), step: 900, value: toLocalInput(r.dateHeure) });
  modal('Reporter le rendez-vous', `${r.patient} · actuellement le ${fDT(r.dateHeure)}`,
    h('div', null, field('Nouvelle date et heure', date), h('p', { class: 'small muted', style: 'margin-top:10px' }, 'Le rendez-vous repasse à « Planifié » et le rappel pourra être renvoyé.')),
    (close) => [h('button', { class: 'btn ghost', onclick: close }, 'Annuler'), h('button', { class: 'btn', onclick: guard(async () => {
      if (!date.value) throw new Error('Choisissez une date et une heure');
      await post(`/api/rdv/${r.idRdv}/reporter`, { dateHeure: new Date(date.value).toISOString() });
      close(); toast('Rendez-vous reporté'); done();
    }) }, 'Reporter')]);
}
function rdvActions(r, reload) {
  if (!actifRdv(r)) return [];
  const A = [];
  if (isTele(r)) A.push(r.idConsultation
    ? h('button', { class: 'btn sm', onclick: () => { location.hash = '#/salle/' + r.idConsultation; } }, icon('video'), 'Reprendre la salle')
    : h('button', { class: 'btn sm', onclick: () => startTeleRdv(r) }, icon('video'), 'Démarrer la téléconsultation'));
  else A.push(h('button', { class: 'btn sm soft', onclick: () => consultationModal(r.idPatient, r, reload) }, 'Consulter'));
  if (r.idConsultation) return A; // appel en cours : plus de report ni d'annulation
  if (r.statut === 'planifie') A.push(h('button', { class: 'btn sm soft', onclick: guard(async () => { await post(`/api/rdv/${r.idRdv}/confirmer`); toast('Rendez-vous confirmé'); reload(); }) }, 'Confirmer'));
  A.push(h('button', { class: 'btn sm ghost', onclick: () => reporterModal(r, reload) }, 'Reporter'));
  if (!r.rappelEnvoye) A.push(h('button', { class: 'btn sm ghost', onclick: guard(async () => { await post(`/api/rdv/${r.idRdv}/rappel`); toast('Rappel envoyé au patient'); reload(); }) }, 'Rappel'));
  A.push(h('button', { class: 'btn sm danger', onclick: guard(async () => { if (confirm('Annuler ce rendez-vous ?')) { await post(`/api/rdv/${r.idRdv}/annuler`); toast('Rendez-vous annulé'); reload(); } }) }, 'Annuler'));
  return A;
}
function pageMesRdv() {
  const root = h('div');
  const reload = () => { stopTimers(); renderPage(); };
  root.append(pageHead('Mes rendez-vous', 'Confirmez, reportez ou annulez vos rendez-vous et démarrez vos téléconsultations.', h('button', { class: 'btn', onclick: () => bookModal(reload) }, '+ Nouveau rendez-vous')));
  mount(root, async () => {
    const rows = await get('/api/rdv');
    const sod = new Date(); sod.setHours(0, 0, 0, 0); const eod = new Date(sod); eod.setDate(eod.getDate() + 1);
    const when = (r) => new Date(r.dateHeure);
    const CAT = {
      today: (r) => r.statut !== 'annule' && when(r) >= sod && when(r) < eod,
      upcoming: (r) => actifRdv(r) && when(r) >= eod,
      past: (r) => r.statut === 'termine' || (r.statut !== 'annule' && when(r) < sod),
      cancelled: (r) => r.statut === 'annule',
      all: () => true,
    };
    const LABEL = { today: "Aujourd'hui", upcoming: 'À venir', past: 'Passés', cancelled: 'Annulés', all: 'Tous' };
    const count = (k) => rows.filter(CAT[k]).length;
    if (!mesRdvFiltre) mesRdvFiltre = count('today') ? 'today' : 'upcoming';
    const list = h('div', { class: 'card' });
    const tabs = h('div', { class: 'tabs', role: 'tablist' });
    const typeSel = h('select', { 'aria-label': 'Filtrer par type', style: 'width:auto;margin:0 0 16px', onchange: () => { mesRdvType = typeSel.value; draw(); } },
      [['all', 'Tous les types'], ['consultation', 'Consultations'], ['teleconsultation', 'Téléconsultations']].map(([v, l]) => h('option', { value: v, selected: v === mesRdvType }, l)));
    const draw = () => {
      tabs.replaceChildren(...Object.keys(LABEL).map((k) => h('button', { type: 'button', role: 'tab', 'aria-selected': k === mesRdvFiltre ? 'true' : 'false', onclick: () => { mesRdvFiltre = k; draw(); } }, `${LABEL[k]}${k === 'all' ? '' : ' (' + count(k) + ')'}`)));
      const asc = ['today', 'upcoming'].includes(mesRdvFiltre);
      const shown = rows.filter((r) => CAT[mesRdvFiltre](r) && (mesRdvType === 'all' || r.typeRdv === mesRdvType)).sort((a, b) => (asc ? 1 : -1) * (when(a) - when(b)));
      if (!shown.length) { list.replaceChildren(emptyMsg(mesRdvFiltre === 'today' ? "Aucun rendez-vous aujourd'hui." : 'Aucun rendez-vous dans cette catégorie.')); return; }
      const out = []; let day = '';
      for (const r of shown) {
        const k = fDay(r.dateHeure);
        if (k !== day) { day = k; out.push(h('div', { class: 'section-title day-h' }, new Date(r.dateHeure).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }))); }
        out.push(h('div', { class: 'rdv-row' },
          h('div', { class: 'time' }, fTime(r.dateHeure)),
          h('div', { class: 'main' }, h('button', { class: 'link t', onclick: () => { location.hash = '#/dossier/' + r.idPatient; }, title: 'Ouvrir le dossier' }, r.patient), h('div', { class: 's' }, r.motif || 'Sans motif')),
          h('div', { class: 'row', style: 'gap:6px' }, typeBadge(r), badge(r.statut), r.rappelEnvoye && actifRdv(r) ? h('span', { class: 'badge grey' }, 'Rappel envoyé') : null),
          h('div', { class: 'acts' }, rdvActions(r, reload))));
      }
      list.replaceChildren(...out);
    };
    draw();
    const aConfirmer = rows.filter((r) => r.statut === 'planifie' && CAT.today(r) || r.statut === 'planifie' && CAT.upcoming(r)).length;
    return h('div', null,
      h('div', { class: 'bento', style: 'margin-bottom:18px' },
        statCard(count('today'), "Aujourd'hui", 'cal', 'tint'), statCard(aConfirmer, 'À confirmer', 'pulse', 'amber'),
        statCard(count('upcoming'), 'À venir', 'users', 'dark'), statCard(rows.filter((r) => actifRdv(r) && isTele(r)).length, 'Téléconsultations prévues', 'video', 'green')),
      h('div', { class: 'row between' }, tabs, typeSel), list);
  });
  return root;
}

function bookModal(done) {
  const isPatient = ME.type === 'Patient';
  const med = h('select', null, h('option', { value: '' }, 'Chargement…'));
  const pat = h('select', null, h('option', { value: '' }, 'Chargement…'));
  const date = h('input', { type: 'datetime-local', min: toLocalInput(new Date()), step: 900 });
  const motif = h('input', { type: 'text', maxlength: 120, placeholder: 'Ex. : douleurs, contrôle, renouvellement…' });
  const info = h('p', { class: 'small', style: 'margin-top:8px;min-height:20px' });
  let typeVal = 'consultation';
  const typeHint = h('p', { class: 'small muted', style: 'margin-top:8px;min-height:20px' });
  const syncType = () => {
    seg.querySelectorAll('.seg-opt').forEach((l) => l.classList.toggle('on', l.dataset.v === typeVal));
    typeHint.textContent = typeVal === 'teleconsultation' ? (isPatient ? 'Le jour J, vous rejoindrez l\'appel vidéo depuis la page « Téléconsultations ».' : 'Le médecin démarrera l\'appel vidéo à l\'heure prévue.') : '';
  };
  const seg = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Type de rendez-vous' }, [['consultation', 'Consultation', 'En cabinet, sur place', 'cal'], ['teleconsultation', 'Téléconsultation', 'Par vidéo, à distance', 'video']].map(([v, t, sub, ic]) =>
    h('label', { class: 'seg-opt', 'data-v': v }, h('input', { type: 'radio', name: 'typerdv', value: v, checked: v === typeVal, onchange: () => { typeVal = v; syncType(); } }), icon(ic), h('span', null, h('b', null, t), h('small', null, sub)))));
  syncType();
  get('/api/medecins').then((m) => { med.replaceChildren(h('option', { value: '' }, 'Choisir un médecin'), ...m.map((x) => h('option', { value: x.idUtilisateur }, `Dr ${x.prenom} ${x.nom} — ${x.specialite || ''}`))); if (ME.type === 'Medecin') med.value = String(ME.idUtilisateur); }).catch(() => {});
  if (!isPatient) get('/api/patients').then((m) => pat.replaceChildren(h('option', { value: '' }, 'Choisir un patient'), ...m.map((x) => h('option', { value: x.idUtilisateur }, `${x.prenom} ${x.nom}`)))).catch(() => {});
  const check = guard(async () => {
    if (!med.value || !date.value) { info.textContent = ''; return; }
    const r = await get(`/api/rdv/disponibilite?medecin=${med.value}&dateHeure=${encodeURIComponent(new Date(date.value).toISOString())}`);
    info.textContent = r.disponible ? '✓ Créneau disponible' : '✗ Ce médecin est déjà pris à ce moment';
    info.style.color = r.disponible ? '#1F7A52' : 'var(--err)';
  });
  med.addEventListener('change', check); date.addEventListener('change', check);
  modal('Nouveau rendez-vous', 'Le système vérifie la disponibilité du médecin avant de planifier.',
    h('div', null, h('div', { class: 'f-label' }, 'Type de rendez-vous'), seg, typeHint, !isPatient && field('Patient', pat), field('Médecin', med), field('Date et heure', date), info, field('Motif', motif)),
    (close) => [h('button', { class: 'btn ghost', onclick: close }, 'Annuler'), h('button', { class: 'btn', onclick: guard(async () => {
      if (!isPatient && !pat.value) throw new Error('Choisissez un patient');
      if (!date.value) throw new Error('Choisissez une date et une heure');
      await post('/api/rdv', { idPatient: pat.value || undefined, idMedecin: Number(med.value), dateHeure: new Date(date.value).toISOString(), motif: motif.value.trim(), type: typeVal });
      close(); toast(typeVal === 'teleconsultation' ? 'Téléconsultation planifiée' : 'Rendez-vous planifié'); done ? done() : renderPage();
    }) }, 'Planifier')]);
}

// ---------- Patients & dossier médical ----------
function pagePatients() {
  const root = h('div', null, pageHead('Patients', 'Accédez aux dossiers médicaux.'));
  mount(root, async () => {
    const rows = await get('/api/patients');
    return h('div', { class: 'card' }, h('div', { class: 'list' }, rows.map(patientRow)));
  });
  return root;
}
function pageDossier(id, own) {
  const root = h('div');
  mount(root, async () => {
    const d = await get(`/api/patients/${id}/dossier`);
    const p = d.patient;
    const canEdit = ME.type === 'Medecin';
    return h('div', null,
      pageHead(`${p.prenom} ${p.nom}`, `Dossier créé le ${fDay(d.dateCreation)} · mis à jour le ${fDay(d.dateMiseAJour)}`,
        h('div', { class: 'row' }, canEdit && h('button', { class: 'btn soft', onclick: () => completerModal(id) }, 'Compléter le dossier'), canEdit && h('button', { class: 'btn', onclick: () => consultationModal(id) }, 'Nouvelle consultation'), canEdit && h('button', { class: 'btn ghost', onclick: () => startTele(id) }, 'Téléconsultation'), HAS('document.exporter') && h('button', { class: 'btn ghost', onclick: () => imprimerDossier(id) }, icon('printer'), 'Résumé'))),
      dossierTabs(d, p));
  });
  return root;
}
function dossierTabs(d, p) {
  const overview = h('div', { class: 'bento' },
    h('div', { class: 'card c-4' }, h('h2', { style: 'margin-bottom:8px' }, 'Informations personnelles'),
      [['Naissance', p.dateNaissance ? fDay(p.dateNaissance) : '—'], ['Sexe', p.sexe || '—'], ['Adresse', p.adresse || '—'], ['Téléphone', p.telephone || '—'], ['E-mail', p.email]]
        .map(([k, v]) => h('div', { class: 'kv' }, h('span', null, k), h('span', null, v)))),
    h('div', { class: 'card c-8' },
      h('div', { class: 'vital', style: 'margin-bottom:16px' }, h('div', { class: 'blood' }, d.groupeSanguin || '—'), h('div', null, h('h2', null, 'Groupe sanguin'), h('p', { class: 'small muted' }, d.groupeSanguin ? 'Renseigné au dossier' : 'Non renseigné'))),
      h('h2', null, 'Allergies'), h('div', { class: 'chips', style: 'margin-top:10px' }, d.allergies.length ? d.allergies.map((a) => h('span', { class: 'chip alert' }, `${a.substance}${a.gravite ? ' · ' + a.gravite : ''}${a.reaction ? ' (' + a.reaction + ')' : ''}`)) : h('span', { class: 'muted' }, 'Aucune allergie connue')),
      h('div', { class: 'section-title' }, 'Antécédents'), h('div', { class: 'chips' }, d.antecedents.length ? d.antecedents.map((a) => h('span', { class: 'chip' }, `${a.description}${a.date ? ' · ' + a.date.slice(0, 4) : ''}`)) : h('span', { class: 'muted' }, 'Aucun antécédent'))));
  const history = h('div', { class: 'card' }, d.historique.length
    ? h('ol', { class: 'tl' }, d.historique.map((c) => h('li', { class: c.teleconsultation ? 'tele' : '' },
      h('div', { class: 'when' }, fDT(c.dateHeure)),
      h('div', { class: 'row between' }, h('div', { class: 'what' }, c.motif || 'Consultation'), c.teleconsultation ? h('span', { class: 'badge' }, 'Téléconsultation') : null),
      h('p', { class: 'small muted' }, `Dr ${c.medecin}${c.diagnostic ? ' · Diagnostic : ' + c.diagnostic : ''}`),
      c.compteRendu && h('p', { class: 'small', style: 'margin-top:6px' }, c.compteRendu),
      HAS('document.exporter') && h('button', { class: 'btn sm ghost', style: 'margin-top:8px', onclick: () => printCompteRendu(c, d) }, icon('printer'), 'Imprimer le compte rendu'))))
    : emptyMsg('Aucune consultation enregistrée.'));
  if (d.historique.length && HAS('document.exporter')) history.prepend(h('div', { class: 'row', style: 'justify-content:flex-end;margin-bottom:10px' }, h('button', { class: 'btn sm ghost', onclick: () => printHistorique(d) }, icon('printer'), "Imprimer l'historique")));
  history.hidden = true;
  const views = { apercu: overview, histo: history };
  const tabs = [['apercu', 'Aperçu'], ['histo', `Historique (${d.historique.length})`]];
  const lazy = {};
  // Onglets des fonctionnalités secondaires (hospitalisations, analyses), construits à la première ouverture
  for (const t of dossierExtraTabs(d, p)) { const el = h('div'); el.hidden = true; views[t.k] = el; lazy[t.k] = t.build; tabs.push([t.k, t.label]); }
  const btns = tabs.map(([k, l]) => h('button', { type: 'button', role: 'tab', 'aria-selected': k === 'apercu' ? 'true' : 'false', onclick: () => {
    btns.forEach((b) => b.setAttribute('aria-selected', b.dataset.k === k ? 'true' : 'false'));
    Object.entries(views).forEach(([vk, el]) => { el.hidden = vk !== k; });
    if (lazy[k]) { const build = lazy[k]; delete lazy[k]; mount(views[k], build); }
  }, 'data-k': k }, l));
  return h('div', null, h('div', { class: 'tabs', role: 'tablist' }, btns), ...Object.values(views));
}
function completerModal(id) {
  const gs = h('select', null, h('option', { value: '' }, 'Inchangé'), ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((g) => h('option', { value: g }, g)));
  const sub = h('input', { placeholder: 'Substance (ex. pénicilline)' }), rea = h('input', { placeholder: 'Réaction' }), gra = h('select', null, ['', 'Légère', 'Modérée', 'Sévère'].map((g) => h('option', { value: g }, g || 'Gravité')));
  const adesc = h('input', { placeholder: 'Description (ex. diabète de type 2)' }), atype = h('select', null, ['Médical', 'Chirurgical', 'Familial'].map((g) => h('option', null, g)));
  modal('Compléter le dossier', 'Renseignez uniquement ce que vous souhaitez ajouter.', h('div', null, field('Groupe sanguin', gs),
    h('div', { class: 'section-title' }, 'Nouvelle allergie'), sub, h('div', { class: 'two' }, rea, gra),
    h('div', { class: 'section-title' }, 'Nouvel antécédent'), h('div', { class: 'two' }, atype, adesc)),
    (close) => [h('button', { class: 'btn ghost', onclick: close }, 'Annuler'), h('button', { class: 'btn', onclick: guard(async () => {
      const body = {};
      if (gs.value) body.groupeSanguin = gs.value;
      if (sub.value.trim()) body.allergie = { substance: sub.value.trim(), reaction: rea.value.trim(), gravite: gra.value };
      if (adesc.value.trim()) body.antecedent = { type: atype.value, description: adesc.value.trim() };
      if (!Object.keys(body).length) throw new Error('Rien à enregistrer');
      await post(`/api/patients/${id}/dossier/completer`, body); close(); toast('Dossier mis à jour'); renderPage();
    }) }, 'Enregistrer')]);
}

// ---------- Consultation & prescription (séquence 2) ----------
function consultationModal(idPatient, rdv, done) {
  const motif = h('input', { value: rdv?.motif || '', placeholder: 'Motif de consultation' });
  const diag = h('input', { placeholder: 'Diagnostic' });
  const notes = h('textarea', { placeholder: 'Notes cliniques' });
  const body = h('div', null, rdv && h('p', { class: 'small muted', style: 'margin-top:6px' }, `Rendez-vous du ${fDT(rdv.dateHeure)} — ${rdv.patient}`), field('Motif', motif), field('Diagnostic', diag), field('Notes', notes));
  const close = modal('Réaliser une consultation', 'Étape 1 : enregistrer la consultation.', body, (c) => [h('button', { class: 'btn ghost', onclick: c }, 'Annuler'), h('button', { class: 'btn', onclick: guard(async () => {
    const c1 = await post('/api/consultations', { idPatient, idRdv: rdv?.idRdv, motif: motif.value.trim(), diagnostic: diag.value.trim(), notes: notes.value.trim() });
    c(); toast('Consultation enregistrée'); suiteConsultation(c1, done);
  }) }, 'Enregistrer')]);
  return close;
}
function suiteConsultation(c, done) {
  let cr = null;
  const out = h('div', { class: 'rx', style: 'margin-top:14px' }, h('strong', null, c.motif), h('p', { class: 'small muted' }, c.diagnostic || 'Sans diagnostic'));
  modal('Consultation enregistrée', 'Étape 2 : compte rendu et prescription.', h('div', null, out), (close) => [
    h('button', { class: 'btn soft', onclick: guard(async () => { cr = await post(`/api/consultations/${c.idConsultation}/compte-rendu`); out.append(h('p', { class: 'small', style: 'margin-top:8px' }, cr.compteRendu)); toast('Compte rendu produit'); }) }, 'Produire le compte rendu'),
    h('button', { class: 'btn soft', onclick: () => { close(); prescriptionModal(c.idConsultation, done); } }, 'Créer une prescription'),
    h('button', { class: 'btn', onclick: () => { close(); done ? done() : renderPage(); } }, 'Terminer')]);
}
async function prescriptionModal(idConsultation, done) {
  let meds = [];
  try { meds = await get('/api/medicaments'); } catch (e) { return toast(e.message, true); }
  const lines = h('div');
  const instr = h('textarea', { placeholder: 'Instructions générales (facultatif)' });
  const addLine = () => {
    const m = h('select', { 'data-k': 'm' }, meds.map((x) => h('option', { value: x.idMedicament }, `${x.nom} — ${x.dosage || ''}`)));
    lines.append(h('div', { class: 'line-builder' }, m, h('div', { class: 'two' }, h('input', { 'data-k': 'p', placeholder: 'Posologie (1 cp x3/j)' }), h('input', { 'data-k': 'd', type: 'number', min: 1, placeholder: 'Durée (jours)' })), h('input', { 'data-k': 'q', type: 'number', min: 1, placeholder: 'Quantité', value: 1 })));
  };
  addLine();
  modal('Nouvelle prescription', 'Une prescription contient au moins une ligne.', h('div', null, lines, h('button', { class: 'btn sm ghost', style: 'margin-top:10px', onclick: addLine }, '+ Ajouter un médicament'), field('Instructions', instr)), (close) => [
    h('button', { class: 'btn ghost', onclick: close }, 'Annuler'),
    h('button', { class: 'btn', onclick: guard(async () => {
      const ls = [...lines.children].map((b) => ({ idMedicament: Number(b.querySelector('[data-k=m]').value), posologie: b.querySelector('[data-k=p]').value.trim(), duree: b.querySelector('[data-k=d]').value, quantite: b.querySelector('[data-k=q]').value }));
      const p = await post('/api/prescriptions', { idConsultation, instructions: instr.value.trim(), lignes: ls });
      await post(`/api/prescriptions/${p.idPrescription}/ordonnance`);
      close(); toast('Prescription créée et ordonnance générée'); done ? done() : renderPage();
    }) }, 'Créer et générer l\'ordonnance')]);
}
function rxCard(p, short) {
  return h('div', { class: 'rx' }, h('div', { class: 'h' }, h('strong', null, short || ME.type !== 'Patient' ? p.patient : (p.numeroOrdonnance || 'Prescription')), badge(p.statut)),
    h('p', { class: 'small muted', style: 'margin:4px 0' }, `${p.numeroOrdonnance ? p.numeroOrdonnance + ' · ' : ''}${fDay(p.dateCreation)}${ME.type === 'Patient' ? ' · Dr ' + p.medecin : ''}`),
    p.lignes.map((l) => h('div', { class: 'med small' }, h('b', null, `${l.medicament} ${l.dosage || ''}`), h('span', { class: 'muted' }, `${l.posologie || ''}${l.duree ? ' · ' + l.duree + ' j' : ''} · qté ${l.quantite}`))),
    p.instructions && h('p', { class: 'small muted', style: 'margin-top:4px' }, p.instructions));
}
function pagePrescriptions() {
  const root = h('div', null, pageHead(ME.type === 'Patient' ? 'Mes ordonnances' : 'Prescriptions', ME.type === 'Pharmacien' ? 'Consultez et traitez les prescriptions.' : null));
  mount(root, async () => {
    const rows = await get('/api/prescriptions');
    if (!rows.length) return h('div', { class: 'card' }, emptyMsg('Aucune prescription.'));
    return h('div', { class: 'bento' }, rows.map((p) => h('div', { class: 'card c-6' }, rxCard(p),
      p.numeroOrdonnance && h('button', { class: 'btn sm ghost', style: 'margin-right:8px', onclick: () => printOrdonnance(p) }, icon('printer'), 'Imprimer'),
      ME.type === 'Pharmacien' && p.statut === 'ordonnance_generee' && h('button', { class: 'btn sm', onclick: guard(async () => { await post(`/api/prescriptions/${p.idPrescription}/traiter`); toast('Prescription traitée'); renderPage(); }) }, 'Traiter la prescription'),
      ME.type === 'Medecin' && p.statut === 'creee' && h('button', { class: 'btn sm soft', onclick: guard(async () => { await post(`/api/prescriptions/${p.idPrescription}/ordonnance`); toast('Ordonnance générée'); renderPage(); }) }, 'Générer l\'ordonnance'))));
  });
  return root;
}

// ---------- Téléconsultation ----------
async function startTele(idPatient) {
  try {
    let pid = idPatient;
    if (!pid) {
      const pats = await get('/api/patients');
      const sel = h('select', null, pats.map((p) => h('option', { value: p.idUtilisateur }, `${p.prenom} ${p.nom}`)));
      const motif = h('input', { placeholder: 'Motif (facultatif)' });
      return modal('Démarrer une téléconsultation', 'Le patient pourra rejoindre la salle depuis son espace.', h('div', null, field('Patient', sel), field('Motif', motif)), (close) => [h('button', { class: 'btn ghost', onclick: close }, 'Annuler'), h('button', { class: 'btn', onclick: guard(async () => {
        const t = await post('/api/tele/demarrer', { idPatient: Number(sel.value), motif: motif.value.trim() || undefined }); close(); location.hash = '#/salle/' + t.idConsultation;
      }) }, 'Ouvrir la salle')]);
    }
    const t = await post('/api/tele/demarrer', { idPatient: pid }); location.hash = '#/salle/' + t.idConsultation;
  } catch (e) { toast(e.message, true); }
}
function pageTeleList() {
  const isDoc = ME.type === 'Medecin';
  const list = h('div');
  const root = h('div', null,
    pageHead('Téléconsultations', isDoc ? 'Démarrez une consultation vidéo avec un patient.' : 'Rejoignez vos consultations à distance.',
      isDoc && h('button', { class: 'btn', onclick: () => startTele() }, icon('video'), 'Démarrer une téléconsultation')), list);
  const empty = () => h('div', { class: 'card' }, h('div', { class: 'empty' }, isDoc
    ? 'Aucune téléconsultation pour le moment. Utilisez le bouton ci-dessus pour ouvrir une salle avec un patient.'
    : 'Aucune téléconsultation pour le moment. Dès que votre médecin ouvrira une salle, elle apparaîtra ici automatiquement.'));
  let last = null;
  const load = async () => {
    const rows = await get('/api/tele');
    const sig = JSON.stringify(rows.map((t) => [t.idConsultation, t.statut]));
    if (sig === last) return; last = sig;
    list.replaceChildren(!rows.length ? empty() : h('div', { class: 'card' }, h('div', { class: 'list' }, rows.map((t) => h('button', { class: 'item click', onclick: () => { location.hash = '#/salle/' + t.idConsultation; } },
      h('div', { class: 'dot' }, icon('video')), h('div', { class: 'grow' }, h('div', { class: 't' }, isDoc ? t.patient : 'Dr ' + t.medecin), h('div', { class: 's' }, `${fDT(t.dateDebut)} · ${t.motif || ''}`)),
      t.statut === 'en_cours' && !isDoc ? h('span', { class: 'btn sm' }, 'Rejoindre') : null, badge(t.statut))))));
  };
  list.append(loading());
  load().catch((e) => list.replaceChildren(h('div', { class: 'err' }, e.message)));
  timers.push(setInterval(() => load().catch(() => {}), 4000)); // le patient voit la salle apparaître sans recharger
  return root;
}
function pageSalle(id) {
  const root = h('div');
  const chat = h('div', { class: 'chat', 'aria-live': 'polite' });
  const docs = h('div', { class: 'list' });
  const head = h('div');
  const input = h('input', { placeholder: 'Écrire un message…', 'aria-label': 'Message' });
  const file = h('input', { type: 'file', class: 'sr', id: 'file-up' });
  let lastCount = -1, ended = false;
  const refresh = async () => {
    const t = await get('/api/tele/' + id);
    ended = t.statut !== 'en_cours';
    other = ME.type === 'Medecin' ? `${t.patient.prenom} ${t.patient.nom}` : `Dr ${t.medecin.prenom} ${t.medecin.nom}`;
    visio = t.visio; renderStage();
    head.replaceChildren(pageHead(other, (t.motif || 'Téléconsultation'), h('div', { class: 'row' }, ended ? badge('terminee') : h('span', { class: 'live' }, 'En cours'),
      ME.type === 'Medecin' && !ended && h('button', { class: 'btn danger', onclick: guard(async () => { if (confirm('Terminer la téléconsultation ?')) { await post(`/api/tele/${id}/terminer`); toast('Téléconsultation terminée'); refresh(); } }) }, 'Terminer'),
      ME.type === 'Medecin' && h('button', { class: 'btn soft', onclick: () => prescriptionModal(id) }, icon('pill'), 'Prescription'),
      h('button', { class: 'btn ghost', onclick: () => { location.hash = '#/tele'; } }, 'Retour'))));
    if (t.messages.length !== lastCount) {
      lastCount = t.messages.length;
      chat.replaceChildren(...(t.messages.length ? t.messages.map((m) => h('div', { class: 'msg' + (m.idAuteur === ME.idUtilisateur ? ' me' : '') }, h('div', { class: 'who' }, `${m.auteur} · ${fTime(m.dateEnvoi)}`), m.contenu)) : [emptyMsg('Aucun message pour le moment.')]));
      chat.scrollTop = chat.scrollHeight;
    }
    docs.replaceChildren(...(t.documents.length ? t.documents.map((d) => h('div', { class: 'item' }, h('div', { class: 'dot' }, icon('file')), h('div', { class: 'grow' }, h('div', { class: 't' }, d.nom), h('div', { class: 's' }, fDT(d.dateAjout))),
      h('button', { class: 'btn sm ghost', onclick: guard(async () => { const blob = await get('/api/documents/' + d.idDocument); const a = h('a', { href: URL.createObjectURL(blob), download: d.nom }); document.body.append(a); a.click(); a.remove(); }) }, 'Télécharger'))) : [emptyMsg('Aucun document échangé.')]));
    input.disabled = ended; file.disabled = ended;
  };
  const send = guard(async () => { const v = input.value.trim(); if (!v || ended) return; input.value = ''; await post(`/api/tele/${id}/messages`, { contenu: v }); await refresh(); });
  file.addEventListener('change', guard(async () => {
    const f = file.files[0]; if (!f) return;
    if (f.size > 5 * 1024 * 1024) { file.value = ''; throw new Error('Fichier trop volumineux (5 Mo max)'); }
    const b64 = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(f); });
    await post(`/api/tele/${id}/documents`, { nom: f.name, type: f.type, contenuBase64: b64 }); file.value = ''; toast('Document envoyé'); refresh();
  }));
  // ---- Visioconférence Jitsi Meet (iframe) ----
  // La scène n'est reconstruite que lorsque son état change (avant l'appel / en appel / terminé) :
  // le polling de 3 s ne doit jamais détruire l'iframe en cours d'appel.
  let joined = false, lastStage = '', visio = null, other = '';
  const stage = h('div', { class: 'stage' });
  const ctlBar = h('div', { class: 'controls' });
  const note = h('p', { class: 'small muted visio-note', hidden: true });
  const visioUrl = () => `https://${visio.domain}/${visio.room}#` + [
    'userInfo.displayName=' + encodeURIComponent(JSON.stringify(ME.type === 'Medecin' ? 'Dr ' + ME.nom : `${ME.prenom} ${ME.nom}`)),
    'config.subject=' + encodeURIComponent(JSON.stringify('Téléconsultation MediCare Pro')),
    'config.disableDeepLinking=true',
  ].join('&');
  const avatarOf = (name) => name.replace(/^Dr /, '').split(' ').map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  const tabLink = (cls) => h('a', { class: cls, href: visioUrl(), target: '_blank', rel: 'noopener noreferrer' }, icon('video'), 'Ouvrir dans un onglet');
  const leave = () => { joined = false; renderStage(); };
  const renderStage = () => {
    const key = ended ? 'ended' : joined ? 'live' : 'pre';
    if (key === lastStage || !visio) return;
    lastStage = key;
    stage.classList.toggle('on-call', key === 'live');
    note.hidden = !(visio.limite5min && key !== 'ended');
    note.textContent = 'Version de démonstration : un appel intégré sur meet.jit.si est coupé au bout de 5 minutes. « Ouvrir dans un onglet » permet un appel sans limite.';
    if (key === 'live') {
      stage.replaceChildren(h('iframe', { class: 'visio-frame', src: visioUrl(), title: 'Visioconférence de la téléconsultation', allow: 'camera; microphone; display-capture; fullscreen; autoplay; clipboard-write', referrerpolicy: 'no-referrer' }));
      ctlBar.replaceChildren(
        h('button', { class: 'btn danger', onclick: leave }, 'Quitter l\'appel'),
        h('button', { class: 'btn ghost', onclick: () => { if (stage.requestFullscreen) stage.requestFullscreen().catch(() => {}); } }, 'Plein écran'),
        tabLink('btn ghost'));
    } else if (key === 'pre') {
      stage.replaceChildren(h('div', { class: 'face' }, h('div', { class: 'big-av' }, avatarOf(other)), h('div', { class: 'name' }, other),
        h('div', { class: 'small muted' }, ME.type === 'Medecin' ? 'Patient' : 'Médecin'),
        h('p', { class: 'small muted', style: 'margin:14px auto 0;max-width:44ch' }, 'Votre navigateur demandera l\'accès à la caméra et au micro. L\'appel est hébergé par ' + visio.domain + '.')));
      ctlBar.replaceChildren(h('button', { class: 'btn', onclick: () => { joined = true; renderStage(); } }, icon('video'), 'Rejoindre la visioconférence'), tabLink('btn ghost'));
    } else {
      stage.replaceChildren(h('div', { class: 'face' }, h('div', { class: 'big-av' }, avatarOf(other)), h('div', { class: 'name' }, 'Téléconsultation terminée'),
        h('div', { class: 'small muted' }, 'Les messages et documents restent consultables ci-dessous.')));
      ctlBar.replaceChildren();
    }
  };
  root.append(head, h('div', { class: 'bento' },
    h('div', { class: 'card c-12' }, stage, ctlBar, note),
    h('div', { class: 'card c-7' }, h('h2', { style: 'margin-bottom:12px' }, 'Communiquer à distance'), chat,
      h('form', { class: 'row', style: 'margin-top:12px;flex-wrap:nowrap', onsubmit: (e) => { e.preventDefault(); send(); } }, input, h('button', { class: 'btn', type: 'submit' }, 'Envoyer'))),
    h('div', { class: 'card c-5' }, h('div', { class: 'card-head' }, h('h2', null, 'Échanger des documents'), h('label', { class: 'btn sm soft', for: 'file-up', style: 'cursor:pointer' }, '+ Ajouter')), file, docs)));
  refresh().catch((e) => { head.replaceChildren(h('div', { class: 'err' }, e.message)); });
  timers.push(setInterval(() => refresh().catch(() => {}), 3000));
  return root;
}

// ---------- Facturation ----------
const factureTable = (rows, manage) => h('div', { class: 'table-wrap' }, h('table', null,
  h('thead', null, h('tr', null, ['N°', ME.type === 'Patient' ? null : 'Patient', 'Émission', 'Prestations', 'Total', 'Statut', ''].filter((x) => x !== null).map((t) => h('th', null, t)))),
  h('tbody', null, rows.map((f) => h('tr', null, h('td', null, f.numero), ME.type !== 'Patient' && h('td', null, f.patient), h('td', null, fDay(f.dateEmission)),
    h('td', null, f.prestations.map((p) => h('div', { class: 'small' }, `${p.libelle} — ${money(p.tarif)}`))), h('td', null, h('strong', null, money(f.montantTotal))), h('td', null, badge(f.statut)),
    h('td', null, h('div', { class: 'row', style: 'justify-content:flex-end' },
      h('button', { class: 'btn sm ghost', onclick: () => printFacture(f), 'aria-label': 'Imprimer la facture ' + f.numero }, icon('printer'), 'Imprimer'),
      manage && f.statut === 'emise' && h('button', { class: 'btn sm soft', onclick: () => prestationModal(f) }, '+ Prestation'),
      manage && f.statut === 'emise' && h('button', { class: 'btn sm', onclick: guard(async () => { await post(`/api/factures/${f.idFacture}/statut`, { statut: 'payee' }); toast('Facture marquée payée'); renderPage(); }) }, 'Payée'),
      manage && f.statut === 'emise' && h('button', { class: 'btn sm danger', onclick: guard(async () => { if (confirm('Annuler cette facture ?')) { await post(`/api/factures/${f.idFacture}/statut`, { statut: 'annulee' }); renderPage(); } }) }, 'Annuler'))))))));
function pageFactures() {
  const manage = ME.type === 'Comptable';
  const root = h('div', null, pageHead(manage ? 'Facturation' : 'Mes factures', manage ? 'Créez et suivez le statut des factures.' : 'Suivez le statut de vos factures.', manage && h('button', { class: 'btn', onclick: factureModal }, '+ Nouvelle facture')));
  mount(root, async () => { const rows = await get('/api/factures'); return h('div', { class: 'card' }, rows.length ? factureTable(rows, manage) : emptyMsg('Aucune facture.')); });
  return root;
}
async function factureModal() {
  let pats; try { pats = await get('/api/patients'); } catch (e) { pats = null; }
  const sel = h('select', null, (pats || []).map((p) => h('option', { value: p.idUtilisateur }, `${p.prenom} ${p.nom}`)));
  const ech = h('input', { type: 'date' });
  const lines = h('div');
  const add = () => lines.append(h('div', { class: 'line-builder' }, h('input', { 'data-k': 'l', placeholder: 'Libellé de la prestation' }), h('div', { class: 'two' }, h('input', { 'data-k': 't', placeholder: 'Type (Consultation, Examen…)' }), h('input', { 'data-k': 'p', type: 'number', min: 0, placeholder: 'Tarif (FCFA)' }))));
  add();
  modal('Nouvelle facture', 'Une facture regroupe au moins une prestation.', h('div', null, field('Patient', sel), field('Échéance', ech), lines, h('button', { class: 'btn sm ghost', style: 'margin-top:10px', onclick: add }, '+ Ajouter une prestation')), (close) => [h('button', { class: 'btn ghost', onclick: close }, 'Annuler'), h('button', { class: 'btn', onclick: guard(async () => {
    const prestations = [...lines.children].map((b) => ({ libelle: b.querySelector('[data-k=l]').value.trim(), type: b.querySelector('[data-k=t]').value.trim(), tarif: b.querySelector('[data-k=p]').value })).filter((p) => p.libelle);
    await post('/api/factures', { idPatient: Number(sel.value), dateEcheance: ech.value || undefined, prestations }); close(); toast('Facture créée'); renderPage();
  }) }, 'Créer la facture')]);
}
function prestationModal(f) {
  const l = h('input', { placeholder: 'Libellé' }), t = h('input', { placeholder: 'Type' }), p = h('input', { type: 'number', min: 0, placeholder: 'Tarif (FCFA)' });
  modal(`Associer une prestation — ${f.numero}`, null, h('div', null, field('Libellé', l), field('Type', t), field('Tarif', p)), (close) => [h('button', { class: 'btn ghost', onclick: close }, 'Annuler'), h('button', { class: 'btn', onclick: guard(async () => { await post(`/api/factures/${f.idFacture}/prestations`, { libelle: l.value.trim(), type: t.value.trim(), tarif: p.value }); close(); toast('Prestation associée'); renderPage(); }) }, 'Associer')]);
}

// ---------- Administration ----------
function pageUsers() {
  const root = h('div', null, pageHead('Comptes utilisateurs', 'Créer, modifier, désactiver.', h('button', { class: 'btn', onclick: userModal }, '+ Nouveau compte')));
  mount(root, async () => {
    const rows = await get('/api/utilisateurs');
    return h('div', { class: 'card table-wrap' }, h('table', null, h('thead', null, h('tr', null, ['Nom', 'E-mail', 'Rôle', 'Statut', ''].map((x) => h('th', null, x)))),
      h('tbody', null, rows.map((u) => h('tr', null, h('td', null, `${u.prenom} ${u.nom}`), h('td', null, u.email), h('td', null, u.role), h('td', null, h('span', { class: 'badge ' + (u.actif ? 'ok' : 'grey') }, u.actif ? 'Actif' : 'Désactivé')),
        h('td', null, h('div', { class: 'row', style: 'justify-content:flex-end' }, h('button', { class: 'btn sm ghost', onclick: () => userModal(u) }, 'Modifier'),
          u.idUtilisateur !== ME.idUtilisateur && h('button', { class: 'btn sm ' + (u.actif ? 'danger' : 'soft'), onclick: guard(async () => { await post(`/api/utilisateurs/${u.idUtilisateur}/actif`, { actif: !u.actif }); toast(u.actif ? 'Compte désactivé' : 'Compte réactivé'); renderPage(); }) }, u.actif ? 'Désactiver' : 'Réactiver'))))))));
  });
  return root;
}
function userModal(u) {
  const edit = u && u.idUtilisateur;
  const type = h('select', { disabled: edit }, ['Patient', 'Medecin', 'Infirmier', 'Pharmacien', 'Comptable', 'Administrateur'].map((t) => h('option', { value: t, selected: edit && u.type === t }, t)));
  const nom = h('input', { value: edit ? u.nom : '' }), prenom = h('input', { value: edit ? u.prenom : '' }), email = h('input', { type: 'email', value: edit ? u.email : '' }), tel = h('input', { value: edit ? u.telephone || '' : '' });
  const pw = h('input', { type: 'password', autocomplete: 'new-password', placeholder: edit ? 'Laisser vide pour ne pas changer' : '8 caractères minimum' });
  const extra = h('input', { placeholder: 'Spécialité (médecin) / service (infirmier)…' });
  modal(edit ? 'Modifier le compte' : 'Nouveau compte', null, h('div', null, field('Type de compte', type), h('div', { class: 'two' }, field('Prénom', prenom), field('Nom', nom)), field('E-mail', email), field('Téléphone', tel), field('Mot de passe', pw), !edit && field('Complément', extra)), (close) => [h('button', { class: 'btn ghost', onclick: close }, 'Annuler'), h('button', { class: 'btn', onclick: guard(async () => {
    if (edit) await api('PUT', '/api/utilisateurs/' + u.idUtilisateur, { nom: nom.value.trim(), prenom: prenom.value.trim(), email: email.value.trim(), telephone: tel.value.trim(), motDePasse: pw.value || undefined });
    else await post('/api/utilisateurs', { type: type.value, nom: nom.value.trim(), prenom: prenom.value.trim(), email: email.value.trim(), telephone: tel.value.trim(), motDePasse: pw.value, specialite: extra.value, service: extra.value });
    close(); toast(edit ? 'Compte modifié' : 'Compte créé'); renderPage();
  }) }, 'Enregistrer')]);
}
function pageRoles() {
  const root = h('div', null, pageHead('Rôles et permissions', 'Chaque utilisateur a un rôle ; un rôle accorde des permissions.'));
  mount(root, async () => {
    const [roles, perms] = await Promise.all([get('/api/roles'), get('/api/permissions')]);
    return h('div', { class: 'bento' }, roles.map((r) => {
      const boxes = perms.map((p) => h('input', { type: 'checkbox', value: p.code, checked: r.permissions.includes(p.code) }));
      return h('div', { class: 'card c-6' }, h('div', { class: 'card-head' }, h('h2', null, r.nom), h('button', { class: 'btn sm', onclick: guard(async () => { await api('PUT', `/api/roles/${r.idRole}/permissions`, { permissions: boxes.filter((b) => b.checked).map((b) => b.value) }); toast('Permissions du rôle ' + r.nom + ' enregistrées'); }) }, 'Enregistrer')),
        h('div', { class: 'perm-grid' }, perms.map((p, i) => h('label', { class: 'perm' }, boxes[i], h('span', null, h('span', { class: 'small', style: 'font-weight:600' }, p.code), h('br'), h('span', { class: 'small muted' }, p.description))))));
    }));
  });
  return root;
}

// ---------- Démarrage ----------
(async function init() {
  if (session.token) {
    try { ME = await get('/api/me'); renderShell(); return; } catch { session.token = null; }
  }
  if (location.hash === '#/inscription') renderRegister(); else renderLogin();
})();
