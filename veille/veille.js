// Veille BRVM : lit les cours, repère les alertes et envoie les notifications.
// Usage : node veille.js check | matin | bilan
'use strict';

const fs = require('fs');
const path = require('path');
const cheerio = require('cheerio');

const RACINE = path.join(__dirname, '..');
const DATA = path.join(RACINE, 'data');
const CONFIG = JSON.parse(fs.readFileSync(path.join(RACINE, 'config.json'), 'utf8'));
const MODE = process.argv[2] || 'check';
const TEST = process.env.TEST_NOTIF === '1';
const UA = 'Mozilla/5.0 (compatible; brvm-alertes/1.0)';

// ---------- petits outils ----------
const lire = (f, defaut) => {
  try { return JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8')); } catch { return defaut; }
};
const ecrire = (f, v) => fs.writeFileSync(path.join(DATA, f), JSON.stringify(v, null, 1) + '\n');
const nombre = (t) => {
  const s = String(t || '').replace(/[\s  %]/g, '').replace(',', '.');
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : null;
};
const fcfa = (n) => (n == null ? '?' : Math.round(n).toLocaleString('fr-FR').replace(/ | /g, ' ')) + ' F';
const pct = (n) => (n > 0 ? '+' : '') + n.toFixed(2).replace('.', ',') + ' %';
const aujourdhui = () => new Date().toISOString().slice(0, 10);
const jourFr = (iso) => (iso ? new Date(iso + 'T12:00:00Z').toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }) : '?');
const base = (sym) => String(sym).split('.')[0].toUpperCase();

async function telecharger(url) {
  for (let essai = 1; essai <= 3; essai++) {
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'fr-FR,fr' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.text();
    } catch (e) {
      if (essai === 3) throw new Error(url + ' : ' + e.message);
      await new Promise((ok) => setTimeout(ok, 3000 * essai));
    }
  }
}

// ---------- sources ----------

// Sikafinance : tous les cours des actions BRVM
async function lireCours() {
  const html = await telecharger('https://www.sikafinance.com/marches/aaz');
  const $ = cheerio.load(html);
  const cours = [];
  const indices = [];
  const vus = new Set();
  $('a[href*="cotation_"]').each((_, a) => {
    const href = $(a).attr('href') || '';
    const m = href.match(/cotation_([A-Za-z0-9]+)(\.[a-z]{2})?/);
    if (!m) return;
    const tr = $(a).closest('tr');
    if (!tr.length) return;
    const cases = tr.find('td').map((_, td) => $(td).text().trim()).get();
    if (m[2]) {
      // action : Nom, Ouverture, +Haut, +Bas, Volume (titres), Volume (XOF), Dernier, Variation
      const sym = m[1].toUpperCase();
      if (vus.has(sym) || cases.length < 8) return;
      vus.add(sym);
      cours.push({
        symbole: sym,
        nom: $(a).text().trim() || cases[0],
        ouverture: nombre(cases[1]),
        haut: nombre(cases[2]),
        bas: nombre(cases[3]),
        volume: nombre(cases[4]) || 0,
        volumeXof: nombre(cases[5]) || 0,
        dernier: nombre(cases[6]),
        variation: nombre(cases[7]) || 0,
      });
    } else if (cases.length >= 6) {
      // indice : Nom, Ouverture, +Haut, +Bas, Dernier, Variation
      const sym = m[1].toUpperCase();
      if (vus.has('IDX' + sym)) return;
      vus.add('IDX' + sym);
      indices.push({ symbole: sym, nom: $(a).text().trim(), dernier: nombre(cases[4]), variation: nombre(cases[5]) || 0 });
    }
  });
  if (cours.length < 20) throw new Error('Sikafinance : seulement ' + cours.length + ' actions lues, la page a peut-être changé.');
  return { cours: cours.filter((c) => c.dernier != null), indices };
}

