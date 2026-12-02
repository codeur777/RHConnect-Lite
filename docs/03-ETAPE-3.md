> ⚠️ Document historique : le code client et la licence Ed25519 ont été supprimés. Se référer à [00-REFONTE-SANS-CODE.md](./00-REFONTE-SANS-CODE.md).
>
> Depuis la refonte biométrie, le code d'activation a été retiré et l'enrôlement se fait côté Admin (liste des employés). Les mentions ci-dessous sont conservées comme historique.

# Étape 3 — Administration : connexion, postes, employés et badges QR

**Statut** : implémentée et validée le 26 novembre 2026.
**Périmètre** : uniquement `RHConnect Lite/`. Aucune modification de `presence-test` ni de `presence-saas`.

---

## 1. Deux profils, un seul Admin

| Profil | Créé par | Droits |
|---|---|---|
| **Admin** (= Superadmin, une seule personne) | Wizard d'installation (`/configurer`) | Pointage, employés, postes, pointages, diagnostic |
| **Employé** | Admin, depuis `/employes` | Uniquement `/pointage` |

Il n'existe **aucun** créateur d'Admin secondaire, ni de rôle « éditeur ». Le champ SQL est
contraint à `role IN ('admin', 'employe')`. Les droits sont relus depuis SQLite à chaque ouverture
de session (`chargerUtilisateur()`), jamais déduits du `sessionStorage`.

---

## 2. Connexion locale

`src/lib/auth.ts` :

- mot de passe haché **PBKDF2-SHA256 / 310 000 itérations**, sel aléatoire 16 octets ;
- `connecter(email, password)` vérifie le hash, ouvre une session dans `sessionStorage` ;
- **5 échecs → verrouillage de 15 minutes**, compteur conservé dans `sessionStorage` ;
- `resteVerrouille()` expose le délai restant, rafraîchi toutes les 15 secondes dans l'écran ;
- `validerMotDePasse()` impose 12 caractères minimum, minuscule, majuscule et chiffre.

`src/context/SessionContext.tsx` fournit `utilisateur`, `pret`, `connecter`, `deconnecter`,
`actualiser`. Il est branché dans `src/main.tsx` autour de `<App />`.

`src/pages/AuthPages/Connexion.tsx` : formulaire email/mot de passe, messages d'erreur en français,
redirection vers `/employes` (Admin) ou `/pointage` (Employé).

---

## 3. Gardes de routes et blocage global

`src/components/common/RequireRole.tsx` :

- **`GardePoste`** (autour de toutes les routes sauf `/configurer`) : poste non installé → wizard ;
  licence absente/suspendue/expirée ou plus de 14 jours sans Sheets → `EcranBlocage`, **y compris
  sur `/connexion`** ;
- **`RequireRole`** : sans session → `/connexion` ; rôle incorrect → page autorisée du profil.

`src/App.tsx` : `/configurer` reste hors garde ; `/diagnostic` est Admin uniquement ; les pages
métier sont dans `AppLayout`. `/pointage` est accessible aux deux profils.

`src/layout/AppSidebar.tsx` : navigation réduite aux pages autorisées, widget et liens de démo du
template supprimés, bouton « Se déconnecter » ajouté. Un employé ne voit que « Pointage ».

---

## 4. Postes et employés

`src/lib/employes.ts` :

- `listerPostes()`, `creerPoste(libelle, horaires)`, `modifierHorairesPoste()`,
  `desactiverPoste()` / `activerPoste()`, `supprimerPoste()` (refus si un employé reste rattaché) ;
- chaque poste porte ses horaires (`heure_arrivee`, `debut_pause`, `fin_pause`,
  `heure_depart`) avec pour valeurs par défaut **07:30 / 12:00–14:00 / 17:30**.
  Ces horaires servent à détecter les retards (voir `src/lib/notifications.ts`) ;
