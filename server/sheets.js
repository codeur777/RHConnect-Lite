/**
 * Proxy Google Sheets : toutes les écritures sont faites côté serveur avec un
 * compte de service. La clé JSON n'est jamais envoyée au navigateur.
 *
 * Deux onglets sont alimentés :
 *   - l'onglet configuré : journal A:M, une ligne par pointage (poste, site et signature masquée) ;
 *   - l'onglet « Synthèse » : une ligne par employé et par jour, avec les heures,
 *     les différents retards, le total et les heures travaillées. Les colonnes
 *     en retard reçoivent un fond rouge.
 *
 * Mode de test local : RHCL_SHEETS_TEST=1 (jamais en production) n'écrit rien dans
 * Google. Il ne doit jamais être signalé comme « synchronisé » au navigateur.
 */

import {
  COLONNE_MASQUEE_JOURNAL,
  COLONNES,
  COLONNES_SYNTHESE,
  COLONNES_SYNTHESE_ENSEIGNANT,
  COLONNE_SIGNATURE_ENSEIGNANT,
  NOM_SYNTHESE,
  NOM_SYNTHESE_EMPLOYE,
  NOM_SYNTHESE_ENSEIGNANT,
  NOM_SYNTHESE_LEGACY,
  appliquerPointageEnseignant,
  cleSynthese,
  construireLigneSynthese,
  creerEtatSyntheseEnseignant,
  estPointageFlexible,
  migrerLigneSynthese,
  normaliserHeure,
  pointagesDepuisJournal,
  sansFormule,
} from "./sheets-core.js";

/* Les règles pures sont partagées avec le Worker Cloudflare : une seule
   définition des colonnes et des calculs de synthèse. */
export {
  COLONNE_MASQUEE_JOURNAL,
  COLONNES,
  COLONNES_SYNTHESE,
  COLONNES_SYNTHESE_ENSEIGNANT,
  COLONNE_SIGNATURE_ENSEIGNANT,
  NOM_SYNTHESE,
  NOM_SYNTHESE_EMPLOYE,
  NOM_SYNTHESE_ENSEIGNANT,
  NOM_SYNTHESE_LEGACY,
  appliquerPointageEnseignant,
  cleSynthese,
  construireLigneSynthese,
  creerEtatSyntheseEnseignant,
  estPointageFlexible,
  migrerLigneSynthese,
  normaliserHeure,
  pointagesDepuisJournal,
  sansFormule,
};

const DOSSIER_DONNEES = join(dirname(fileURLToPath(import.meta.url)), "data");
const DOSSIER_COMPTES = join(DOSSIER_DONNEES, "comptes-service");
const CLE_LEGACY = process.env.GOOGLE_SERVICE_ACCOUNT_KEY || join(DOSSIER_DONNEES, "google-service-account.json");
const PORTEE = "https://www.googleapis.com/auth/spreadsheets";
const API_SHEETS = "https://sheets.googleapis.com/v4/spreadsheets";

/** Fond orange des pointages badge en attente de validation Admin. */
const COULEUR_A_VALIDER = { red: 1, green: 0.753, blue: 0 };
/** Fond initial : blanc, appliqué après validation d'un pointage. */
const COULEUR_NORMALE = { red: 1, green: 1, blue: 1 };

export function modeTestLocal() {
  return process.env.RHCL_SHEETS_TEST === "1";
}

function emailDeLaCle(chemin) {
  try {
    const email = JSON.parse(readFileSync(chemin, "utf8").replace(/^\uFEFF/, "")).client_email;
    return typeof email === "string" && email.includes("@") ? email : null;
  } catch {
    return null;
  }
}

/**
 * Toutes les clés de comptes de service présentes sur le serveur. La clé
 * historique `google-service-account.json` reste acceptée, sans doublon.
 */
export function listerComptesService() {
  const comptes = [];
  if (existsSync(DOSSIER_COMPTES)) {
    for (const nom of readdirSync(DOSSIER_COMPTES).sort()) {
      if (!nom.endsWith(".json")) continue;
      const chemin = join(DOSSIER_COMPTES, nom);
      const email = emailDeLaCle(chemin);
      if (email) comptes.push({ fichier: chemin, nom, email });
    }
  }
  if (existsSync(CLE_LEGACY)) {
    const email = emailDeLaCle(CLE_LEGACY);
    if (email && !comptes.some(compte => compte.email === email)) {
      comptes.push({ fichier: CLE_LEGACY, nom: "google-service-account.json", email });
    }
  }
  return comptes;
}

/** Identifiant Google Sheet valide : évite de créer des affectations parasites. */
function identifiantValide(spreadsheetId) {
  return typeof spreadsheetId === "string" && /^[A-Za-z0-9_-]{10,150}$/.test(spreadsheetId);
}

/** Adresse affichée avant qu'un classeur soit connu (information non secrète). */
export function compteServiceParDefaut() {
  if (modeTestLocal()) return "test-local";
  return listerComptesService()[0]?.email || "non_configure";
}

/** Adresse à partager en Éditeur pour CE classeur (information non secrète). */
export function compteServicePour(spreadsheetId) {
  if (modeTestLocal()) return "test-local";
  if (!identifiantValide(spreadsheetId)) return "non_configure";
  return attribuerCompte(spreadsheetId, listerComptesService())?.email || "non_configure";
}

const authentifications = new Map();

