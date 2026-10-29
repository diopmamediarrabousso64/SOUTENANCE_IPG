'use strict';
/* Bascule clair / sombre. Chargé dans <head> (avant le rendu) pour éviter tout flash.
   Le choix est mémorisé dans localStorage (facultatif : sans stockage, le thème sombre par défaut s'applique). */
(function () {
  const KEY = 'medicare-theme';
  const read = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
  const write = (v) => { try { localStorage.setItem(KEY, v); } catch { /* stockage indisponible */ } };
  const apply = (t) => {
    document.documentElement.setAttribute('data-theme', t);
    const m = document.querySelector('meta[name=theme-color]'); if (m) m.setAttribute('content', t === 'light' ? '#EEF3F9' : '#0B0E14');
    document.querySelectorAll('.theme-btn').forEach((b) => { const l = t === 'light' ? 'Passer en mode sombre' : 'Passer en mode clair'; b.title = l; b.setAttribute('aria-label', l); b.setAttribute('aria-pressed', String(t === 'light')); });
  };
  const current = () => (document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark');
  apply(read() === 'light' ? 'light' : 'dark');

  const NS = 'http://www.w3.org/2000/svg';
  const svg = (cls, d, extra) => { const s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '1.8'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round'); s.setAttribute('class', cls); s.setAttribute('aria-hidden', 'true'); s.innerHTML = d; return s; };
  window.themeToggle = function () {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'theme-btn';
    b.append(svg('i-moon', '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>'), svg('i-sun', '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>'));
    b.addEventListener('click', () => { const n = current() === 'light' ? 'dark' : 'light'; write(n); apply(n); });
    b.title = current() === 'light' ? 'Passer en mode sombre' : 'Passer en mode clair'; b.setAttribute('aria-label', b.title); b.setAttribute('aria-pressed', String(current() === 'light'));
    return b;
  };
  document.addEventListener('DOMContentLoaded', () => { const f = document.getElementById('theme-float'); if (f) f.append(window.themeToggle()); });
})();