- `listerEmployes()`, `modifierEmploye()` (activation + poste), `supprimerEmploye()` (**refus si
  l'employé possède des pointages**) ; plus de régénération de code d'activation ;
- `creerEmploye()` exécute une **seule transaction SQLite** : utilisateur `role='employe'`, badge,
  journal. Adresse e-mail unique, aucun mot de passe employé, biométrie facultative à la création,
  matricule facultatif dans le schéma ;
- `listerPointages()` : 100 derniers pointages locaux (lecture Admin).

Pages : `src/pages/Administration/Postes.tsx` (création seule, `/postes`),
`ListePostes.tsx` (liste, horaires, activation/désactivation, suppression, `/postes/liste`),
`Employes.tsx` (ajout + remise du badge), `ListeEmployes.tsx` (gestion + « Voir les infos »),
`Pointages.tsx`. Le schéma local passe en version `3` : les colonnes d'horaires sont ajoutées aux
bases déjà installées sans perte de données. Le cache du service worker passe en `v7`.

### Badge QR

- jeton aléatoire **32 octets** (`crypto.getRandomValues`) ;
- charge `RHCL:<jeton>` encodée en QR par `qrcode` (`src/lib/qr.ts`) ;
- **seul `sha256(jeton)` est stocké** dans `badges.jeton_hash` ; la charge QR reste dans
  `badges.payload_qr` pour réimpression ;
- `statut_biometrie = 'non_enrole'` à la création ; aucun code d'activation n'est généré ;
- la carte de remise (`BadgeCarte.tsx`) ne propose plus qu'un bouton : copier l'image PNG du badge
  (`ClipboardItem`) avec repli toast orange si le navigateur le refuse ;
- « Voir les infos » (`BadgeInfosDialog.tsx`) permet de consulter le badge et le statut
  visage/empreinte. Aucun code n'est affiché ni régénéré ; l'enrôlement se fait depuis la liste des
  employés avec « Enregistrer la biométrie » ;
- tous les retours d'action passent par `ToastProvider` (`src/context/toast.ts`) : vert = succès,
  orange = attention, rouge = erreur, animés depuis le bord droit en haut de l'écran.

### Écran d'entrée et enrôlement (flux complet)

- `/` est l'écran posé à l'entrée du service : quatre boutons (`Arrivée`, `Pause`, `Reprise`,
  `Départ`) accessibles sans session, plus un cinquième bouton **« Paramètres / Administration »**
  en haut à droite. Sans configuration, `GardePoste` affiche automatiquement le wizard.
- Cliquer sur une action ouvre les trois méthodes : badge, empreinte, visage. Sans badge préalable,
  empreinte et visage répondent « aucune correspondance ».
- Le premier passage **doit** utiliser le badge QR. Aucun enrôlement n'est proposé sur l'écran de
  pointage : si l'employé n'a aucune biométrie, un message invite l'Admin à l'enrôler depuis la liste
  des employés.
- L'Admin enrôle le visage et/ou l'empreinte avec « Enregistrer la biométrie » : la popup grise une
  modalité déjà enregistrée et le bouton de ligne se grise quand les deux sont complètes.
- Les passages suivants utilisent directement la biométrie enregistrée. Si une seule modalité est
  présente, la vérification correspondante reste obligatoire ; le badge seul n'est accepté que si le
  visage **et** l'empreinte sont enregistrés.
- Le bouton « Paramètres / Administration » vérifie l'e-mail **et** le mot de passe Admin via
  `ParametresGate`, ouvre la session Admin puis atterrit sur `/dashboard`.
- `/dashboard` (`src/lib/metriques.ts`, `src/pages/Administration/TableauBord.tsx`) calcule les
  métriques depuis la table `pointages` : présents/en pause/partis du jour, retards, ponctualité,
  répartition des méthodes et activité par jour ou par mois. Le sélecteur propose Aujourd'hui,
  7 jours, 1 mois, 6 mois et 1 an. Aucune donnée factice n'est affichée.

---

## 5. Validation effectuée dans le navigateur

| Scénario | Résultat |
|---|---|
| `/` sans configuration | Affichage automatique du wizard `/configurer` |
| `/` après configuration et sans session | Écran d'accueil : 4 boutons de pointage + bouton « Paramètres / Administration » |
| Clic `Arrivée` puis `Empreinte` sans badge | Toast rouge « aucune correspondance » |
| Gate Admin : 1 mot de passe erroné | « 4 tentative(s) restante(s) » |
| Gate Admin : identifiants valides | Session Admin ouverte, atterrissage sur `/dashboard` |
| Création du poste « Accueil » | Poste actif, 0 employé, toast vert |
| Création de Marie Dupont (email + poste) | Employé créé, `non_enrole`, badge présent, QR PNG 280×280 valide, aucun code d'activation, bouton « Copier l'image » |
| « Voir les infos » puis « Enregistrer la biométrie » | Modale de statut, popup visage/empreinte, boutons grisés si la modalité est déjà enregistrée |
| `/postes/liste` : désactiver/activer/supprimer | Statut mis à jour, modale de suppression, refus toast rouge si employé rattaché |
| Déconnexion Admin puis connexion Employé | Redirection `/pointage`, navigation limitée à « Pointage » |
| Employé vers `/employes`, `/postes`, `/diagnostic` | Redirection systématique vers `/pointage` |
| Simulation 15 jours sans Sheets puis `/employes` et `/connexion` | `EcranBlocage` · `sheets_obsolete` sur les deux routes |
| 5 échecs de connexion | « Compte verrouillé pendant 15 minutes. », bouton désactivé, compteur = 5 |
| Rechargement après nettoyage | Wizard affiché à nouveau, aucune donnée résiduelle |

Après validation : base locale vidée via le worker (`vider`), serveurs de test arrêtés. Aucun code
d'activation ni entrée de registre ne reste à nettoyer.

`npm run build` et `npm run lint` : OK (0 erreur ; 2 avertissements `react-refresh` hérités du
template).

---

## 6. Limites restantes

- Le QR a été généré et vérifié comme image PNG valide ; **aucun lecteur de badge physique** n'a
  été branché dans cet environnement (lecture prévue à l'étape 4).
- L'enrôlement biométrique (visage / empreinte USB) se fait désormais côté Admin, depuis la liste des
  employés ; aucun code d'activation n'est utilisé.
- Les pointages ne sont pas encore produits : la table `pointages` est vide et la colonne Admin
  « Pointages » affiche l'état vide.
- Test avec un vrai Google Sheet client toujours en attente (aucun classeur fourni).