// brvm.org (site officiel, différé de 15 min) : source de secours avec la date de séance
async function lireCoursBrvm() {
  const html = await telecharger('https://www.brvm.org/fr/cours-actions/0');
  const $ = cheerio.load(html);
  const texte = $('body').text().replace(/\s+/g, ' ');
  const d = texte.match(/Derni[eè]re mise [àa] jour\s*:\s*[A-Za-zéû]+,?\s*(\d{1,2})\s+([A-Za-zéû]+),?\s*(\d{4})/i);
  const date = d ? dateFr(`${d[1]} ${d[2]} ${d[3]}`) : null;
  const cours = [];
  $('tr').each((_, tr) => {
    const c = $(tr).find('td').map((_, td) => $(td).text().trim()).get();
    if (c.length < 7 || !/^[A-Z0-9]{3,6}$/.test(c[0])) return;
    const dernier = nombre(c[5]);
    const volume = nombre(c[2]) || 0;
    cours.push({ symbole: c[0], nom: c[1], ouverture: nombre(c[4]), haut: null, bas: null, volume, volumeXof: volume * (dernier || 0), dernier, variation: nombre(c[6]) || 0 });
  });
  if (cours.length < 20) throw new Error('brvm.org : seulement ' + cours.length + ' actions lues.');
  return { cours: cours.filter((c) => c.dernier != null), date };
}

// Empreinte des cours : si elle est identique à celle de la dernière clôture, la page n'est pas à jour.
const empreinte = (cours) => cours.map((c) => `${base(c.symbole)}:${c.dernier}:${c.variation}:${c.volume}`).sort().join('|');

// Choisit la source la plus fraîche. brvm.org (officiel) affiche la date de séance : s'il est daté du jour, on le préfère.
// Sinon Sikafinance, sauf si ses cours sont identiques à ceux de la dernière clôture enregistrée.
async function coursDuJour(etat) {
  let sika = null, brvm = null;
  try { brvm = await lireCoursBrvm(); console.log('brvm.org : séance du ' + brvm.date + ', ' + brvm.cours.length + ' actions'); } catch (e) { console.warn(e.message); }
  try { sika = await lireCours(); } catch (e) { console.warn(e.message); }
  const indices = sika ? sika.indices : [];
  if (brvm && brvm.date === aujourdhui() && empreinte(brvm.cours) !== etat.empreinteCloture) {
    return { cours: brvm.cours, indices, source: 'brvm.org', perime: false };
  }
  if (sika) {
    const perime = empreinte(sika.cours) === etat.empreinteCloture || (brvm && brvm.date && brvm.date !== aujourdhui());
    return { ...sika, source: 'Sikafinance', perime: !!perime };
  }
  if (brvm) return { cours: brvm.cours, indices, source: 'brvm.org', perime: brvm.date !== aujourdhui() };
  throw new Error('Aucune source de cours lisible (Sikafinance et brvm.org).');
}

// Richbourse : dividendes de l'année (montant, rendement, détachement, paiement)
const MOIS = { janv: 0, jan: 0, fevr: 1, fev: 1, mars: 2, avr: 3, mai: 4, juin: 5, juil: 6, aout: 7, sept: 8, oct: 9, nov: 10, dec: 11 };
function dateFr(t) {
  const s = String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ.]/g, '').trim();
  const m = s.match(/(\d{1,2})\s+([a-z]+)\s*(\d{4})?/);
  if (!m) return null;
  const mois = [m[2], m[2].slice(0, 4), m[2].slice(0, 3)].map((k) => MOIS[k]).find((v) => v != null);
  if (mois == null) return null;
  const annee = m[3] ? +m[3] : new Date().getUTCFullYear();
  return new Date(Date.UTC(annee, mois, +m[1])).toISOString().slice(0, 10);
}
async function lireDividendes() {
  const html = await telecharger('https://www.richbourse.com/common/dividende');
  const $ = cheerio.load(html);
  const liste = [];
  $('tr').each((_, tr) => {
    const lien = $(tr).find('a[href*="/mouvements/index/"]').first();
    if (!lien.length) return;
    const sym = (lien.attr('href').match(/index\/([A-Za-z0-9]+)/) || [])[1];
    const c = $(tr).find('td').map((_, td) => $(td).text().replace(/\s+/g, ' ').trim()).get();
    if (!sym || c.length < 7) return;
    liste.push({
      symbole: sym.toUpperCase(),
      societe: lien.text().replace(/\s+/g, ' ').trim(),
      montant: nombre(c[2]),
      rendement: nombre(c[3]),
      detachement: dateFr(c[4]),
      paiement: dateFr(c[5]),
      statut: c[6],
    });
  });
  return liste;
}