/** Client Google correspondant au compte de service attribué à ce classeur. */
async function obtenirClient(spreadsheetId) {
  const comptes = listerComptesService();
  let affectation = identifiantValide(spreadsheetId) ? lireAffectationCompte(spreadsheetId) : null;
  if (!affectation && identifiantValide(spreadsheetId)) {
    attribuerCompte(spreadsheetId, comptes);
    affectation = lireAffectationCompte(spreadsheetId);
  }
  if (!affectation) {
    throw new Error(
      "Aucun compte de service disponible : déposer les clés JSON dans server/data/comptes-service/ " +
        "(ou server/data/google-service-account.json).",
    );
  }
  const compte = comptes.find(element => element.fichier === affectation.fichier);
  if (!compte) {
    throw new Error(`La clé du compte de service ${affectation.email} est introuvable sur le serveur.`);
  }
  if (!authentifications.has(affectation.fichier)) {
    authentifications.set(
      affectation.fichier,
      new GoogleAuth({ keyFile: affectation.fichier, scopes: [PORTEE] }),
    );
  }
  return { client: await authentifications.get(affectation.fichier).getClient(), email: affectation.email };
}

function urlClasseur(id) {
  return `${API_SHEETS}/${encodeURIComponent(id)}`;
}

function urlOnglet(id, titre) {
  return `${urlClasseur(id)}/values/${encodeURIComponent(titre)}`;
}

async function obtenirOnglet(client, spreadsheetId, sheetName) {
  const reponse = await client.request({
    url: `${urlClasseur(spreadsheetId)}?fields=sheets.properties.sheetId,sheets.properties.title`,
    method: "GET",
  });
  const onglets = reponse.data?.sheets || [];
  const onglet = onglets.find(item => item.properties?.title === sheetName);
  if (!onglet) {
    throw new Error(`Onglet « ${sheetName} » introuvable dans le classeur.`);
  }
  return Number(onglet.properties.sheetId);
}

/**
 * Garantit la présence de la ligne d'en-tête A:K (J:K masquées). Si l'onglet
 * contient déjà des pointages sans en-tête, une ligne est insérée en haut pour
 * ne rien écraser ; les données existantes sont conservées et décalées.
 */
async function assurerEntetes(client, spreadsheetId, sheetName, sheetId) {
  const lecture = await client.request({
    url: `${urlOnglet(spreadsheetId, sheetName)}!A1:K1`,
    method: "GET",
  });
  const premiere = lecture.data?.values?.[0] || [];
  const enteteComplet = COLONNES.every(
    (colonne, index) => String(premiere[index] ?? "").trim() === colonne,
  );

  if (!enteteComplet) {
    const enteteConnu = String(premiere[0] ?? "").trim() === COLONNES[0];
    const contientDonnees = premiere.some(valeur => String(valeur ?? "").trim() !== "");
    if (!enteteConnu && contientDonnees) {
      await client.request({
        url: `${urlClasseur(spreadsheetId)}:batchUpdate`,
        method: "POST",
        data: {
          requests: [
            {
              insertDimension: {
                range: { sheetId, dimension: "ROWS", startIndex: 0, endIndex: 1 },
                inheritFromBefore: false,
              },
            },
          ],
        },
      });
    }

    await client.request({
      url: `${urlOnglet(spreadsheetId, sheetName)}!A1:K1`,
      method: "PUT",
      params: { valueInputOption: "RAW" },
      data: { values: [COLONNES] },
    });
  }

  /* Couleur verte sur l'en-tête + masquage des colonnes techniques J:K. */
  await client.request({
    url: `${urlClasseur(spreadsheetId)}:batchUpdate`,
    method: "POST",
    data: {
      requests: [
        {
          repeatCell: {
            range: { sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: COLONNES.length },
            cell: {
              userEnteredFormat: {
                backgroundColor: { red: 0.773, green: 0.878, blue: 0.706 },
                textFormat: { bold: true, foregroundColor: { red: 0.11, green: 0.31, blue: 0.11 } },
              },
            },
            fields: "userEnteredFormat(backgroundColor,textFormat)",
          },
        },
        {
          updateDimensionProperties: {
            range: { sheetId, dimension: "COLUMNS", startIndex: COLONNE_MASQUEE_JOURNAL, endIndex: COLONNES.length },
            properties: { hiddenByUser: true },
            fields: "hiddenByUser",
          },
        },
      ],
    },
  });
}

/**
 * Écrit puis supprime une ligne d'essai pour prouver que le classeur est
 * accessible en écriture avec le compte de service.
 */
