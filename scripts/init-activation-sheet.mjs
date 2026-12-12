/**
 * Initialise (ou remplit) l'onglet central des codes d'activation.
 *
 * - Crée l'onglet `CodeActivation` s'il n'existe pas.
 * - Écrit les en-têtes A:G et 50 codes si aucun code n'est présent.
 * - Applique la mise en forme : case à cocher C, date E, largeurs, en-tête
 *   figé et ligne entière en rouge dès que la colonne « Utilisé le » est remplie.
 *
 * Idempotent : relancer le script ne duplique ni les codes ni les règles.
 *
 * Utilisation :
 *   npm run activation:init-sheet
 */

import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { GoogleAuth } from "google-auth-library";
import { ACTIVATION_CONFIG, ACTIVATION_GENERATION } from "../server/activation-config.js";
import { genererCodeActivation } from "../server/activation-core.js";

const RACINE = fileURLToPath(new URL("..", import.meta.url));
const DOSSIER_DONNEES = join(RACINE, "server", "data");
const DOSSIER_COMPTES = join(DOSSIER_DONNEES, "comptes-service");
const CLE_HISTORIQUE = join(DOSSIER_DONNEES, "google-service-account.json");
const PORTEE = "https://www.googleapis.com/auth/spreadsheets";
const API = "https://sheets.googleapis.com/v4/spreadsheets";

const COULEUR_UTILISE = { red: 0.957, green: 0.8, blue: 0.8 };
const COULEUR_ENTETE = { red: 0.93, green: 0.94, blue: 0.96 };
const LARGEURS = [90, 190, 110, 110, 155, 165, 165];

/** Premier compte de service, dans le même ordre que le serveur. */
function trouverCle() {
  if (existsSync(DOSSIER_COMPTES)) {
    const fichier = readdirSync(DOSSIER_COMPTES)
      .filter(nom => nom.endsWith(".json"))
      .sort()[0];
    if (fichier) return join(DOSSIER_COMPTES, fichier);
  }
  if (existsSync(CLE_HISTORIQUE)) return CLE_HISTORIQUE;
  throw new Error(
    "Aucune clé de compte de service : placez-la dans server/data/comptes-service/.",
  );
}

function urlOnglet(nom) {
  return `'${String(nom).replace(/'/g, "''")}'`;
}