// Google Actualités (presse économique, FluxBourse, Sikafinance...) via RSS
async function lireActualite(heures) {
  const limite = Date.now() - heures * 3600e3;
  const articles = [];
  for (const q of CONFIG.actualite) {
    try {
      const url = 'https://news.google.com/rss/search?hl=fr&gl=CI&ceid=CI:fr&q=' + encodeURIComponent(q + ' when:2d');
      const $ = cheerio.load(await telecharger(url), { xmlMode: true });
      $('item').each((_, it) => {
        const date = new Date($(it).find('pubDate').text());
        if (!(date.getTime() > limite)) return;
        articles.push({ sujet: q, titre: $(it).find('title').text().trim(), lien: $(it).find('link').text().trim(), date: date.toISOString() });
      });
    } catch (e) {
      console.warn('Actualité « ' + q + ' » :', e.message);
    }
  }
  return articles;
}

// ---------- notifications ----------
async function envoyer(titre, message, type) {
  console.log('\n=== ' + titre + ' ===\n' + message + '\n');
  const alertes = lire('alerts.json', []);
  alertes.unshift({ date: new Date().toISOString(), type, titre, message });
  ecrire('alerts.json', alertes.slice(0, 300));

  const appli = process.env.APP_URL || '';
  // 1) ntfy (le plus simple)
  if (process.env.NTFY_TOPIC) {
    try {
      const r = await fetch(process.env.NTFY_SERVER || 'https://ntfy.sh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic: process.env.NTFY_TOPIC, title: titre, message: message.slice(0, 3900), tags: ['chart_with_upwards_trend'], click: appli || undefined }),
      });
      console.log('ntfy :', r.status);
    } catch (e) { console.warn('ntfy en échec :', e.message); }
  }
  // 2) Web Push vers la PWA installée
  const { VAPID_PUBLIC_KEY: pub, VAPID_PRIVATE_KEY: priv, PUSH_SUBSCRIPTIONS: abos } = process.env;
  if (pub && priv && abos) {
    const webpush = require('web-push');
    webpush.setVapidDetails(appli.startsWith('https://') ? appli : 'https://github.com/', pub.trim(), priv.trim());
    let liste = [];
    try {
      const v = JSON.parse(abos);
      liste = Array.isArray(v) ? v : [v];
    } catch {
      liste = abos.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
    }
    for (const abo of liste) {
      try {
        await webpush.sendNotification(abo, JSON.stringify({ titre, message: message.slice(0, 3000), url: appli || './' }), { TTL: 6 * 3600 });
        console.log('Web Push : envoyé');
      } catch (e) { console.warn('Web Push en échec :', e.statusCode || '', e.body || e.message); }
    }
  }
}

// ---------- règles ----------
function etatDuJour() {
  const etat = lire('state.json', {});
  if (etat.jour !== aujourdhui()) {
    etat.jour = aujourdhui();
    etat.mouvements = {};
    etat.plafonds = {};
    etat.volumes = {};
    etat.retardSignale = false;
    etat.repriseSignalee = false;
  }
  etat.cotes = etat.cotes || {};
  etat.dividendesVus = etat.dividendesVus || [];
  etat.actuVues = etat.actuVues || [];
  etat.rendements = etat.rendements || {};
  return etat;
}

function moyenneVolume(historique, sym) {
  const jours = Object.keys(historique).sort().slice(-20);
  const v = jours.map((j) => historique[j][sym]).filter((x) => x > 0);
  if (v.length < 3) return null; // pas encore assez d'historique
  return v.reduce((a, b) => a + b, 0) / v.length;
}

function mesValeurs(cours) {
  return CONFIG.mesValeurs.map((m) => {
    const c = cours.find((x) => base(x.symbole) === m.symbole);
    return { ...m, cours: c ? c.dernier : null, variation: c ? c.variation : null, volumeXof: c ? c.volumeXof : null, ecart: c ? ((c.dernier - m.seuil) / m.seuil) * 100 : null };
  });
}

function enregistrerCours(cours, indices, source = 'Sikafinance', perime = false) {
  ecrire('quotes.json', { majLe: new Date().toISOString(), source, perime, indices, cours, mesValeurs: mesValeurs(cours) });
}