export async function testerClasseur({ spreadsheetId, sheetName }) {
  if (!spreadsheetId || !sheetName) throw new Error("Identifiant du classeur et nom d'onglet requis.");

  if (modeTestLocal()) {
    journaliser("sheets_test_local", spreadsheetId, sheetName);
    return { ok: true, mode: "test-local", ligne_test: 1, compte_service: "test-local" };
  }

  const { client, email } = await obtenirClient(spreadsheetId);
  const sheetId = await obtenirOnglet(client, spreadsheetId, sheetName);
  await assurerEntetes(client, spreadsheetId, sheetName, sheetId);

  const maintenant = new Date().toISOString();
  const ajout = await client.request({
    url: `${urlOnglet(spreadsheetId, sheetName)}!A:K:append`,
    method: "POST",
    params: { valueInputOption: "USER_ENTERED", insertDataOption: "INSERT_ROWS" },
    data: {
      values: [
        [
          sansFormule(maintenant),
          "INSTALLATION",
          "TEST",
          "installation",
          "Ligne d'essai RHConnect Lite",
          "a_supprimer",
          "TEST-INSTALLATION",
          sansFormule(maintenant),
          "",
          "",
          "",
        ],
      ],
    },
  });

  const range = ajout.data?.updates?.updatedRange || "";
  const correspondance = range.match(/!A(\d+)/);
  if (!correspondance) throw new Error("Impossible de localiser la ligne d'essai écrite.");
  const ligne = Number(correspondance[1]);

  await client.request({
    url: `${urlClasseur(spreadsheetId)}:batchUpdate`,
    method: "POST",
    data: {
      requests: [
        {
          deleteDimension: {
            range: { sheetId, dimension: "ROWS", startIndex: ligne - 1, endIndex: ligne },
          },
        },
      ],
    },
  });

  journaliser("sheets_test_ok", spreadsheetId, `${sheetName} · ligne ${ligne} supprimée · ${email}`);
  return { ok: true, mode: "google", ligne_test: ligne, compte_service: email };
}

/**
 * Alimente l'onglet "Synthèse Employé" : une ligne par employé standard et par jour.
 */
async function ecrireSyntheseEmploye(client, spreadsheetId, pointages) {
  if (!pointages.length) return { ok: true, lignes: 0, en_retard: 0 };
  const metadonnees = await client.request({ url: `${urlClasseur(spreadsheetId)}?fields=sheets.properties.sheetId,sheets.properties.title,sheets.basicFilter`, method: "GET" });
  const feuilles = metadonnees.data?.sheets || [];
  let onglet = feuilles.find(item => item.properties?.title === NOM_SYNTHESE_EMPLOYE);
  const legacy = feuilles.find(item => item.properties?.title === NOM_SYNTHESE_LEGACY);
  const misesEnPage = [];
  if (!onglet && legacy) {
    const legacyId = Number(legacy.properties?.sheetId);
    if (Number.isFinite(legacyId)) {
      await client.request({ url: `${urlClasseur(spreadsheetId)}:batchUpdate`, method: "POST", data: { requests: [{ updateSheetProperties: { properties: { sheetId: legacyId, title: NOM_SYNTHESE_EMPLOYE }, fields: "title" } }] } });
      onglet = { ...legacy, properties: { ...legacy.properties, title: NOM_SYNTHESE_EMPLOYE } };
    }
  }
  if (!onglet) {
    const creation = await client.request({ url: `${urlClasseur(spreadsheetId)}:batchUpdate`, method: "POST", data: { requests: [{ addSheet: { properties: { title: NOM_SYNTHESE_EMPLOYE } } }] } });
    onglet = creation.data?.replies?.[0]?.addSheet?.properties;
    if (!onglet) throw new Error("Impossible de créer l'onglet \"Synthèse Employé\".");
  }
  const sheetId = Number(onglet.properties?.sheetId ?? onglet.sheetId);
  if (!Number.isFinite(sheetId)) throw new Error("Identifiant de l'onglet \"Synthèse Employé\" introuvable.");
  misesEnPage.push({ updateSheetProperties: { properties: { sheetId, gridProperties: { frozenRowCount: 1 } }, fields: "gridProperties.frozenRowCount" } });
  await client.request({ url: `${urlOnglet(spreadsheetId, NOM_SYNTHESE_EMPLOYE)}!A1:Q1`, method: "PUT", params: { valueInputOption: "RAW" }, data: { values: [COLONNES_SYNTHESE] } });
  misesEnPage.push({ repeatCell: { range: { sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 17 }, cell: { userEnteredFormat: { backgroundColor: { red: 0.12, green: 0.24, blue: 0.45 }, textFormat: { bold: true, foregroundColor: { red: 1, green: 1, blue: 1 } } } }, fields: "userEnteredFormat(backgroundColor,textFormat)" } });
  if (!onglet.basicFilter) misesEnPage.push({ setBasicFilter: { filter: { range: { sheetId, startRowIndex: 0, startColumnIndex: 0, endColumnIndex: COLONNES_SYNTHESE.length } } } });
  const lecture = await client.request({ url: `${urlOnglet(spreadsheetId, NOM_SYNTHESE_EMPLOYE)}!A2:Q5000`, method: "GET" });
  const parCle = new Map();
  (lecture.data?.values || []).forEach((valeurs, index) => { const ligne = migrerLigneSynthese(valeurs); const cle = `${ligne[0] || ""}|${ligne[14] || ""}`; if (cle !== "|") parCle.set(cle, { numero: index + 2, valeurs: ligne }); });
  const modifiees = new Map();
  for (const pointage of pointages) { const cle = cleSynthese(pointage); const precedente = modifiees.get(cle) || parCle.get(cle); modifiees.set(cle, { numero: precedente?.numero ?? null, valeurs: construireLigneSynthese(pointage, precedente?.valeurs || []) }); }
  const aAjouter = []; const aModifier = []; const cellulesRouge = []; let prochaineLigne = (lecture.data?.values || []).length + 2; let enRetard = 0;
  const marquerRouge = (ligne, index) => { cellulesRouge.push({ repeatCell: { range: { sheetId, startRowIndex: ligne - 1, endRowIndex: ligne, startColumnIndex: index, endColumnIndex: index + 1 }, cell: { userEnteredFormat: { backgroundColor: { red: 1, green: 0.82, blue: 0.82 }, textFormat: { bold: true, foregroundColor: { red: 0.6, green: 0, blue: 0 } } } }, fields: "userEnteredFormat(backgroundColor,textFormat)" } }); };
  for (const { numero, valeurs } of modifiees.values()) {
    const ligne = numero ?? prochaineLigne++;
    if (numero) aModifier.push({ range: `${NOM_SYNTHESE_EMPLOYE}!A${ligne}:Q${ligne}`, values: [valeurs] }); else aAjouter.push(valeurs);
    misesEnPage.push({ repeatCell: { range: { sheetId, startRowIndex: ligne - 1, endRowIndex: ligne, startColumnIndex: 3, endColumnIndex: 13 }, cell: { userEnteredFormat: { backgroundColor: { red: 1, green: 1, blue: 1 } } }, fields: "userEnteredFormat.backgroundColor" } });
    const total = Number(valeurs[12]) || 0;
    if (total > 0) { enRetard += 1; const colonnes = [7, 12, ...[8, 9, 10, 11].filter(index => (Number(valeurs[index]) || 0) > 0)].filter((index, position, liste) => liste.indexOf(index) === position); for (const index of colonnes) marquerRouge(ligne, index); }
  }
  if (aAjouter.length) await client.request({ url: `${urlOnglet(spreadsheetId, NOM_SYNTHESE_EMPLOYE)}!A:Q:append`, method: "POST", params: { valueInputOption: "USER_ENTERED", insertDataOption: "INSERT_ROWS" }, data: { values: aAjouter } });
  if (aModifier.length) await client.request({ url: `${urlClasseur(spreadsheetId)}/values:batchUpdate`, method: "POST", params: { valueInputOption: "USER_ENTERED" }, data: { valueInputOption: "USER_ENTERED", data: aModifier } });
  const requetes = [...misesEnPage, ...cellulesRouge];
  if (requetes.length) await client.request({ url: `${urlClasseur(spreadsheetId)}:batchUpdate`, method: "POST", data: { requests: requetes } });
  return { ok: true, lignes: modifiees.size, en_retard: enRetard };
}

