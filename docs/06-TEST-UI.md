> ⚠️ Document historique : le code client et la licence Ed25519 ont été supprimés. Se référer à [00-REFONTE-SANS-CODE.md](./00-REFONTE-SANS-CODE.md).

# Flux de test — toasts, badges, listes employés/postes et modales

**Périmètre** : uniquement `RHConnect Lite/`. Ne jamais toucher à `presence-test` ni à `presence-saas`.
**Objectif** : vérifier les dernières modifications d'interface :

1. tous les retours d'action sont des **toasts** animés en haut à droite (vert/orange/rouge), plus aucun message figé dans la page ;
2. le badge remis à l'employé ne contient plus de code d'activation : seul le QR est affiché, copiable en image ;
3. `/employes/liste` propose « Modifier » (identité, e-mail, poste, actif), « Voir les infos » (badge + statut visage/empreinte) et « Gérer la biométrie » (popup visage/empreinte, remplacement après confirmation) ;
4. `/postes` ne crée que des postes ; `/postes/liste` les liste et permet de modifier le libellé et les horaires, puis Désactiver/Activer/Supprimer ;
5. tous les stickers/émojis sont remplacés par des icônes SVG, le nom et le logo affichés sont `RHConnect Lite` ;
6. `/parametres` est une vraie page Admin, et les suppressions/réinitialisations passent par `ConfirmDialog`, jamais par `window.confirm`/`alert`.

---

## 0. Prérequis

- Node.js ≥ 22, npm ≥ 10.
- Navigateur Chromium récent (COOP/COEP requis par SQLite WASM / OPFS SAHPool).
- Deux terminaux PowerShell dans `E:\PRESENCE AVEC GOOGLE SHEET\RHConnect Lite`.
- Aucune session de test en cours ; utiliser une fenêtre **privée** pour partir d'une base locale vierge.

Vérification statique avant de lancer le navigateur :

```powershell
cd "E:\PRESENCE AVEC GOOGLE SHEET\RHConnect Lite"
npm run build
npm run lint
```

Attendu : build OK ; lint **0 erreur** (2 avertissements `react-refresh` hérités). Aucun code d'activation n'est généré, saisi ou vérifié.

Contrôle des toasts, à exécuter après une action (création, copie, erreur) :

```js
const zone = document.querySelector('[aria-label="Messages de l\'application"]');
({
  present: !!zone,                                   // true
  enHautADroite: zone?.className.includes('right-4') && zone?.className.includes('top-4'),
  tons: [...(zone?.children || [])].map(el => el.className.includes('bg-success-50') ? 'vert'
    : el.className.includes('bg-orange-50') ? 'orange' : 'rouge'),
  dansLeContenu: !!document.querySelector('main p.rounded-xl'), // false : aucun encadré de message dans la page
});
```

Attendu : zone présente, ancrée en haut à droite, couleurs vert/orange/rouge selon le type, et aucun
encadré de message figé dans le contenu de la page. La carte du toast a une bordure grise uniforme sur
tout son pourtour : aucune bande colorée sur le côté gauche (`border-l-4` supprimé).

---

## 1. Démarrer l'environnement de test

```powershell
cd "E:\PRESENCE AVEC GOOGLE SHEET\RHConnect Lite"
npm run cloudflare:dev
```

Cette commande construit le front puis lance `wrangler dev` avec la D1 locale.
Ouvrir ensuite `http://localhost:8787/configurer` (ou l'URL affichée par
Wrangler) en fenêtre privée.

Aucun code d'activation n'est nécessaire : le parcours est **sans code**. Les
erreurs bénignes connues de `wrangler dev` sont `middleware-loader.entry.ts` non
résolu et `EPERM: watch` sur `dist` ; elles n'empêchent pas le test.

Contrôler l'API :

```powershell
Invoke-RestMethod http://127.0.0.1:8787/api/sante
Invoke-RestMethod http://127.0.0.1:8787/api/config/public
```