async function verifierDividendes(etat, lignes) {
  let divs;
  try { divs = await lireDividendes(); } catch (e) { console.warn('Richbourse :', e.message); return null; }
  const nouveaux = divs.filter((d) => !etat.dividendesVus.includes(d.symbole + '|' + d.detachement + '|' + d.montant));
  const premiereFois = etat.dividendesVus.length === 0;
  for (const d of nouveaux) etat.dividendesVus.push(d.symbole + '|' + d.detachement + '|' + d.montant);
  etat.dividendesVus = etat.dividendesVus.slice(-400);
  if (!premiereFois) {
    for (const d of nouveaux) {
      lignes.push(`💰 Dividende annoncé : ${d.societe}, ${fcfa(d.montant)} net (rendement ${d.rendement ?? '?'} %), détachement ${jourFr(d.detachement)}, paiement ${jourFr(d.paiement)}`);
    }
  }
  ecrire('dividends.json', { majLe: new Date().toISOString(), dividendes: divs });
  return divs;
}

async function verifierActualite(etat, heures) {
  const articles = await lireActualite(heures);
  const neufs = [];
  for (const a of articles) {
    const cle = a.titre.toLowerCase().slice(0, 80);
    if (etat.actuVues.includes(cle)) continue;
    etat.actuVues.push(cle);
    neufs.push(a);
  }
  etat.actuVues = etat.actuVues.slice(-500);
  return neufs.slice(0, CONFIG.actualiteMaxParMessage);
}

// ---------- modes ----------
// Partie « cours » de la vérification : renvoie les lignes d'alerte de prix.
async function alertesDePrix(etat) {
  let lignesReprise = [];
  const historique = lire('history.json', {});
  const { cours, indices, source, perime } = await coursDuJour(etat);
  if (perime) {
    enregistrerCours(cours, indices, source, true);
    console.log('Les cours affichés sont encore ceux de la séance précédente : alertes de prix en pause.');
    // on prévient une seule fois par jour, à partir de 10 h 30 UTC (l'ouverture peut être calme)
    const h = new Date().getUTCHours() + new Date().getUTCMinutes() / 60;
    if (!etat.retardSignale && h >= 10.5) {
      etat.retardSignale = true;
      return ['⏳ Cours pas à jour : Sikafinance et brvm.org affichent encore la séance précédente. Les alertes de prix reprendront dès que les cours du jour seront publiés.'];
    }
    return [];
  }
  const actifs = cours.filter((c) => c.volume > 0);
  if (actifs.length === 0) {
    console.log('Aucun échange pour le moment (marché fermé ou jour férié).');
    enregistrerCours(cours, indices, source);
    return [];
  }
  if (etat.retardSignale && !etat.repriseSignalee) {
    etat.repriseSignalee = true;
    lignesReprise = [`✅ Les cours du jour sont arrivés (source : ${source}).`];
  }

  const lignes = [...lignesReprise];

  // 1) mouvements de 2 % ou plus (sans répéter, sauf nouveau mouvement de 2 points)
  const mouvements = [];
  for (const c of actifs) {
    if (Math.abs(c.variation) < CONFIG.variationMin) continue;
    const avant = etat.mouvements[c.symbole];
    if (avant == null || Math.abs(c.variation - avant) >= CONFIG.nouvelleAlerteSiEncore) {
      etat.mouvements[c.symbole] = c.variation;
      mouvements.push(c);
    }
  }
  mouvements.sort((a, b) => b.variation - a.variation);
  for (const c of mouvements) lignes.push(`${c.variation > 0 ? '📈' : '📉'} ${c.nom} ${pct(c.variation)} à ${fcfa(c.dernier)}`);

  // 2) plafond / plancher de ±7,5 %
  for (const c of actifs) {
    if (Math.abs(c.variation) >= CONFIG.plafond - 0.1 && !etat.plafonds[c.symbole]) {
      etat.plafonds[c.symbole] = true;
      lignes.push(`🚧 ${c.nom} bloquée au ${c.variation > 0 ? 'plafond' : 'plancher'} (${pct(c.variation)})`);
    }
  }

  // 3) variation d'au moins 2 % avec un volume environ 3 fois plus élevé que d'habitude
  for (const c of actifs) {
    if (Math.abs(c.variation) < CONFIG.variationMin || etat.volumes[c.symbole]) continue;
    const moy = moyenneVolume(historique, c.symbole);
    if (moy && c.volume >= CONFIG.volumeMultiple * moy) {
      etat.volumes[c.symbole] = true;
      lignes.push(`🔊 Volume inhabituel : ${c.nom} ${pct(c.variation)}, ${c.volume.toLocaleString('fr-FR')} titres (${(c.volume / moy).toFixed(1).replace('.', ',')} fois la moyenne)`);
    }
  }

  // 4) seuils de prix de mes valeurs (quand le cours passe le seuil)
  for (const m of mesValeurs(cours)) {
    if (m.cours == null) continue;
    const cote = m.cours >= m.seuil ? 'dessus' : 'dessous';
    const avant = etat.cotes[m.symbole];
    etat.cotes[m.symbole] = cote;
    if (avant && avant !== cote) {
      lignes.unshift(`🎯 ${m.nom} passe ${cote === 'dessus' ? 'au-dessus' : 'en dessous'} de ton seuil de ${fcfa(m.seuil)} : ${fcfa(m.cours)} (${pct(m.variation)})`);
    }
  }

  // 5) nouveaux dividendes annoncés
  await verifierDividendes(etat, lignes);

  enregistrerCours(cours, indices, source);
  return lignes;
}

