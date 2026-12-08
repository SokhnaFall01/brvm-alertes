# Alertes BRVM

**Appli : https://sokhnafall01.github.io/brvm-alertes/**

Une petite appli (PWA) à installer sur ton téléphone, plus un robot gratuit qui surveille la BRVM et t'envoie des notifications.

- **Le robot** tourne tout seul sur GitHub Actions : un message à 7 h 36, une vérification toutes les 30 minutes de 10 h à 15 h 30, et un bilan à 16 h 05 (heure de Paris en hiver ; en été, tout arrive 1 h plus tard à Paris, car la BRVM suit l'heure d'Abidjan).
- **L'appli** affiche les alertes, tes valeurs face à tes seuils et le marché du jour.
- **Les notifications** passent par l'appli gratuite **ntfy** (le plus simple) ou directement par l'appli (Web Push). Tu peux utiliser les deux.

## Ce que le robot surveille

| Quand | Quoi |
|---|---|
| Toutes les 30 min | Actions qui montent ou baissent de 2 % ou plus (un seul message par vérification, sans répéter une action sauf si elle bouge encore de 2 points) |
| | Tes seuils : Sonatel 3 900 F, SGCI 35 500 F, Ecobank CI 13 000 F, SOGB 7 000 F, Orange CI 18 400 F (alerte quand le cours passe le seuil, dans un sens ou dans l'autre) |
| | Variation d'au moins 2 % avec un volume 3 fois plus élevé que d'habitude (moyenne des 20 dernières séances, il faut 3 séances pour démarrer) |
| | Actions bloquées au plafond ou au plancher de ±7,5 % |
| | Nouveaux dividendes annoncés (Richbourse) |
| | Actualité à chaque vérification (un message même s'il n'y a rien : « Pas de nouvelle actualité ») : communiqués des sociétés, emprunts obligataires, résultats, opérations, BCEAO, élections et sécurité, cacao, caoutchouc, pétrole (Google Actualités, qui reprend la presse économique, Sikafinance, FluxBourse…) |
| 7 h 36 | Tes valeurs face à leurs seuils, détachements et paiements de dividendes des 7 prochains jours, rendements de dividende au-dessus de 7 %, actualité de la nuit |
| 16 h 05 | Bilan : indices, plus fortes hausses et baisses, plafonds, tes valeurs avec leur liquidité, montant échangé sur le marché |

Sources : [Sikafinance](https://www.sikafinance.com/marches/aaz) pour les cours et volumes, et [brvm.org](https://www.brvm.org/fr/cours-actions/0), le site officiel (différé de 15 min). Le robot prend d'abord brvm.org quand sa date de séance est celle du jour, sinon Sikafinance, et il vérifie que les cours ne sont pas ceux de la veille. Si les deux sont en retard, les alertes de prix se mettent en pause et tu reçois un seul message « cours pas à jour » dans la journée.
Autres sources : [Richbourse](https://www.richbourse.com/common/dividende) pour les dividendes, Google Actualités pour la presse.

Pas encore couvert ici : le PER comparé au secteur et le calendrier précis des résultats (ces sources ne sont pas lisibles proprement par un robot). L'actualité « résultats » remonte quand même les publications.

## Tes étapes (environ 15 minutes)

### 1. Rendre le dépôt public et mettre l'appli en ligne

GitHub Pages est gratuit seulement pour les dépôts publics. Le dépôt ne contient aucun secret (les clés vont dans les « secrets », jamais dans le code).

1. Si le dépôt est privé : **Settings** → tout en bas, **Danger Zone** → **Change visibility** → **Make public**. (S'il est déjà public, passe à l'étape 2.)
2. Dans **Settings** → **Pages** : *Source* = **Deploy from a branch**, *Branch* = **main**, dossier **/ (root)** → **Save**.
3. Au bout d'une minute, l'appli est en ligne sur **https://sokhnafall01.github.io/brvm-alertes/**

### 2. Choisir les notifications

#### Option A : ntfy (le plus simple, conseillé)

1. Installe l'appli **ntfy** sur ton téléphone (Play Store ou App Store).
2. Invente un nom de sujet difficile à deviner, par exemple `brvm-soso-8k3p2x` (toute personne qui connaît ce nom peut lire tes alertes).
3. Dans ntfy, appuie sur **+**, tape ce nom, valide.
4. Sur GitHub : **Settings** → **Secrets and variables** → **Actions** → **New repository secret**
   - Name : `NTFY_TOPIC`
   - Secret : ton nom de sujet → **Add secret**

#### Option B : notifications dans l'appli (Web Push)

1. Ouvre **https://sokhnafall01.github.io/brvm-alertes/** sur ton téléphone et installe-la :
   - **Android (Chrome)** : menu ⋮ → **Ajouter à l'écran d'accueil** / **Installer l'appli**.
   - **iPhone (Safari, iOS 16.4 ou plus)** : bouton **Partager** → **Sur l'écran d'accueil**. Ouvre ensuite l'appli **depuis l'icône** (obligatoire sur iPhone pour les notifications).
2. Dans l'appli, onglet **Notifications** :
   1. **Créer mes clés**. Copie chaque clé dans un secret GitHub : `VAPID_PUBLIC_KEY` et `VAPID_PRIVATE_KEY`. Garde la clé privée pour toi.
   2. **Activer les notifications**, puis accepte.
   3. Copie le texte de l'abonnement dans un secret GitHub nommé `PUSH_SUBSCRIPTIONS`.
3. Pour un 2e téléphone : active les notifications dessus (étape « J'ai déjà mes clés », colle la clé publique), puis mets les deux abonnements dans le secret sous forme de liste : `[abonnement1, abonnement2]`.

### 3. Tester

Sur GitHub : onglet **Actions** → **Veille BRVM** → **Run workflow** → mode `check`, test `oui` → **Run workflow**. Tu dois recevoir une notification dans la minute.

Le robot se met ensuite en marche tout seul aux heures prévues, du lundi au vendredi. GitHub peut parfois avoir 5 à 15 minutes de retard sur l'heure prévue.

### 4. Rendre les horaires fiables avec cron-job.org (conseillé)

Les horaires programmés de GitHub peuvent avoir des heures de retard (le 7 décembre, le passage de 15 h 30 est parti à minuit). Le robot ignore ces passages trop tardifs, mais pour être à l'heure, on le fait lancer par **cron-job.org** (gratuit).

**a. Créer une clé GitHub limitée au robot**
1. Ouvre https://github.com/settings/personal-access-tokens/new
2. *Token name* : `cron-brvm`. *Expiration* : 1 an.
3. *Repository access* : **Only select repositories** → **brvm-alertes**.
4. *Permissions* → **Repository permissions** → **Actions** : **Read and write**.
5. **Generate token** et copie la clé (elle commence par `github_pat_`). Elle ne permet que de lancer le robot.

**b. Créer 3 tâches sur cron-job.org**
Crée un compte sur https://cron-job.org, puis **Create cronjob** trois fois avec ces réglages communs :
- *URL* : `https://api.github.com/repos/SokhnaFall01/brvm-alertes/actions/workflows/veille.yml/dispatches`
- Onglet **Advanced** :
  - *Request method* : **POST**
  - *Headers* : `Authorization` = `Bearer ta_clé_github_pat_...`, `Accept` = `application/vnd.github+json`, `Content-Type` = `application/json`
  - *Time zone* : **Africa/Abidjan** (l'heure de la BRVM)

| Tâche | Horaire (heure d'Abidjan), du lundi au vendredi | Request body |
|---|---|---|
| Matin | 6 h 36 | `{"ref":"main","inputs":{"mode":"matin"}}` |
| Vérification | toutes les 30 min, de 9 h à 14 h 30 (heures 9-14, minutes 0 et 30) | `{"ref":"main","inputs":{"mode":"check"}}` |
| Bilan | 15 h 05 | `{"ref":"main","inputs":{"mode":"bilan"}}` |

Utilise **Test run** : la réponse doit être **204**. Dis-le à Claude ensuite, il retirera les horaires GitHub pour éviter les doublons.

## Changer un réglage

Tout est dans [`config.json`](config.json) : tes valeurs et leurs seuils, le pourcentage de variation (2 %), le multiple de volume (3), le rendement minimum (7 %), les sujets d'actualité. Tu peux le modifier directement sur GitHub (icône crayon), c'est pris en compte au passage suivant.

Les symboles sont ceux de la BRVM (ex. `SNTS` pour Sonatel, `ORAC` pour Orange CI).

## Comment c'est fait

- `veille/veille.js` : le robot (lecture des cours, règles d'alerte, envoi ntfy et Web Push).
- `.github/workflows/veille.yml` : les horaires du robot.
- `data/` : ce que le robot enregistre pour l'appli (alertes, cours, dividendes, historique des volumes, mémoire pour ne pas répéter les alertes).
- `index.html`, `app.js`, `style.css`, `sw.js`, `manifest.json` : l'appli.