/**
 * Reconstruit intégralement « Synthèse Enseignant » à partir du journal signé
 * A:M de l'onglet source : chaque pointage porte son ID, son horodatage exact,
 * son mode et son état de validation. Le résultat ne dépend jamais de l'ordre
 * des lots reçus ni des lignes corrompues précédemment écrites.
 * Les colonnes K:N de la synthèse conservent la signature (ID + horodatages)
 * de chaque paire, masquées dans l'interface.
 */
async function ecrireSyntheseEnseignant(client, spreadsheetId, sheetName, pointages) {
  const nbCols = COLONNES_SYNTHESE_ENSEIGNANT.length;
  const derniereColonne = String.fromCharCode(64 + nbCols);
  const urlSynth = urlOnglet(spreadsheetId, NOM_SYNTHESE_ENSEIGNANT);

  const journal = await client.request({
    url: `${urlOnglet(spreadsheetId, sheetName)}!A2:${String.fromCharCode(64 + COLONNES.length)}5000`,
    method: "GET",
  });
  const lignesJournal = (journal.data?.values || []).map(valeurs =>
    Array.from({ length: COLONNES.length }, (_, i) => valeurs[i] ?? ""),
  );
  const postesFlexibles = new Set();
  for (const valeurs of lignesJournal) {
    if (String(valeurs[9] || "").trim() === "flexible" && String(valeurs[1] || "").trim()) {
      postesFlexibles.add(String(valeurs[1]).trim());
    }
  }
  for (const pointage of pointages) {
    if (estPointageFlexible(pointage) && pointage.poste) {
      postesFlexibles.add(String(pointage.poste).trim());
    }
  }
  const pointagesChrono = pointagesDepuisJournal(lignesJournal, postesFlexibles);
  const etat = creerEtatSyntheseEnseignant([]);
  for (const pointage of pointagesChrono) appliquerPointageEnseignant(etat, pointage);
  const toutesLignes = etat.lignes.map(ligne => ligne.valeurs.map(sansFormule));

  const metadonnees = await client.request({
    url: `${urlClasseur(spreadsheetId)}?fields=sheets.properties.sheetId,sheets.properties.title,sheets.basicFilter,sheets.merges`,
    method: "GET",
  });
  let onglet = (metadonnees.data?.sheets || []).find(item => item.properties?.title === NOM_SYNTHESE_ENSEIGNANT);
  if (!onglet) {
    const creation = await client.request({
      url: `${urlClasseur(spreadsheetId)}:batchUpdate`,
      method: "POST",
      data: { requests: [{ addSheet: { properties: { title: NOM_SYNTHESE_ENSEIGNANT } } }] },
    });
    onglet = creation.data?.replies?.[0]?.addSheet?.properties;
    if (!onglet) throw new Error("Impossible de créer l'onglet \"Synthèse Enseignant\".");
  }
  const sheetId = Number(onglet.properties?.sheetId ?? onglet.sheetId);
  if (!Number.isFinite(sheetId)) throw new Error("Identifiant de l'onglet \"Synthèse Enseignant\" introuvable.");

  const lecture = await client.request({ url: `${urlSynth}!A2:${derniereColonne}5000`, method: "GET" });
  const ancienDernier = (lecture.data?.values || []).length + 1;

  /* Dissoudre les fusions existantes avant de réécrire les lignes (cosmétique). */
  try {
    const preparation = (onglet.merges || onglet.mergedCells || []).map(range => ({ unmergeCells: { range } }));
    if (preparation.length) {
      await client.request({ url: `${urlClasseur(spreadsheetId)}:batchUpdate`, method: "POST", data: { requests: preparation } });
    }
  } catch (erreur) {
    journaliser("synthese_enseignant_unmerge_echec", spreadsheetId, String(erreur.message || erreur));
  }

  await client.request({
    url: `${urlSynth}!A1:${derniereColonne}1`,
    method: "PUT",
    params: { valueInputOption: "RAW" },
    data: { values: [COLONNES_SYNTHESE_ENSEIGNANT] },
  });
  if (toutesLignes.length) {
    await client.request({
      url: `${urlSynth}!A2:${derniereColonne}${toutesLignes.length + 1}`,
      method: "PUT",
      params: { valueInputOption: "RAW" },
      data: { values: toutesLignes },
    });
  }
  /* Efface les lignes héritées en trop (réparation des blocs corrompus). */
  const debutEffacement = toutesLignes.length + 2;
  if (debutEffacement <= ancienDernier) {
    await client.request({
      url: `${urlSynth}!A${debutEffacement}:${derniereColonne}${ancienDernier}:clear`,
      method: "POST",
      data: {},
    });
  }

  /* Mise en forme (non bloquante pour les données). */
  try {
    const misesEnPage = [
      { updateSheetProperties: { properties: { sheetId, gridProperties: { frozenRowCount: 1 } }, fields: "gridProperties.frozenRowCount" } },
      {
        repeatCell: {
          range: { sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: nbCols },
          cell: {
            userEnteredFormat: {
              backgroundColor: { red: 0.12, green: 0.24, blue: 0.45 },
              textFormat: { bold: true, foregroundColor: { red: 1, green: 1, blue: 1 } },
            },
          },
          fields: "userEnteredFormat(backgroundColor,textFormat)",
        },
      },
      {
        updateDimensionProperties: {
          range: { sheetId, dimension: "COLUMNS", startIndex: COLONNE_SIGNATURE_ENSEIGNANT, endIndex: nbCols },
          properties: { hiddenByUser: true },
          fields: "hiddenByUser",
        },
      },
    ];
    /* Un filtre couvrant les lignes de données empêche les fusions Google
       Sheets (« You can't merge cells over a filtered row ») et peut masquer
       des journées : on le limite à la ligne d'en-tête. */
    const filtre = onglet.basicFilter?.range;
    if (filtre && (filtre.endRowIndex ?? 1) > 1) {
      await client.request({
        url: `${urlClasseur(spreadsheetId)}:batchUpdate`,
        method: "POST",
        data: {
          requests: [{
            setBasicFilter: {
              filter: { range: { sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: COLONNE_SIGNATURE_ENSEIGNANT } },
            },
          }],
        },
      });
    } else if (!filtre) {
      misesEnPage.push({ setBasicFilter: { filter: { range: { sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: COLONNE_SIGNATURE_ENSEIGNANT } } } });
    }
    if (toutesLignes.length) {
      misesEnPage.push({
        repeatCell: {
          range: { sheetId, startRowIndex: 1, endRowIndex: toutesLignes.length + 1, startColumnIndex: 5, endColumnIndex: 7 },
          cell: { userEnteredFormat: { backgroundColor: { red: 1, green: 1, blue: 1 } } },
          fields: "userEnteredFormat.backgroundColor",
        },
      });
    }
    const marquerRouge = (ligne, index) => misesEnPage.push({
      repeatCell: {
        range: { sheetId, startRowIndex: ligne - 1, endRowIndex: ligne, startColumnIndex: index, endColumnIndex: index + 1 },
        cell: { userEnteredFormat: { backgroundColor: { red: 1, green: 0.82, blue: 0.82 }, textFormat: { bold: true, foregroundColor: { red: 0.6, green: 0, blue: 0 } } } },
        fields: "userEnteredFormat(backgroundColor,textFormat)",
      },
    });
    etat.lignes.forEach((ligne, index) => {
      const numero = index + 2;
      if (ligne.surlignerArrivee) marquerRouge(numero, 5);
      if (ligne.surlignerDepart) marquerRouge(numero, 6);
    });

    /* Fusions verticales par bloc contigu (même jour + matricule). */
    const colonnesFusionnees = [0, 1, 2, 3, 4, 8];
    const groupes = new Map();
    etat.lignes.forEach((ligne, index) => {
      if (!groupes.has(ligne.cleJour)) groupes.set(ligne.cleJour, []);
      groupes.get(ligne.cleJour).push(index + 2);
    });
    for (const numeros of groupes.values()) {
      if (numeros.length < 2) continue;
      const contigu = numeros.every((n, i) => i === 0 || n === numeros[i - 1] + 1);
      if (!contigu) continue;
      const debut = numeros[0] - 1;
      const fin = numeros[numeros.length - 1];
      for (const col of colonnesFusionnees) {
        misesEnPage.push({ mergeCells: { range: { sheetId, startRowIndex: debut, endRowIndex: fin, startColumnIndex: col, endColumnIndex: col + 1 }, mergeType: "MERGE_ALL" } });
        misesEnPage.push({ repeatCell: { range: { sheetId, startRowIndex: debut, endRowIndex: fin, startColumnIndex: col, endColumnIndex: col + 1 }, cell: { userEnteredFormat: { verticalAlignment: "MIDDLE" } }, fields: "userEnteredFormat.verticalAlignment" } });
      }
    }
    if (misesEnPage.length) {
      await client.request({ url: `${urlClasseur(spreadsheetId)}:batchUpdate`, method: "POST", data: { requests: misesEnPage } });
    }
  } catch (erreur) {
    journaliser("synthese_enseignant_format_echec", spreadsheetId, String(erreur.message || erreur));
  }
  return { ok: true, lignes: toutesLignes.length };
}