async function principal() {
  const cle = trouverCle();
  const auth = new GoogleAuth({ keyFile: cle, scopes: [PORTEE] });
  const client = await auth.getClient();
  const id = ACTIVATION_CONFIG.spreadsheetId;
  const nom = ACTIVATION_CONFIG.sheetName;

  const meta = await client.request({
    url: `${API}/${id}`,
    method: "GET",
    params: {
      fields: "sheets(properties(sheetId,title,gridProperties),conditionalFormats)",
    },
  });

  let feuille = (meta.data.sheets || []).find(
    élément => élément.properties?.title === nom,
  );

  if (!feuille) {
    const creation = await client.request({
      url: `${API}/${id}:batchUpdate`,
      method: "POST",
      data: { requests: [{ addSheet: { properties: { title: nom } } }] },
    });
    feuille = { properties: creation.data.replies?.[0]?.addSheet?.properties };
    console.log(`Onglet « ${nom} » créé.`);
  }

  const sheetId = feuille.properties?.sheetId;
  if (typeof sheetId !== "number") {
    throw new Error("Impossible de déterminer l'identifiant interne de l'onglet.");
  }

  /* Contenu existant : on ne génère des codes que si la colonne B est vide. */
  const valeurs = await client.request({
    url: `${API}/${id}/values/${encodeURIComponent(`${urlOnglet(nom)}!A1:G`)}`,
    method: "GET",
    params: { valueRenderOption: "UNFORMATTED_VALUE" },
  });
  const lignes = valeurs.data?.values || [];
  const codesExistants = lignes.slice(1).filter(ligne => String(ligne?.[1] ?? "").trim());

  if (codesExistants.length === 0) {
    const codes = Array.from({ length: ACTIVATION_GENERATION.nombre }, () =>
      genererCodeActivation(),
    );
    const contenu = [
      ACTIVATION_CONFIG.colonnes,
      ...codes.map((code, index) => [
        `ACT-${String(index + 1).padStart(3, "0")}`,
        code,
        ACTIVATION_GENERATION.maj,
        ACTIVATION_GENERATION.utilisateursMax,
        ACTIVATION_GENERATION.dateLimite,
        "",
        "",
      ]),
    ];

    await client.request({
      url: `${API}/${id}/values/${encodeURIComponent(`${urlOnglet(nom)}!A1:G${contenu.length}`)}`,
      method: "PUT",
      params: { valueInputOption: "USER_ENTERED" },
      data: { values: contenu },
    });

    const csv = [
      "id;code;mise_a_jour;utilisateurs_max;date_limite",
      ...codes.map((code, index) =>
        [
          `ACT-${String(index + 1).padStart(3, "0")}`,
          code,
          ACTIVATION_GENERATION.maj ? "OUI" : "NON",
          ACTIVATION_GENERATION.utilisateursMax,
          ACTIVATION_GENERATION.dateLimite,
        ].join(";"),
      ),
    ].join("\n");
    writeFileSync(join(DOSSIER_DONNEES, "codes-activation-generation.csv"), `${csv}\n`, "utf8");

    console.log(`${codes.length} codes générés dans « ${nom} » (A2:G${contenu.length}).`);
    console.log(`Copie locale : server/data/codes-activation-generation.csv`);
    for (const [index, code] of codes.entries()) {
      console.log(`  ACT-${String(index + 1).padStart(3, "0")}  ${code}`);
    }
  } else {
    console.log(`Aucun code généré : ${codesExistants.length} code(s) déjà présent(s).`);
  }

  const nombreLignes = Math.max(1000, lignes.length + 1);
  const regles = feuille.conditionalFormats || [];
  const regleDejaPresente = regles.some(règle =>
    String(règle.booleanRule?.condition?.values?.[0]?.userEnteredValue || "").includes("$F2"),
  );

  const requests = [
    {
      updateSheetProperties: {
        properties: {
          sheetId,
          gridProperties: { frozenRowCount: 1 },
        },
        fields: "gridProperties.frozenRowCount",
      },
    },
    {
      repeatCell: {
        range: { sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 7 },
        cell: {
          userEnteredFormat: {
            backgroundColor: COULEUR_ENTETE,
            textFormat: { bold: true },
          },
        },
        fields: "userEnteredFormat(backgroundColor,textFormat.bold)",
      },
    },
    {
      setDataValidation: {
        range: {
          sheetId,
          startRowIndex: 1,
          endRowIndex: nombreLignes,
          startColumnIndex: 2,
          endColumnIndex: 3,
        },
        rule: {
          condition: { type: "BOOLEAN" },
          showCustomUi: true,
        },
      },
    },
    {
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: 1,
          endRowIndex: nombreLignes,
          startColumnIndex: 4,
          endColumnIndex: 5,
        },
        cell: { userEnteredFormat: { numberFormat: { type: "DATE", pattern: "dd/mm/yyyy" } } },
        fields: "userEnteredFormat.numberFormat",
      },
    },
    ...LARGEURS.map((pixels, index) => ({
      updateDimensionProperties: {
        range: {
          sheetId,
          dimension: "COLUMNS",
          startIndex: index,
          endIndex: index + 1,
        },
        properties: { pixelSize: pixels },
        fields: "pixelSize",
      },
    })),
  ];

  if (!regleDejaPresente) {
    requests.push({
      addConditionalFormatRule: {
        index: 0,
        rule: {
          ranges: [
            {
              sheetId,
              startRowIndex: 1,
              endRowIndex: nombreLignes,
              startColumnIndex: 0,
              endColumnIndex: 7,
            },
          ],
          booleanRule: {
            condition: {
              type: "CUSTOM_FORMULA",
              values: [{ userEnteredValue: '=$F2<>""' }],
            },
            format: { backgroundColor: COULEUR_UTILISE },
          },
        },
      },
    });
  }

  await client.request({
    url: `${API}/${id}:batchUpdate`,
    method: "POST",
    data: { requests },
  });

  console.log("Mise en forme appliquée : case à cocher (C), date (E), en-tête figé, lignes utilisées en rouge.");
  console.log(
    `Classeur : https://docs.google.com/spreadsheets/d/${id}/edit#gid=${sheetId}`,
  );
}

principal().catch(erreur => {
  console.error("Initialisation impossible :", erreur.message || erreur);
  process.exitCode = 1;
});
