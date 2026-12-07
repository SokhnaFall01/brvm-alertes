'use strict';

// Les données sont mises à jour par le robot GitHub Actions.
// Sur GitHub Pages, on les lit directement dans le dépôt (plus frais), sinon dans ./data/.
const SOURCES = (() => {
  const l = [];
  const m = location.hostname.match(/^([^.]+)\.github\.io$/);
  const depot = location.pathname.split('/').filter(Boolean)[0];
  if (m && depot) l.push(`https://raw.githubusercontent.com/${m[1]}/${depot}/main/data/`);
  l.push('./data/');
  return l;
})();

async function donnees(fichier) {
  for (const s of SOURCES) {
    try {
      const r = await fetch(s + fichier + '?t=' + Date.now(), { cache: 'no-store' });
      if (r.ok) return await r.json();
    } catch {}
  }
  return null;
}

const $ = (id) => document.getElementById(id);
const fcfa = (n) => (n == null ? '?' : Math.round(n).toLocaleString('fr-FR')) + ' F';
const pct = (n) => (n == null ? '' : (n > 0 ? '+' : '') + n.toFixed(2).replace('.', ',') + ' %');
const sens = (n) => (n > 0 ? 'hausse' : n < 0 ? 'baisse' : '');
const quand = (d) => new Date(d).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const echap = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- onglets ----------
document.querySelectorAll('nav button').forEach((b) =>
  b.addEventListener('click', () => {
    document.querySelectorAll('nav button, .onglet').forEach((x) => x.classList.remove('actif'));
    b.classList.add('actif');
    $(b.dataset.onglet).classList.add('actif');
  })
);

// ---------- affichage ----------
async function charger() {
  const [alertes, cotes] = await Promise.all([donnees('alerts.json'), donnees('quotes.json')]);

  $('alertes').innerHTML = alertes && alertes.length
    ? alertes.slice(0, 80).map((a) => `<div class="carte"><div class="quand">${quand(a.date)}</div><h2>${echap(a.titre)}</h2><pre>${echap(a.message)}</pre></div>`).join('')
    : '<p class="vide">Pas encore d’alerte. Le robot vérifie la bourse toutes les 30 minutes pendant la séance.</p>';

  if (!cotes) {
    $('maj').textContent = 'Pas encore de données';
    $('valeurs').innerHTML = $('marche').innerHTML = '<p class="vide">Les cours apparaîtront après le premier passage du robot.</p>';
    return;
  }
  $('maj').textContent = (cotes.perime ? '⏳ Cours pas encore à jour · ' : '') + 'Vérifié ' + quand(cotes.majLe) + (cotes.source ? ' · ' + cotes.source : '');

  $('valeurs').innerHTML = '<div class="carte">' + cotes.mesValeurs.map((m) => {
    const proche = m.ecart == null ? 0 : Math.max(0, 100 - Math.min(100, Math.abs(m.ecart) * 10));
    return `<div class="ligne"><div><b>${echap(m.nom)}</b><small>Seuil ${fcfa(m.seuil)} · ${m.ecart == null ? '' : (m.ecart >= 0 ? 'au-dessus de ' : 'en dessous de ') + Math.abs(m.ecart).toFixed(1).replace('.', ',') + ' %'}</small><div class="jauge" title="Proximité du seuil"><i style="width:${proche}%"></i></div></div>
      <div class="droite"><b>${fcfa(m.cours)}</b><small class="${sens(m.variation)}">${pct(m.variation)}</small></div></div>`;
  }).join('') + '</div><p class="note">La barre se remplit quand le cours s’approche de ton seuil.</p>';

  const actifs = cotes.cours.filter((c) => c.volume > 0);
  const tries = [...cotes.cours].sort((a, b) => b.variation - a.variation);
  const ligne = (c) => `<div class="ligne"><div>${echap(c.nom)}<small>${c.volume ? c.volume.toLocaleString('fr-FR') + ' titres' : 'aucun échange'}</small></div><div class="droite"><b>${fcfa(c.dernier)}</b><small class="${sens(c.variation)}">${pct(c.variation)}</small></div></div>`;
  $('marche').innerHTML =
    '<div class="carte"><h2>Indices</h2>' + cotes.indices.slice(0, 4).map((i) => `<div class="ligne"><div>${echap(i.nom)}</div><div class="droite">${i.dernier ?? ''} <small class="${sens(i.variation)}">${pct(i.variation)}</small></div></div>`).join('') + '</div>' +
    `<div class="carte"><h2>Hausses</h2>${tries.filter((c) => c.variation > 0).slice(0, 8).map(ligne).join('') || '<p class="vide">Aucune</p>'}</div>` +
    `<div class="carte"><h2>Baisses</h2>${tries.filter((c) => c.variation < 0).reverse().slice(0, 8).map(ligne).join('') || '<p class="vide">Aucune</p>'}</div>` +
    `<div class="carte"><h2>Toutes les actions (${actifs.length} échangées)</h2>${[...cotes.cours].sort((a, b) => a.nom.localeCompare(b.nom)).map(ligne).join('')}</div>`;
}