async function ecrireSynthese(client, spreadsheetId, sheetName, pointages, forcerEnseignant = false) {
  const standards = []; const flexibles = [];
  for (const p of pointages) (estPointageFlexible(p) ? flexibles : standards).push(p);
  const resultats = [];
  if (standards.length) { try { resultats.push({ nom: NOM_SYNTHESE_EMPLOYE, ...(await ecrireSyntheseEmploye(client, spreadsheetId, standards)) }); } catch (e) { resultats.push({ nom: NOM_SYNTHESE_EMPLOYE, ok: false, message: String(e.message || e) }); } }
  if (flexibles.length || forcerEnseignant) { try { resultats.push({ nom: NOM_SYNTHESE_ENSEIGNANT, ...(await ecrireSyntheseEnseignant(client, spreadsheetId, sheetName, flexibles)) }); } catch (e) { resultats.push({ nom: NOM_SYNTHESE_ENSEIGNANT, ok: false, message: String(e.message || e) }); } }
  const echecs = resultats.filter(r => !r.ok);
  if (echecs.length) return { ok: false, message: echecs.map(r => `${r.nom}: ${r.message}`).join(" | "), lignes: resultats.reduce((s, r) => s + (r.lignes || 0), 0), en_retard: resultats.reduce((s, r) => s + (r.en_retard || 0), 0) };
  return { ok: true, lignes: resultats.reduce((s, r) => s + (r.lignes || 0), 0), en_retard: resultats.reduce((s, r) => s + (r.en_retard || 0), 0) };
}
/** Retrouve la ligne d'un pointage par son ID (colonne G), même si elle a bougé. */
async function trouverLigneParId(client, spreadsheetId, sheetName, id) {
  const reponse = await client.request({
    url: `${urlOnglet(spreadsheetId, sheetName)}!G:G`,
    method: "GET",
  });
  const valeurs = reponse.data?.values || [];
  for (let index = 0; index < valeurs.length; index += 1) {
    if (String(valeurs[index]?.[0] || "").trim() === id) return index + 1;
  }
  return null;
}

