/** Usage : npm run code:gerer -- lister | npm run code:gerer -- CLI-2026-0001 suspendre */

import { db, changerStatut, listerClients, trouverClient, journaliser } from "../store.js";

const [codeBrut, action] = process.argv.slice(2);

if (!codeBrut || codeBrut === "lister") {
  const clients = listerClients();
  if (!clients.length) {
    console.log("Aucun code client.");
  } else {
    console.table(clients);
  }
  process.exit(0);
}

const code = codeBrut.trim().toUpperCase();
if (!trouverClient(code)) {
  console.error(`Code inconnu : ${code}`);
  process.exit(1);
}

if (action === "supprimer") {
  db.prepare("DELETE FROM clients WHERE code = ?").run(code);
  journaliser("client_supprime", code);
  console.log(`${code} supprimé.`);
  process.exit(0);
}

if (!["actif", "suspendu", "expire"].includes(action)) {
  console.error("Action invalide. Choisir : actif | suspendu | expire | supprimer");
  process.exit(1);
}

const client = changerStatut(code, action);
console.log(`${client.code} → ${client.statut}`);