// Vérification toutes les 30 min : alertes de prix + actualité, un seul message à chaque fois.
async function check() {
  const etat = etatDuJour();
  let prix = [];
  try { prix = await alertesDePrix(etat); } catch (e) { console.warn(e.message); prix = ['⚠️ Cours illisibles pour le moment (' + e.message + ').']; }

  const actu = await verifierActualite(etat, 3);
  const lignes = [...prix];
  if (lignes.length) lignes.push('');
  if (actu.length) lignes.push('Actualité :', ...actu.map((a) => `📰 ${a.titre}`));
  else lignes.push('📰 Pas de nouvelle actualité depuis la dernière vérification.');

  ecrire('state.json', etat);
  const heure = new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
  const resume = [prix.length ? `${prix.length} alerte${prix.length > 1 ? 's' : ''}` : 'pas d’alerte de prix', actu.length ? `${actu.length} actu` : 'pas d’actu'].join(', ');
  await envoyer(`BRVM ${heure} : ${resume}`, lignes.join('\n'), prix.length ? 'alerte' : 'actualite');
}

async function matin() {
  const etat = etatDuJour();
  const lignes = [];
  let cours = [];
  try {
    const r = await coursDuJour(etat);
    cours = r.cours;
    enregistrerCours(r.cours, r.indices, r.source);
  } catch (e) { console.warn(e.message); }

  // mes valeurs face à leurs seuils (cours de la veille)
  if (cours.length) {
    lignes.push('Tes valeurs (dernier cours) :');
    for (const m of mesValeurs(cours)) {
      if (m.cours == null) continue;
      etat.cotes[m.symbole] = m.cours >= m.seuil ? 'dessus' : 'dessous';
      lignes.push(`• ${m.nom} ${fcfa(m.cours)}, seuil ${fcfa(m.seuil)} (${m.ecart > 0 ? '+' : ''}${m.ecart.toFixed(1).replace('.', ',')} %)`);
    }
  }

  // dividendes à venir + rendements au-dessus de 7 %
  const divs = await verifierDividendes(etat, lignes);
  if (divs) {
    const auj = aujourdhui();
    const fin = new Date(Date.now() + CONFIG.joursDividendesAVenir * 864e5).toISOString().slice(0, 10);
    const bientot = [];
    for (const d of divs) {
      if (d.detachement && d.detachement >= auj && d.detachement <= fin) bientot.push(`• ${d.societe} : détachement ${jourFr(d.detachement)} (${fcfa(d.montant)})`);
      if (d.paiement && d.paiement >= auj && d.paiement <= fin) bientot.push(`• ${d.societe} : paiement ${jourFr(d.paiement)} (${fcfa(d.montant)})`);
    }
    if (bientot.length) lignes.push('', 'Dividendes cette semaine :', ...bientot);

    const mois = auj.slice(0, 7);
    const hauts = [];
    for (const d of divs) {
      const c = cours.find((x) => base(x.symbole) === d.symbole);
      const rdt = c && d.montant ? (d.montant / c.dernier) * 100 : null;
      if (rdt && rdt > CONFIG.rendementMin && etat.rendements[d.symbole] !== mois) {
        etat.rendements[d.symbole] = mois;
        hauts.push(`• ${d.societe} : ${rdt.toFixed(1).replace('.', ',')} % (${fcfa(d.montant)} pour un cours de ${fcfa(c.dernier)})`);
      }
    }
    if (hauts.length) lignes.push('', `Rendement de dividende au-dessus de ${CONFIG.rendementMin} % :`, ...hauts);
  }

  const actu = await verifierActualite(etat, 16);
  if (actu.length) lignes.push('', 'Actualité :', ...actu.map((a) => '📰 ' + a.titre));

  ecrire('state.json', etat);
  await envoyer('☀️ Bonjour Soso, ta veille BRVM', lignes.join('\n') || 'Rien de particulier ce matin.', 'matin');
}