/** Applique une couleur de fond à une ligne complète A:I. */
async function colorerLigne(client, spreadsheetId, sheetId, numero, couleur) {
  await client.request({
    url: `${urlClasseur(spreadsheetId)}:batchUpdate`,
    method: "POST",
    data: {
      requests: [
        {
          repeatCell: {
            range: {
              sheetId,
              startRowIndex: numero - 1,
              endRowIndex: numero,
              startColumnIndex: 0,
              endColumnIndex: COLONNES.length,
            },
            cell: { userEnteredFormat: { backgroundColor: couleur } },
            fields: "userEnteredFormat.backgroundColor",
          },
        },
      ],
    },
  });
}

/** Supprime une ligne ; les lignes suivantes remontent automatiquement. */
async function supprimerLigne(client, spreadsheetId, sheetId, numero) {
  await client.request({
    url: `${urlClasseur(spreadsheetId)}:batchUpdate`,
    method: "POST",
    data: {
      requests: [
        {
          deleteDimension: {
            range: { sheetId, dimension: "ROWS", startIndex: numero - 1, endIndex: numero },
          },
        },
      ],
    },
  });
}

/**
 * Décision Admin sur un pointage « à valider » déjà écrit dans le classeur.
 * La ligne est retrouvée par son ID : un décalage de lignes ne peut pas
 * toucher le pointage d'un autre employé.
 */
export async function traiterValidation({ spreadsheetId, sheetName, id, action, pointage }) {
  if (modeTestLocal()) {
    journaliser("validation_refusee_test_local", id, action);
    throw new Error(
      "Mode test local actif : aucune ligne n'est écrite dans Google Sheets, la validation est impossible.",
    );
  }

  const { client } = await obtenirClient(spreadsheetId);
  const sheetId = await obtenirOnglet(client, spreadsheetId, sheetName);
  const numero = await trouverLigneParId(client, spreadsheetId, sheetName, id);

  if (action === "rejeter") {
    if (numero) await supprimerLigne(client, spreadsheetId, sheetId, numero);
    journaliser(
      "pointage_rejete_sheet",
      id,
      `${sheetName} · ligne=${numero || "introuvable"} · capture supprimée`,
    );
    return { ok: true, mode: "google", ligne: numero };
  }

  let synthese;
  if (numero) {
    await colorerLigne(client, spreadsheetId, sheetId, numero, COULEUR_NORMALE);
    /* Validation acceptée : la colonne masquée K ne bloque plus la synthèse. */
    await client.request({
      url: `${urlOnglet(spreadsheetId, sheetName)}!K${numero}`,
      method: "PUT",
      params: { valueInputOption: "RAW" },
      data: { values: [[""]] },
    });
  }
  try {
    synthese = await ecrireSynthese(client, spreadsheetId, sheetName, pointage ? [pointage] : []);
  } catch (erreur) {
    synthese = { ok: false, message: String(erreur.message || erreur) };
    journaliser("synthese_echec", spreadsheetId, `${NOM_SYNTHESE} · ${synthese.message}`);
  }
  journaliser(
    "pointage_valide_sheet",
    id,
    `${sheetName} · ligne=${numero || "introuvable"} · synthese=${synthese.ok ? "ok" : "échec"}`,
  );
  return { ok: true, mode: "google", ligne: numero, synthese };
}