---

## 2. Wizard : installation et icônes du stepper

Ouvrir l'URL affichée par Wrangler (`http://localhost:8787/configurer`) en fenêtre privée.

| Étape | Action | Résultat attendu |
|---|---|---|
| 1 | Saisir le lien ou l'ID d'un Google Sheet, un nom d'onglet (`Sheet1`) et le type d'appareil, puis « Tester et continuer » | Le stepper affiche une **coche SVG** sur l'étape 1, pas le caractère `✓`. Le compte de service à partager s'affiche dès la saisie du lien. |
| 2 | Nom `Admin`, prénom `Test`, e-mail `admin.test@rhcl.local`, mot de passe `TestAdmin2026`, confirmation identique | 12 caractères minimum, majuscule, minuscule et chiffre : validation acceptée. |
| 2 | « Terminer l'installation » | Écran « Installation terminée » avec une **coche SVG** dans le disque vert. |

> Aucun code client, code d'activation ou licence n'est demandé pendant le wizard.

### 2.1 Restauration d'une ancienne configuration

Depuis un poste déjà configuré, exporter la base via **Paramètres → Sauvegarde
locale → Télécharger la base**, puis ouvrir un navigateur privé sur
`/configurer`.

| Étape | Action | Résultat attendu |
|---|---|---|
| 1 | Cliquer « Partir d'une ancienne configuration ? » en haut à droite | La modale d'import s'ouvre ; le bouton est présent aussi sur l'écran « Poste déjà configuré ». |
| 2 | Choisir le fichier `.db` puis « Importer et vérifier » | Le résumé s'affiche (Admin, employés, postes, badges, biométries, pointages) avec les champs Google Sheet préremplis. |
| 3 | Modifier éventuellement le lien, l'onglet ou le type d'appareil, puis « Tester le Google Sheet et restaurer » | Le test écrit réellement dans le classeur et vérifie la base. En cas de succès, écran vert puis rechargement de `/`. |
| 4 | Recommencer avec un fichier invalide ou un Sheet inaccessible | L'erreur est affichée ; le poste reste « Restauration en attente » et n'est pas utilisable. |
| 5 | Fermer la modale après un import sans test | Une confirmation propose d'abandonner et de remettre la base d'avant l'import. |

Attendu : aucun secret n'est affiché, les anomalies bloquantes (Admin absent,
orphelins, doublons) empêchent le test, et les biométries provenant d'un autre
navigateur sont listées comme illisibles sans bloquer la restauration.

---

## 3. Connexion Admin

Cliquer « Retour à l'accueil » puis se connecter avec `admin.test@rhcl.local` / `TestAdmin2026`.

