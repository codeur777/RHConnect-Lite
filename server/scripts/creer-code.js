/** Usage : npm run code:creer -- CLI-2026-0001 2027-05-26 */

import { creerClient, trouverClient } from "../store.js";

const [codeBrut, dateBrute] = process.argv.slice(2);
const code = String(codeBrut || "").trim().toUpperCase();

if (!/^[A-Z0-9][A-Z0-9-]{3,63}$/.test(code)) {
  console.error("Code invalide. Exemple : CLI-2026-0001");
  process.exit(1);
}

const expireLe = dateBrute ? new Date(`${dateBrute}T00:00:00.000Z`) : new Date(Date.now() + 365 * 86_400_000);
if (Number.isNaN(expireLe.getTime())) {
  console.error("Date d'expiration invalide (AAAA-MM-JJ).");
  process.exit(1);
}

if (trouverClient(code)) {
  console.error("Ce code existe déjà.");
  process.exit(1);
}

const client = creerClient(code, expireLe.toISOString());
console.log(`Code créé : ${client.code} — actif jusqu'au ${client.expire_le}`);