/**
 * Écriture réelle des pointages. `ids` permet de renvoyer la ligne Sheets
 * attribuée à chaque pointage (colonne ID de la ligne A:I). `pointages`
 * contient les données structurées nécessaires à l'onglet Synthèse.
 * `idsAValider` : lignes badge colorées en orange et exclues de la Synthèse
 * jusqu'à la décision de l'Administrateur.
 */
export async function ecrireLignes({
  spreadsheetId,
  sheetName,
  lignes,
  ids = [],
  pointages = [],
  idsAValider = [],
}) {
  if (!lignes.length) {
    return {
      ecrit: 0,
      lignes: [],
      mode: modeTestLocal() ? "test-local" : "google",
      synthese: { ok: true, lignes: 0, en_retard: 0 },
    };
  }
  if (modeTestLocal()) {
    journaliser("sheets_ecriture_test", spreadsheetId, `${sheetName} · ${lignes.length} ligne(s) non écrite(s)`);
    return {
      ecrit: lignes.length,
      mode: "test-local",
      lignes: ids.map((id, index) => ({ id, ligne: index + 1 })),
      synthese: { ok: true, lignes: 0, en_retard: 0 },
    };
  }

  const { client } = await obtenirClient(spreadsheetId);
  const sheetId = await obtenirOnglet(client, spreadsheetId, sheetName);
  await assurerEntetes(client, spreadsheetId, sheetName, sheetId);
  const valeurs = lignes.map(ligne => ligne.map(sansFormule));

  const reponse = await client.request({
    url: `${urlOnglet(spreadsheetId, sheetName)}!A:K:append`,
    method: "POST",
    params: { valueInputOption: "USER_ENTERED", insertDataOption: "INSERT_ROWS" },
    data: { values: valeurs },
  });

  const range = reponse.data?.updates?.updatedRange || "";
  const correspondance = range.match(/!A(\d+)/);
  if (!correspondance) throw new Error("Impossible de localiser les lignes écrites dans le classeur.");
  const premiere = Number(correspondance[1]);

  const numeros = new Map(ids.map((id, index) => [id, premiere + index]));
  const aValider = new Set(idsAValider);
  const colorations = [];
  for (const id of aValider) {
    const numero = numeros.get(id);
    if (!numero) continue;
    colorations.push({
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: numero - 1,
          endRowIndex: numero,
          startColumnIndex: 0,
          endColumnIndex: COLONNES.length,
        },
        cell: { userEnteredFormat: { backgroundColor: COULEUR_A_VALIDER } },
        fields: "userEnteredFormat.backgroundColor",
      },
    });
  }
  if (colorations.length) {
    await client.request({
      url: `${urlClasseur(spreadsheetId)}:batchUpdate`,
      method: "POST",
      data: { requests: colorations },
    });
  }

  /* Les pointages « à valider » ne doivent pas alimenter la Synthèse avant
     la décision de l'Administrateur. */
  const pointagesSynthese = pointages.filter(pointage => !aValider.has(pointage.id));

  let synthese;
  try {
    synthese = await ecrireSynthese(
      client,
      spreadsheetId,
      sheetName,
      pointagesSynthese,
      pointages.some(estPointageFlexible),
    );
  } catch (erreur) {
    synthese = { ok: false, message: String(erreur.message || erreur) };
    journaliser("synthese_echec", spreadsheetId, `${NOM_SYNTHESE} · ${synthese.message}`);
  }

  return {
    ecrit: valeurs.length,
    mode: "google",
    range,
    lignes: ids.map((id, index) => ({ id, ligne: premiere + index })),
    synthese,
  };
}

/* ------------------------------------------------------------------ */
/* Codes d'activation (classeur central, distinct du classeur client)  */
/* ------------------------------------------------------------------ */

/** Fond rouge clair d'une ligne de code déjà utilisée. */
const COULEUR_CODE_UTILISE = { red: 0.957, green: 0.8, blue: 0.8 };

/**
 * Le classeur d'activation est servi par le PREMIER compte de service, sans
 * affectation par classeur : les autres comptes peuvent ne pas y avoir accès.
 */
async function obtenirClientActivation() {
  const comptes = listerComptesService();
  const compte = comptes[0];
  if (!compte) {
    throw new Error(
      "Aucun compte de service disponible pour lire le classeur des codes d'activation.",
    );
  }
  if (!authentifications.has(compte.fichier)) {
    authentifications.set(
      compte.fichier,
      new GoogleAuth({ keyFile: compte.fichier, scopes: [PORTEE] }),
    );
  }
  return { client: await authentifications.get(compte.fichier).getClient(), email: compte.email };
}

/**
 * Lit A:G du classeur d'activation. `UNFORMATTED_VALUE` renvoie les dates en
 * numéros de série et les cases à cocher en booléens, quelle que soit la locale.
 */
