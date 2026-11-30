/**
 * Cloudflare — import des clés de comptes de service dans D1.
 *
 * Les fichiers JSON ne sont jamais envoyés en clair à Cloudflare : ils sont
 * chiffrés localement en AES-256-GCM avec CLE_CHIFFREMENT, puis le SQL produit
 * ne contient que le chiffré. Le Worker déchiffre à la demande avec le même
 * secret.
 *
 * Utilisation (PowerShell) :
 *   $env:CLE_CHIFFREMENT = "<32 octets base64>"
 *   npm run cloudflare:importer-comptes
 *   npx wrangler d1 execute rhconnect-lite --remote --file=worker/import-comptes.sql
 */

import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chiffrerSecret, cleChiffrementValide } from "../../worker/chiffrement.js";

const racine = fileURLToPath(new URL("../..", import.meta.url));
const dossier = join(racine, "server", "data", "comptes-service");
const legacy = join(racine, "server", "data", "google-service-account.json");
const sortie = join(racine, "worker", "import-comptes.sql");

const cle = String(process.env.CLE_CHIFFREMENT || "").trim();
if (!cleChiffrementValide(cle)) {
  console.error("CLE_CHIFFREMENT manquante ou invalide (32 octets en base64 attendus).");
  console.error("Générez-la avec :");
  console.error('  node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'base64\'))"');
  console.error("Puis, dans PowerShell :");
  console.error('  $env:CLE_CHIFFREMENT="<valeur générée>"');
  console.error("  npm run cloudflare:importer-comptes");
  console.error("Enfin, enregistrez le MÊME secret sur le Worker :");
  console.error("  npx wrangler secret put CLE_CHIFFREMENT");
  process.exit(1);
}

const fichiers = [];
if (existsSync(dossier)) {
  for (const nom of readdirSync(dossier).filter(nom => nom.endsWith(".json")).sort()) {
    fichiers.push({ fichier: nom, chemin: join(dossier, nom) });
  }
}
if (existsSync(legacy)) {
  fichiers.push({ fichier: "google-service-account.json", chemin: legacy });
}

if (!fichiers.length) {
  console.error("Aucune clé JSON trouvée dans server/data/comptes-service/.");
  process.exit(1);
}

function sql(valeur) {
  return `'${String(valeur ?? "").replace(/'/g, "''")}'`;
}

const maintenant = new Date().toISOString();
const vus = new Set();
const instructions = [];
const resume = [];

for (const { fichier, chemin } of fichiers) {
  let compte;
  try {
    compte = JSON.parse(readFileSync(chemin, "utf8").replace(/^\uFEFF/, ""));
  } catch (erreur) {
    console.error(`Ignoré (JSON illisible) : ${fichier} — ${erreur.message}`);
    continue;
  }
  const email = String(compte.client_email || "").trim();
  if (!email || !compte.private_key) {
    console.error(`Ignoré (client_email ou private_key absent) : ${fichier}`);
    continue;
  }
  if (vus.has(email)) {
    console.warn(`Doublon ignoré : ${fichier} (${email})`);
    continue;
  }
  vus.add(email);

  const chiffre = await chiffrerSecret(cle, JSON.stringify(compte));
  instructions.push(
    `INSERT INTO comptes_service (fichier, nom, email, cle_chiffree, cree_le) VALUES (` +
      `${sql(fichier)}, ${sql(fichier)}, ${sql(email)}, ${sql(chiffre)}, ${sql(maintenant)}) ` +
      `ON CONFLICT(fichier) DO UPDATE SET nom = excluded.nom, email = excluded.email, ` +
      `cle_chiffree = excluded.cle_chiffree;`,
  );
  resume.push(`${fichier} → ${email}`);
}

if (!instructions.length) {
  console.error("Aucune clé exploitable.");
  process.exit(1);
}

writeFileSync(sortie, `${instructions.join("\n")}\n`, "utf8");
console.log(`${instructions.length} clé(s) chiffrée(s) dans worker/import-comptes.sql :`);
for (const ligne of resume) console.log(`  ${ligne}`);
console.log("\nImportez-les dans D1 :");
console.log("  npx wrangler d1 execute rhconnect-lite --remote --file=worker/import-comptes.sql");
console.log("\nCe fichier ne contient que du chiffré, mais reste ignoré par Git.");