// ---------- notifications Web Push ----------
const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const deB64url = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

async function etatPush() {
  const p = $('etat-push');
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    p.textContent = 'Ce navigateur ne gère pas les notifications. Sur iPhone, ouvre l’appli depuis l’écran d’accueil. Sinon, utilise ntfy.';
    return;
  }
  const reg = await navigator.serviceWorker.ready;
  const abo = await reg.pushManager.getSubscription();
  if (abo) $('abonnement').value = JSON.stringify(abo);
  p.textContent = abo ? '✅ Ce téléphone est abonné. Vérifie que l’abonnement est bien dans le secret PUSH_SUBSCRIPTIONS.' : localStorage.cleVapid ? 'Clé publique enregistrée. Tu peux activer les notifications.' : 'Pas encore activé.';
}

$('btn-cles').addEventListener('click', async () => {
  const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
  const pub = b64url(await crypto.subtle.exportKey('raw', k.publicKey));
  const priv = (await crypto.subtle.exportKey('jwk', k.privateKey)).d;
  $('cle-pub').value = pub;
  $('cle-priv').value = priv;
  $('cles').hidden = false;
  localStorage.cleVapid = pub;
  etatPush();
});

$('btn-cle-colle').addEventListener('click', () => {
  const v = $('cle-pub-colle').value.trim();
  if (v) { localStorage.cleVapid = v; etatPush(); }
});

$('btn-activer').addEventListener('click', async () => {
  try {
    if (!localStorage.cleVapid) return alert('Crée ou colle d’abord ta clé publique (étape 1).');
    const ok = await Notification.requestPermission();
    if (ok !== 'granted') return alert('Les notifications sont refusées. Autorise-les dans les réglages du téléphone.');
    const reg = await navigator.serviceWorker.ready;
    const ancien = await reg.pushManager.getSubscription();
    if (ancien) await ancien.unsubscribe();
    const abo = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: deB64url(localStorage.cleVapid) });
    $('abonnement').value = JSON.stringify(abo);
    reg.showNotification('Alertes BRVM', { body: 'Les notifications sont activées sur ce téléphone 👍', icon: 'icons/icon-192.png' });
    etatPush();
  } catch (e) {
    alert('Impossible d’activer : ' + e.message);
  }
});

document.querySelectorAll('.copier').forEach((b) =>
  b.addEventListener('click', async () => {
    const t = $(b.dataset.cible);
    try { await navigator.clipboard.writeText(t.value); } catch { t.select(); document.execCommand('copy'); }
    b.textContent = 'Copié ✓';
    setTimeout(() => (b.textContent = 'Copier'), 1500);
  })
);

// ---------- démarrage ----------
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').then(etatPush).catch(() => {});
else etatPush();
charger();
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && charger());
setInterval(charger, 5 * 60e3);