async function lireLignesActivation(client) {
  const reponse = await client.request({
    url: `${urlOnglet(ACTIVATION_CONFIG.spreadsheetId, ACTIVATION_CONFIG.sheetName)}!A1:G`,
    method: "GET",
    params: { valueRenderOption: "UNFORMATTED_VALUE" },
  });
  return reponse.data?.values || [];
}

/** Retrouve la ligne (1 = en-tête) qui porte ce code, ou null. */
function trouverLigneActivation(valeurs, code) {
  const cible = normaliserCode(code);
  for (let index = 0; index < valeurs.length; index += 1) {
    const ligne = analyserLigneActivation(valeurs[index], index + 1);
    if (ligne.code && ligne.code === cible) return ligne;
  }
  return null;
}

async function chercherLigneActivation(client, code) {
  if (!codeValide(code)) {
    throw new ActivationErreur("code_invalide", "Code d'activation invalide.", 400);
  }
  const ligne = trouverLigneActivation(await lireLignesActivation(client), code);
  if (!ligne) {
    throw new ActivationErreur("code_invalide", "Code d'activation invalide.", 404);
  }
  return ligne;
}

/** Ligne synthétique utilisée en mode test local (aucun accès Google). */
function ligneActivationDeTest(code) {
  return {
    id: "TEST",
    code,
    maj: true,
    utilisateurs_max: 999,
    date_limite: "2099-12-31",
    utilise_le: null,
    installation: null,
  };
}

/**
 * Vérifie un code sans le consommer. Autorise le même code pour la même
 * installation (rafraîchissement / renouvellement du cache local).
 */
export async function verifierActivation({ code, installation }) {
  const codePropre = normaliserCode(code);
  if (modeTestLocal()) {
    journaliser(
      "activation_verifiee_test_local",
      ACTIVATION_CONFIG.spreadsheetId,
      masquerCode(codePropre),
    );
    return construireActivation(ligneActivationDeTest(codePropre), installation);
  }

  const { client, email } = await obtenirClientActivation();
  const ligne = await chercherLigneActivation(client, codePropre);
  if (estDejaUtilisee(ligne) && ligne.installation !== installation) {
    throw new ActivationErreur(
      "code_deja_utilise",
      "Ce code d'activation a déjà été utilisé sur un autre poste.",
      409,
    );
  }

  journaliser(
    "activation_verifiee",
    ACTIVATION_CONFIG.spreadsheetId,
    `${ligne.id || "?"} · ${masquerCode(codePropre)} · ${email}`,
  );
  return construireActivation(ligne, installation);
}

/** Horodatage lisible et non ambigu pour la colonne « Utilisé le ». */
function horodatageSheet(date = new Date()) {
  return date.toISOString().slice(0, 19).replace("T", " ");
}

/**
 * Marque un code comme utilisé : colonnes F/G et ligne entière en rouge.
 * Idempotent : le même poste peut relancer la consommation sans erreur.
 */
export async function consommerActivation({ code, installation }) {
  const codePropre = normaliserCode(code);
  const maintenant = new Date();

  if (modeTestLocal()) {
    journaliser(
      "activation_consommee_test_local",
      ACTIVATION_CONFIG.spreadsheetId,
      masquerCode(codePropre),
    );
    return construireActivation(
      { ...ligneActivationDeTest(codePropre), utilise_le: horodatageSheet(maintenant), installation },
      installation,
      maintenant,
    );
  }

  const { client } = await obtenirClientActivation();
  const ligne = await chercherLigneActivation(client, codePropre);

  if (estDejaUtilisee(ligne)) {
    if (ligne.installation === installation) {
      return construireActivation(
        {
          ...ligne,
          utilise_le: ligne.utilise_le || horodatageSheet(maintenant),
          installation,
        },
        installation,
        maintenant,
      );
    }
    throw new ActivationErreur(
      "code_deja_utilise",
      "Ce code d'activation a déjà été utilisé sur un autre poste.",
      409,
    );
  }

  const sheetId = await obtenirOnglet(
    client,
    ACTIVATION_CONFIG.spreadsheetId,
    ACTIVATION_CONFIG.sheetName,
  );
  const dateUtilisation = horodatageSheet(maintenant);

  await client.request({
    url: `${urlOnglet(ACTIVATION_CONFIG.spreadsheetId, ACTIVATION_CONFIG.sheetName)}!F${ligne.numero}:G${ligne.numero}`,
    method: "PUT",
    params: { valueInputOption: "USER_ENTERED" },
    data: { values: [[dateUtilisation, installation]] },
  });

  await client.request({
    url: `${urlClasseur(ACTIVATION_CONFIG.spreadsheetId)}:batchUpdate`,
    method: "POST",
    data: {
      requests: [
        {
          repeatCell: {
            range: {
              sheetId,
              startRowIndex: ligne.numero - 1,
              endRowIndex: ligne.numero,
              startColumnIndex: 0,
              endColumnIndex: ACTIVATION_CONFIG.colonnes.length,
            },
            cell: { userEnteredFormat: { backgroundColor: COULEUR_CODE_UTILISE } },
            fields: "userEnteredFormat.backgroundColor",
          },
        },
      ],
    },
  });

  journaliser(
    "activation_consommee",
    ACTIVATION_CONFIG.spreadsheetId,
    `${ligne.id || "?"} · ligne=${ligne.numero} · ${masquerCode(codePropre)}`,
  );

  return construireActivation(
    { ...ligne, utilise_le: dateUtilisation, installation },
    installation,
    maintenant,
  );
}