Attendu : redirection vers **`/employes`** (le formulaire d'ajout), nom de l'Admin affiché.

---

## 4. En-tête, sidebar et logo

Sur une page connectée (`/employes`, `/postes`, `/pointage`) :

- En-tête desktop : icône `logo-icon.svg` + texte **« RHConnect Lite »**. **Aucun** champ « Search or type command... », **aucun** badge `⌘ K`.
- En-tête mobile (largeur < 1024 px) : logo clair/sombre avec `alt="RHConnect Lite"`, dimensions 140×26.
- Sidebar : logo `alt="RHConnect Lite"` et des entrées fusionnées :
  - `Employés` → `/employes` (icône utilisateur), reste surlignée sur `/employes/liste` ;
  - `Postes` → `/postes` (icône boîte), reste surlignée sur `/postes/liste` ;
  - `Paramètres` → `/parametres` (icône engrenage, Admin uniquement).
- Aucune occurrence de `TailAdmin` dans l'en-tête ni la sidebar.
- Cliquer sur le logo de la sidebar ou de l'en-tête : la page courante est **actualisée** (même URL), sans retour à l'accueil public.
- Cliquer « Se déconnecter » : une **modale** « Se déconnecter ? » s'ouvre (`role="dialog"`). « Annuler » garde la session ; confirmer redirige vers l'écran de pointage public `/`. Aucune fenêtre native du navigateur.

Contrôle dans la console du navigateur :

```js
const texte = document.body.innerText;
console.log({
  tailAdmin: /TailAdmin|Search or type command|⌘/i.test(texte), // false
  nomExact: texte.includes("RHConnect Lite"),                 // true
  logos: [...document.images]
    .filter(i => i.getAttribute("src")?.includes("/images/logo/"))
    .map(i => i.alt),                                        // que "RHConnect Lite"
});
```

Contrôle des fichiers SVG (à exécuter depuis l'origine locale affichée par Wrangler) :

```js
for (const f of ["logo.svg", "logo-dark.svg", "auth-logo.svg"]) {
  const svg = await (await fetch(`/images/logo/${f}`)).text();
  console.log(f, svg.includes("RHConnect Lite"), /TailAdmin/.test(svg));
}
```

Attendu : `true, false` pour les trois fichiers.

---

## 5. Séparation formulaire / liste

Sur **`/employes`** :

```js
({
  url: location.pathname,
  formulaires: document.querySelectorAll("form").length, // 1
  tableaux: document.querySelectorAll("table").length,    // 0
  actifs: [...document.querySelectorAll(".menu-item-active")].map(a => a.textContent.trim()), // ["Employés"]
})
```

Le titre est « Ajouter un employé » ; aucun tableau d'employés ne figure sous le formulaire.

Cliquer « Voir la liste des employés » → **`/employes/liste`** :

```js
({
  url: location.pathname,
  formulaires: document.querySelectorAll("form").length, // 0
  tableaux: document.querySelectorAll("table").length,    // 1
  actifs: [...document.querySelectorAll(".menu-item-active")].map(a => a.textContent.trim()), // ["Employés"]
})
```

Attendu : message « Aucun employé créé sur ce poste. », bouton « Ajouter un employé » présent en haut de page.
Seule la bonne entrée de la sidebar est surlignée (pas les deux à la fois).

---

## 6. Créer un poste puis un employé

1. `/postes` → créer le poste `Accueil` (vérifier l'absence d'émoji).
2. `/employes` → créer :
   - Nom `Dupont`, prénom `Marie` ;
   - e-mail `marie.dupont@rhcl.local` ;
   - poste `Accueil`.
   Aucun mot de passe ni biométrie n'est demandé à la création.
3. Après création : la carte « Badge de Marie Dupont » affiche le QR PNG et **aucun code d'activation**. Un seul bouton SVG est présent :
   - « Copier l'image du badge » : `ClipboardItem({"image/png"})` si disponible, sinon toast orange invitant au clic droit sur le QR.
   - Aucun message d'erreur ne reste écrit dans la page : seul le toast en haut à droite disparaît après 5 s.
4. Cliquer « Voir la liste des employés » : `Marie Dupont` apparaît avec les badges `Visage` et `Empreinte` grisés, badge `présent`, `Actif`, et le bouton « Gérer la biométrie » actif.

---

## 7. Actions dans la liste dédiée

Sur `/employes/liste` :

| Action | Résultat attendu |
|---|---|
| Cliquer « Modifier » | Popup « Modifier l'employé » : nom, prénom, e-mail, poste et case « Compte actif » pré-remplis ; boutons « Enregistrer les modifications », « Gérer la biométrie » et « Annuler ». |
| Modifier le poste → `Production`, puis enregistrer | **Toast vert** « Employé … mis à jour. », popup fermée, ligne actualisée, aucun texte figé dans la page. |
| Saisir l'e-mail d'un autre employé puis enregistrer | Toast rouge « Un employé avec cette adresse e-mail existe déjà. » ; la popup reste ouverte, aucune donnée modifiée. |
| Cliquer `Actif` | Devient `Désactivé` ; recliquer → `Actif` ; toast vert à chaque changement. |
| Cliquer « Voir les infos » | Modale « Informations du badge » : QR, bouton de copie d'image, statut `Visage` et `Empreinte` (« enregistré » / « non enregistré »). Aucun code d'activation ni bouton de régénération. |
| Cliquer « Gérer la biométrie » | Popup « Enregistrer la biométrie » : deux boutons `Enregistrer le visage` et `Enregistrer l'empreinte`, tous deux actifs au départ. |
| Enregistrer le visage seul | Toast vert, badge `Visage` passe au vert dans la liste, le bouton devient `Remplacer le visage` et `Enregistrer l'empreinte` reste disponible. Le bouton de ligne reste actif. |
| Cliquer `Remplacer le visage` puis `Remplacer le modèle` | Confirmation orange « Un modèle facial est déjà enregistré… » avant la capture ; `Annuler` referme sans rien supprimer. Le remplacement supprime l'ancien modèle chiffré. |
| Enregistrer ensuite l'empreinte | Toast vert « Biométrie complète… », badge `Empreinte` vert, les deux boutons deviennent `Remplacer…`. Le bouton de ligne « Gérer la biométrie » reste actif pour permettre un remplacement ou une réinitialisation. |
| Créer un second employé `Supprimer Test` depuis `/employes`, revenir sur la liste, cliquer `Supprimer` | Icône `TrashBinIcon` visible dans le bouton, modale « Supprimer cet employé ? », ligne supprimée après confirmation, toast vert « Employé … supprimé. » |
| Dans la modale de suppression, appuyer sur `Échap` ou cliquer « Annuler » | Aucune suppression ; le focus est sur « Annuler » à l'ouverture. |
| Recharger la page (F5) | La liste persistée est toujours affichée. |

Contrôle de la modale :

```js
({
  url: location.pathname,                                  // /employes/liste
  dialogues: document.querySelectorAll('[role="dialog"]').length, // 1 quand la modale est ouverte
  focus: document.activeElement?.textContent?.trim(),       // "Annuler"
});
```

---

## 8. Pointage, page Paramètres et modales

Sur `/` (écran d'entrée du service, sans session requise) et sur `/pointage` :

- Quatre boutons flottants avec icônes SVG : `Arrivée` (flèche), `Pause` (pause), `Reprise` (lecture), `Départ` (drapeau). Aucun `🟢 ⏸️ ▶️ 🏁 ⚙️`.
- Bouton en haut à droite **« Paramètres / Administration »** avec icône engrenage, présent sur l'écran d'accueil comme sur la page de pointage.
- Bouton « Scanner le QR » avec icône caméra, sans `📷`.
- Cliquer `Arrivée` : la modale **« Choisir la méthode — Arrivée »** s'ouvre avec trois options : `Scanner le badge QR`, `Empreinte digitale`, `Reconnaissance faciale`. Sans badge, cliquer `Empreinte digitale` doit afficher le toast rouge « aucune correspondance : identifiez-vous d'abord avec votre badge ».
- Choisir `Scanner le badge QR` et présenter le QR de l'employé devant la caméra :
  - **aucune biométrie enregistrée** : toast rouge indiquant que l'Admin doit enrôler l'employé depuis la liste des employés ; aucun formulaire d'enrôlement ni champ de code n'apparaît sur le pointage ;
  - **une seule modalité** : toast orange informatif, puis vérification biométrique réelle obligatoire avant l'écriture du pointage ;
  - **visage ET empreinte** : le badge seul valide le pointage, sans nouvelle capture.
- L'écran de pointage ne contient plus de champ texte `RHCL:…`, de champ `code d'activation`, ni de bouton d'enrôlement biométrique : l'identification se fait uniquement par scan du QR ou biométrie directe.

Cliquer **« Paramètres / Administration »** :

- Une modale `Accès Admin` demande l'e-mail et le mot de passe ; après validation, la session Admin est ouverte et l'URL devient **`/dashboard`**.
- Le tableau de bord affiche des métriques calculées depuis SQLite (0 si aucune donnée) : présents, en pause, retards, ponctualité, activité par jour/mois et méthodes biométriques. Tester les cinq périodes : Aujourd'hui, 7 jours, 1 mois, 6 mois, 1 an.
- La sidebar Admin contient l'entrée « Tableau de bord ».

Depuis la sidebar, ouvrir **`/parametres`** (le gate de la page reste actif) :

- Le gate `Accès Admin` s'affiche dans la page : saisir `admin.test@rhcl.local` / `TestAdmin2026`.
- Sections attendues : « Poste configuré », « Synchronisation Google Sheets », « Agent d'empreinte », « Réinitialisation biométrique », « Sauvegarde locale », « Journal d'audit ».
- « Exporter les pointages (.xlsx) » et « Télécharger la base » portent l'icône de téléchargement, sans `⬇️`. L'export contient uniquement les pointages locaux (Matricule, Employé, Poste, Type, Méthode, Identité, Statut, ID, Synchronisé le) : aucun code client, ni dans le fichier ni dans son nom. Le même bouton existe sur `/pointages`.
- Cliquer « Réinitialiser » sur Marie : modale « Réinitialiser la biométrie », **pas** de `window.confirm`. Annuler d'abord (Échap ou bouton), puis confirmer : les modèles visage/empreinte sont supprimés et la liste affiche à nouveau les deux modalités comme absentes. Aucun nouveau code n'est généré ; le ré-enrôlement se fait depuis la liste des employés.
- Sélectionner un fichier `.db` : modale « Restaurer la sauvegarde », **pas** de `window.confirm`. Annuler d'abord, puis confirmer.

```js
({
  url: location.pathname, // "/parametres", pas "/pointage"
  dialogues: document.querySelectorAll('[role="dialog"]').length, // 1 pendant une confirmation
  retour: !!document.querySelector('a[href="/pointage"]'),
});
```

Contrôle statique, qui ne doit rien renvoyer :

```powershell
Get-ChildItem -Recurse -Path src -Include *.ts,*.tsx | Select-String -Pattern "window.confirm" -SimpleMatch
```

---

## 9. Postes, horaires, notifications et diagnostic

### Postes et horaires (création séparée de la liste)

- Sidebar Admin : une seule entrée **« Postes »** → `/postes`, surlignée aussi sur `/postes/liste`.
- Sur `/postes` : quatre champs `type="time"` pré-remplis **07:30 / 12:00 / 14:00 / 17:30** ; bouton « Voir la liste des postes ».
- Après création d'`Accueil`, toast vert ; le formulaire reste sur la page de création, sans tableau.
- Sur `/postes/liste` : tableau « Postes et horaires configurés » avec les colonnes Libellé, Arrivée,
  Pause, Départ, Employés actifs, Statut et Actions.
- « Modifier » ouvre le libellé et les quatre horaires dans le même formulaire → changer le libellé et
  l'arrivée en `08:00` → toast vert « Poste mis à jour. » et ligne actualisée. « Valeurs par défaut »
  rétablit 07:30 / 12:00–14:00 / 17:30 ; « Annuler » ne modifie rien.
- « Désactiver » / « Activer » basculent le statut ; toast orange à la désactivation, vert à la
  réactivation. Refus (toast rouge) si des employés actifs sont rattachés.
- « Supprimer » ouvre d'abord la modale « Supprimer ce poste ? ». Confirmation -> toast vert et ligne
  supprimée ; refus (toast rouge) si un employé reste rattaché.
- Les bases déjà installées migrent automatiquement au schéma `v5` (visible sur `/diagnostic`).

### Notifications : uniquement les retards

- L'en-tête affiche une **cloche SVG** (`BellIcon`) ; le badge rouge indique le nombre de notifications
  **non lues**, jamais une valeur fixe. Le lien de la cloche mène à `/notifications` pour un Admin.
- Ouvrir la cloche : titre « Notifications de retard ». Aucune donnée de démonstration : ni
  `Terry Franci`, ni `5 min ago`, ni `View All Notifications`, ni photo de profil fictive.
- Pour produire un retard réel : modifier l'horaire d'arrivée du poste `Accueil` à `00:01`, puis
  enregistrer une arrivée avec un employé enrôlé. La notification indique
  `Prénom Nom — retard de X h XX` avec l'heure réelle et l'heure prévue. Une arrivée à l'heure, une
  pause, une reprise ou un départ ne génèrent **aucune** notification.
- Les retards sont **persistés** dans la table SQLite `notifications` (une ligne par pointage). Sur
  `/notifications` (Admin), boutons « Marquer comme lu », « Tout marquer comme lu », « Supprimer »
  et « Vider les notifications », tous avec confirmation pour la suppression et le vidage. Une
  notification supprimée ou vidée ne réapparaît pas au rechargement ; les pointages restent conservés.
- Le menu du compte affiche les **initiales, le nom, l'e-mail et le rôle de la session réelle**
  (`Admin` ou `Employé`) ; plus de `Musharof` ni de `randomuser@pimjo.com`.

### Google Sheet : journal A:H et onglet Synthèse

- Le champ « Nom de l'onglet (feuille) » attend le nom de la **feuille** (`Sheet1`), jamais le nom du
  fichier (`PresenceRH`). Le classeur est identifié par le lien/ID.
- Vérifier `GET /api/config/public` : `mode_test` doit être `false` en production et
  `compte_service` doit afficher l'e-mail du compte de service partagé en Éditeur. Si `mode_test`
  est `true`, tout lot est refusé avec `mode_test_local` : aucun pointage ne doit apparaître comme
  « synchronisé » et aucun ID ne doit être enregistré côté serveur.
- Après une écriture réelle : journal A:H (Horodatage, Poste, Type, Méthode, Identité, Statut,
  ID, Synchronisé le) **et** onglet `Synthèse` (Date, Employé, Département, Arrivée, Début Pause,
  Fin Pause, Départ, Statut, Retard Arrivée, Retard Pause, Pause Courte, Départ Anticipé,
  Total Retard, Heures travaillées, Matricule, Méthodes). La ligne d'en-tête de `Sheet1` est
  verte et celle de `Synthèse` bleue, toutes deux en gras. Une seule ligne par employé et par jour ;
  les colonnes Statut et retards sont en rouge dès que le total est supérieur à zéro.

### Diagnostic sans impasse

- Ouvrir `/diagnostic` depuis la sidebar : l'en-tête et la sidebar sont présents, ainsi qu'un bouton
  « Retour au pointage ».
- Cliquer « Simuler 15 jours sans Sheets » : la carte « Diagnostic — poste bloqué » remplace l'ancien
  écran plein. Elle contient le cadenas SVG, « Réessayer la vérification »,
  « Réinitialiser la simulation Sheets » et le lien « Retour au pointage ».
- Cliquer « Réinitialiser la simulation Sheets » : la page redevient normale ; aucun rechargement
  manuel ni bricolage de base n'est nécessaire.

---

## 10. Contrôle global « zéro sticker »

À exécuter sur chaque écran principal (`/configurer`, `/employes`, `/employes/liste`, `/pointage`, `/parametres`) :

```js
const sticker = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;
const coupables = [...document.querySelectorAll("*")].flatMap(el =>
  [...el.childNodes]
    .filter(n => n.nodeType === Node.TEXT_NODE && sticker.test(n.textContent))
    .map(n => ({ balise: el.tagName, texte: n.textContent.trim() })),
);
console.table(coupables); // tableau vide attendu
```

Vérification équivalente sur les sources et le build :

```powershell
Get-ChildItem -Recurse -Path src -Filter *.tsx | Select-String -Pattern "🟢","⏸️","▶️","🏁","⚙️","🔒","⬇️","📷","👤","🖐️","⚠️" -SimpleMatch
Select-String -Path dist\index.html,dist\manifest.webmanifest,dist\sw.js -Pattern "TailAdmin","RHconnect","⌘" -SimpleMatch
```

Attendu : **aucune** correspondance.

---

## 11. (Optionnel) Écran bloqué avec cadenas

Uniquement si vous voulez contrôler visuellement l'écran de blocage global (`GardePoste`) :

- Se connecter en Admin, ouvrir `/diagnostic`, cliquer « Simuler 15 jours sans Sheets ».
- L'écran de blocage doit afficher l'icône `LockIcon` dans un disque rouge, sans `🔒`.
- Le déblocage passe par une écriture Sheets réussie ou la réinitialisation de la simulation depuis `/diagnostic` : ne pas bricoler la base à la main.

---

## 12. Nettoyage

1. Avant l'option 11, dans `/diagnostic` : « Effacer les données de test » (vidage de la base locale).
2. Arrêter `wrangler dev` avec `Ctrl+C`.
3. Pour repartir d'une D1 locale vierge, supprimer le dossier `.wrangler/` (ignoré par Git) puis relancer `npm run cloudflare:dev`.
4. Rouvrir `/configurer` en fenêtre privée : le wizard réapparaît, aucune donnée résiduelle.

> Aucun code client, code d'activation ou clé de licence n'est utilisé : il n'y a plus de fichier de licence à conserver.

---

## 13. Checklist finale

| # | Contrôle | Attendu | OK |
|---|---|---|---|
| 1 | Build / lint | OK, 0 erreur lint | ☐ |
| 2 | `npm run cloudflare:dev` | Wrangler et D1 locale prêts, aucun code de test | ☐ |
| 3 | Wizard : stepper, compte de service, succès | Icônes SVG, pas de `✓`/`⚠️` | ☐ |
| 4 | Header desktop/mobile | `RHConnect Lite`, ni recherche ni `⌘ K` | ☐ |
| 5 | Sidebar | Entrées `Employés` et `Postes` fusionnées, `Paramètres` juste au-dessus de la déconnexion, logo qui actualise la page | ☐ |
| 6 | SVG logo clair/sombre/auth | Wordmark `RHConnect Lite`, pas de TailAdmin | ☐ |
| 7 | `/employes` | 1 formulaire, 0 tableau | ☐ |
| 8 | `/employes/liste` | 0 formulaire, 1 tableau, 1 seul item actif | ☐ |
| 9 | Création + badge | QR seul, aucun code d'activation, bouton « Copier l'image » | ☐ |
| 10 | Liste employés : infos, biométrie, modification, suppression | Popup visage/empreinte avec remplacement après confirmation, bouton de ligne toujours actif | ☐ |
| 11 | Accueil public + pointage + `/parametres` | 4 boutons, 3 méthodes, badge seul seulement si visage ET empreinte, aucun enrôlement ni code au pointage, gate Admin | ☐ |
| 11 bis | Tableau de bord `/dashboard` | Métriques SQLite réelles, 5 périodes, graphiques, aucun mock | ☐ |
| 12 | Modales (suppression, déconnexion, enrôlement biométrique, restauration) | `role="dialog"`, Échap/Annuler, aucun `window.confirm` | ☐ |
| 13 | Regex « zéro sticker » sur les écrans | Tableau vide | ☐ |
| 14 | `/postes` et `/postes/liste` | Création seule avec 07:30 / 12:00–14:00 / 17:30 ; liste, libellé + horaires, Activer/Désactiver, Supprimer (modale) | ☐ |
| 15 | Notifications | `/notifications` Admin : lire, tout lire, supprimer, vider ; retards persistés réels, aucun mock | ☐ |
| 16 | Diagnostic | Header/sidebar présents, lien retour, réinitialisation de la simulation | ☐ |
| 17 | Nettoyage local | D1 locale vierge et wizard au prochain lancement | ☐ |