async function bilan() {
  const etat = etatDuJour();
  const { cours, indices, source, perime } = await coursDuJour(etat);
  const actifs = cours.filter((c) => c.volume > 0);
  enregistrerCours(cours, indices, source, perime);
  if (perime && !TEST) {
    await envoyer('🔔 Bilan BRVM : cours pas à jour', 'Sikafinance et brvm.org affichent encore les cours de la séance précédente (ou pas de séance aujourd’hui). Pas de bilan fiable ce soir.', 'retard');
    return;
  }
  if (!actifs.length && !TEST) { console.log('Pas de séance aujourd’hui.'); return; }
  etat.empreinteCloture = empreinte(cours);

  // garder les volumes du jour pour calculer la moyenne
  const historique = lire('history.json', {});
  historique[aujourdhui()] = Object.fromEntries(cours.map((c) => [c.symbole, c.volume]));
  const jours = Object.keys(historique).sort();
  for (const j of jours.slice(0, -30)) delete historique[j];
  ecrire('history.json', historique);

  const lignes = [];
  for (const i of indices.filter((x) => /BRVMC|BRVM30|BRVMPR/.test(x.symbole))) lignes.push(`${i.nom} : ${i.dernier ?? '?'} (${pct(i.variation)})`);

  const tries = [...actifs].sort((a, b) => b.variation - a.variation);
  lignes.push('', 'Plus fortes hausses :', ...tries.slice(0, 3).filter((c) => c.variation > 0).map((c) => `📈 ${c.nom} ${pct(c.variation)}`));
  lignes.push('Plus fortes baisses :', ...tries.slice(-3).reverse().filter((c) => c.variation < 0).map((c) => `📉 ${c.nom} ${pct(c.variation)}`));

  const plafonds = actifs.filter((c) => Math.abs(c.variation) >= CONFIG.plafond - 0.1);
  if (plafonds.length) lignes.push('Au plafond/plancher : ' + plafonds.map((c) => `${c.nom} ${pct(c.variation)}`).join(', '));

  lignes.push('', 'Tes valeurs :');
  for (const m of mesValeurs(cours)) {
    if (m.cours == null) continue;
    const liquidite = !m.volumeXof ? ', aucun échange' : `, ${fcfa(m.volumeXof)} échangés`;
    lignes.push(`• ${m.nom} ${fcfa(m.cours)} (${pct(m.variation)})${liquidite}, seuil ${fcfa(m.seuil)}`);
  }
  const echanges = actifs.reduce((s, c) => s + c.volumeXof, 0);
  lignes.push('', `Liquidité du marché : ${fcfa(echanges)} échangés sur ${actifs.length} actions.`, `Source : ${source}.`);
  const actu = await verifierActualite(etat, 3);
  lignes.push('', ...(actu.length ? ['Actualité :', ...actu.map((a) => `📰 ${a.titre}`)] : ['📰 Pas de nouvelle actualité depuis la dernière vérification.']));

  ecrire('state.json', etat);
  await envoyer('🔔 Bilan BRVM du jour', lignes.join('\n'), 'bilan');
}

// GitHub peut lancer une tâche programmée avec plusieurs heures de retard :
// dans ce cas on ne fait rien plutôt que d'envoyer une alerte en pleine nuit.
function horsCreneau() {
  if (process.env.EVENEMENT !== 'schedule') return false;
  const d = new Date();
  const h = d.getUTCHours() + d.getUTCMinutes() / 60;
  const creneaux = { matin: [6.5, 8.5], check: [8.9, 15.2], bilan: [15, 17] };
  const [debut, fin] = creneaux[MODE] || creneaux.check;
  return d.getUTCDay() === 0 || d.getUTCDay() === 6 || h < debut || h > fin;
}

(async () => {
  fs.mkdirSync(DATA, { recursive: true });
  if (horsCreneau()) { console.log('Lancé trop tard par GitHub (' + new Date().toISOString() + ') : rien à faire.'); return; }
  try {
    if (MODE === 'matin') await matin();
    else if (MODE === 'bilan') await bilan();
    else await check();
  } catch (e) {
    console.error('Erreur :', e.message);
    process.exitCode = 1;
  }
})();
