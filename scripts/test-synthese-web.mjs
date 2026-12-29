import assert from "node:assert/strict";
import {
  COLONNES_SYNTHESE,
  COLONNES_SYNTHESE_ENSEIGNANT,
  NOM_SYNTHESE_ENSEIGNANT,
  appliquerPointageEnseignant,
  cleSynthese,
  construireLigneSynthese,
  creerEtatSyntheseEnseignant,
  pointagesDepuisJournal,
  regrouperLignesEnseignantParBloc,
} from "../server/sheets-core.js";
import {
  COLONNES_FUSIONNEES_ENSEIGNANT,
  COLONNES_SYNTHESE_EMPLOYE,
  COLONNES_SYNTHESE_ENSEIGNANT as COLONNES_WEB_ENSEIGNANT,
  NON_MARQUE,
  construireSyntheseEmploye,
  construireSyntheseEnseignant,
  dateEtHeureLocales,
  estPointageEligibleSynthese,
  modesSyntheseDisponibles,
} from "../src/lib/synthese.ts";
import {
  NOTES_LIVRAISONS,
  comparerVersionsSemantiques,
  selectionnerNotesMiseAJour,
} from "../src/lib/notesVersion.ts";

assert.deepEqual([...COLONNES_SYNTHESE_EMPLOYE], COLONNES_SYNTHESE);
assert.deepEqual([...COLONNES_WEB_ENSEIGNANT], COLONNES_SYNTHESE_ENSEIGNANT);
assert.deepEqual([...COLONNES_FUSIONNEES_ENSEIGNANT], [0, 1, 2, 3, 4, 8]);

/* ------------------------- Générateur déterministe ------------------------- */
let graine = 20261228;
function alea(max) {
  graine = (graine * 1103515245 + 12345) % 2147483648;
  return graine % max;
}

function isoLocal(dateStr, heureStr, minuteOffset = 0) {
  const [h, m] = heureStr.split(":").map(Number);
  const date = new Date(`${dateStr}T00:00:00`);
  date.setHours(h, m + minuteOffset, 0, 0);
  return date.toISOString();
}

function fabriquerPointage({ id, dateStr, heureStr, offset = 0, matricule, prenom, nom, poste, mode, type, statut_validation = "aucun", heure_arrivee = "07:30" }) {
  const detected_at = isoLocal(dateStr, heureStr, offset);
  const { date_local, heure_locale } = dateEtHeureLocales(detected_at);
  return {
    id,
    type,
    methode: ["visage", "empreinte", "badge"][alea(3)],
    detected_at,
    matricule,
    prenom,
    nom,
    poste_libelle: poste,
    poste_mode: mode,
    heure_arrivee,
    site: "Siège Lomé",
    statut_validation,
    identite: `${matricule} — ${prenom} ${nom} — ${poste}`,
    _date_local: date_local,
    _heure_locale: heure_locale,
  };
}

function verifierScenario(pointages, etiquette) {
  const eligibles = pointages.filter(estPointageEligibleSynthese);

  /* 1. Employé (standard) : comparaison ligne par ligne avec construireLigneSynthese. */
  const attenduEmploye = new Map();
  const standards = pointages
    .filter(p => p.statut_validation !== "a_valider" && p.statut_validation !== "rejete" && p.poste_mode !== "flexible")
    .slice()
    .sort((a, b) => a.detected_at.localeCompare(b.detected_at) || a.id.localeCompare(b.id))
    .map(p => ({
      id: p.id,
      horodatage: p.detected_at,
      date_local: p._date_local,
      heure_locale: p._heure_locale,
      type: p.type,
      methode: p.methode,
      identite: p.identite,
      matricule: p.matricule || "",
      employe: `${p.prenom} ${p.nom}`.trim(),
      poste: p.poste_libelle || "",
      site: p.site || "",
      poste_mode: "standard",
      retard_minutes:
        p.type === "arrivee"
          ? Math.max(
              0,
              new Date(p.detected_at).getHours() * 60 + new Date(p.detected_at).getMinutes() -
                (Number(p.heure_arrivee.split(":")[0]) * 60 + Number(p.heure_arrivee.split(":")[1])),
            )
          : 0,
    }));

  for (const p of standards) {
    const cle = cleSynthese(p);
    attenduEmploye.set(cle, construireLigneSynthese(p, attenduEmploye.get(cle) || []));
  }
  const obtenuEmploye = construireSyntheseEmploye(pointages);
  assert.equal(obtenuEmploye.length, attenduEmploye.size, `${etiquette} : nb lignes employé`);
  for (const ligne of obtenuEmploye) {
    assert.deepEqual(
      ligne.valeurs,
      attenduEmploye.get(ligne.cle),
      `${etiquette} : valeurs employé ${ligne.cle}`,
    );
    assert.equal(ligne.enRetard, Number(ligne.valeurs[12]) > 0);
  }

  /* 2. Enseignant (flexible) : comparaison avec reconstruction depuis le journal Sheet1. */
  const lignesJournal = pointages.map(p => [
    p.detected_at,
    p.poste_libelle || "",
    p.type,
    p.methode,
    p.identite,
    "present",
    p.id,
    "",
    p.site || "",
    p.poste_mode === "flexible" ? "flexible" : "standard",
    p.statut_validation,
    p._date_local,
    p._heure_locale,
  ]);
  const postesFlexibles = new Set(
    pointages.filter(p => p.poste_mode === "flexible").map(p => p.poste_libelle),
  );
  const depuisJournal = pointagesDepuisJournal(lignesJournal, postesFlexibles);
  const etat = creerEtatSyntheseEnseignant([]);
  for (const p of depuisJournal) appliquerPointageEnseignant(etat, p);
  regrouperLignesEnseignantParBloc(etat);

  const obtenuEnseignant = construireSyntheseEnseignant(pointages);
  assert.equal(obtenuEnseignant.length, etat.lignes.length, `${etiquette} : nb lignes enseignant`);
  obtenuEnseignant.forEach((ligne, index) => {
    assert.deepEqual(
      ligne.valeurs,
      etat.lignes[index].valeurs,
      `${etiquette} : valeurs enseignant ligne ${index}`,
    );
    if (ligne.premierDuBloc) {
      assert.ok(ligne.tailleBloc >= 1);
    }
  });

  /* Vérifier l'intégrité des métadonnées de fusion (rowSpan). */
  let i = 0;
  while (i < obtenuEnseignant.length) {
    const bloc = obtenuEnseignant[i];
    assert.equal(bloc.premierDuBloc, true, "début de bloc attendu");
    const taille = bloc.tailleBloc;
    for (let k = 0; k < taille; k++) {
      assert.equal(obtenuEnseignant[i + k].cleJour, bloc.cleJour);
      if (k > 0) assert.equal(obtenuEnseignant[i + k].premierDuBloc, false);
    }
    i += taille;
  }
  assert.ok(eligibles.every(p => p.statut_validation !== "a_valider"));
}

/* Scénario ciblé : cas particuliers connus. */
const cibles = [
  fabriquerPointage({ id: "e1", dateStr: "2026-12-20", heureStr: "07:45", matricule: "MAT-001", prenom: "Kokou", nom: "Mensah", poste: "Comptabilité", mode: "standard", type: "arrivee" }),
  fabriquerPointage({ id: "e2", dateStr: "2026-12-20", heureStr: "12:10", matricule: "MAT-001", prenom: "Kokou", nom: "Mensah", poste: "Comptabilité", mode: "standard", type: "pause" }),
  fabriquerPointage({ id: "e3", dateStr: "2026-12-20", heureStr: "14:20", matricule: "MAT-001", prenom: "Kokou", nom: "Mensah", poste: "Comptabilité", mode: "standard", type: "reprise" }),
  fabriquerPointage({ id: "e4", dateStr: "2026-12-20", heureStr: "17:00", matricule: "MAT-001", prenom: "Kokou", nom: "Mensah", poste: "Comptabilité", mode: "standard", type: "depart" }),
  /* Badge à valider : exclu de la synthèse même s'il est le plus récent. */
  fabriquerPointage({ id: "e5", dateStr: "2026-12-20", heureStr: "18:00", matricule: "MAT-001", prenom: "Kokou", nom: "Mensah", poste: "Comptabilité", mode: "standard", type: "depart", statut_validation: "a_valider" }),
  /* Flexible : deux paires + arrivée sans départ clôturée par une nouvelle arrivée + départ orphelin. */
  fabriquerPointage({ id: "f1", dateStr: "2026-12-20", heureStr: "08:05", matricule: "ENS-01", prenom: "Afi", nom: "Kpatcha", poste: "Mathématiques", mode: "flexible", type: "arrivee" }),
  fabriquerPointage({ id: "f2", dateStr: "2026-12-20", heureStr: "10:00", matricule: "ENS-01", prenom: "Afi", nom: "Kpatcha", poste: "Mathématiques", mode: "flexible", type: "depart" }),
  fabriquerPointage({ id: "f3", dateStr: "2026-12-20", heureStr: "11:30", matricule: "ENS-01", prenom: "Afi", nom: "Kpatcha", poste: "Mathématiques", mode: "flexible", type: "arrivee" }),
  fabriquerPointage({ id: "f4", dateStr: "2026-12-20", heureStr: "15:00", matricule: "ENS-01", prenom: "Afi", nom: "Kpatcha", poste: "Mathématiques", mode: "flexible", type: "arrivee" }),
  /* Autre enseignant entrelacé le même jour + départ avant arrivée. */
  fabriquerPointage({ id: "f5", dateStr: "2026-12-20", heureStr: "09:00", matricule: "ENS-02", prenom: "Yao", nom: "Dossou", poste: "Physique", mode: "flexible", type: "arrivee" }),
  fabriquerPointage({ id: "f6", dateStr: "2026-12-20", heureStr: "16:00", matricule: "ENS-02", prenom: "Yao", nom: "Dossou", poste: "Physique", mode: "flexible", type: "depart" }),
  fabriquerPointage({ id: "f7", dateStr: "2026-12-21", heureStr: "14:00", matricule: "ENS-01", prenom: "Afi", nom: "Kpatcha", poste: "Mathématiques", mode: "flexible", type: "depart" }),
  fabriquerPointage({ id: "f8", dateStr: "2026-12-22", heureStr: "09:00", matricule: "ENS-01", prenom: "Afi", nom: "Kpatcha", poste: "Mathématiques", mode: "flexible", type: "arrivee" }),
];
verifierScenario(cibles, "ciblé");

const ensCibles = construireSyntheseEnseignant(cibles);
assert.ok(ensCibles.some(l => l.valeurs[6] === NON_MARQUE && l.surlignerDepart), "Non-marqué départ mis en évidence");
assert.ok(ensCibles.some(l => l.valeurs[5] === NON_MARQUE && l.surlignerArrivee), "Non-marqué arrivée mis en évidence");
const totauxJour = ensCibles.filter(l => l.premierDuBloc && l.valeurs[8]);
assert.ok(totauxJour.length > 0, "totaux journée présents");

/* Scénarios aléatoires (30 graines x 120 pointages entrelacés). */
for (let scenario = 1; scenario <= 30; scenario++) {
  graine = scenario * 7919;
  const pointages = [];
  const personnes = [
    { matricule: "S1", prenom: "Koffi", nom: "A", poste: "Admin", mode: "standard", heure_arrivee: "07:30" },
    { matricule: "S2", prenom: "Ama", nom: "B", poste: "Logistique", mode: "standard", heure_arrivee: "08:00" },
    { matricule: "T1", prenom: "Essi", nom: "C", poste: "Français", mode: "flexible", heure_arrivee: "00:00" },
    { matricule: "T2", prenom: "Sena", nom: "D", poste: "Histoire", mode: "flexible", heure_arrivee: "00:00" },
  ];
  for (let j = 0; j < 4; j++) {
    const dateStr = `2026-12-${String(10 + j).padStart(2, "0")}`;
    for (const pers of personnes) {
      if (alea(5) === 0) continue; // absence
      const nb = pers.mode === "flexible" ? 2 + alea(4) : 4;
      for (let k = 0; k < nb; k++) {
        const type = pers.mode === "flexible"
          ? (k % 2 === 0 ? "arrivee" : "depart")
          : ["arrivee", "pause", "reprise", "depart"][k];
        const heureBase = pers.mode === "flexible" ? 7 + k * 2 : [7, 11, 13, 17][k];
        pointages.push(
          fabriquerPointage({
            id: `s${scenario}-${j}-${pers.matricule}-${k}`,
            dateStr,
            heureStr: `${String(heureBase).padStart(2, "0")}:00`,
            offset: alea(45),
            ...pers,
            type,
            statut_validation: alea(12) === 0 ? "a_valider" : "aucun",
          }),
        );
      }
    }
  }
  /* Mélanger l'ordre d'arrivée (lots de synchro dans le désordre). */
  pointages.sort(() => alea(3) - 1);
  verifierScenario(pointages, `aléatoire #${scenario}`);
}

/* Détection des types présents sur le site. */
assert.deepEqual(modesSyntheseDisponibles([], ["standard"]), { standard: true, flexible: false });
assert.deepEqual(modesSyntheseDisponibles([], ["flexible"]), { standard: false, flexible: true });
assert.deepEqual(modesSyntheseDisponibles([], ["standard", "flexible"]), { standard: true, flexible: true });
assert.deepEqual(modesSyntheseDisponibles(cibles, []), { standard: true, flexible: true });
assert.deepEqual(
  modesSyntheseDisponibles(
    cibles.filter(p => p.poste_mode === "flexible" && p.statut_validation !== "a_valider"),
    [],
  ),
  { standard: false, flexible: true },
);

/* Notes de version. */
assert.ok(NOTES_LIVRAISONS[0].version === "1.2.21");
assert.ok(comparerVersionsSemantiques("1.2.20", "1.2.9") > 0);
assert.ok(comparerVersionsSemantiques("1.2.10", "1.2.9") > 0);
assert.equal(comparerVersionsSemantiques("1.2.20", "1.2.20"), 0);
const intermediaires = selectionnerNotesMiseAJour({
  versionInstallee: "1.2.18",
  versionDistante: "1.2.20",
  historique: NOTES_LIVRAISONS,
});
assert.deepEqual(intermediaires.map(i => i.version), ["1.2.20", "1.2.19"]);
const vers1221 = selectionnerNotesMiseAJour({
  versionInstallee: "1.2.20",
  versionDistante: "1.2.21",
  historique: NOTES_LIVRAISONS,
});
assert.deepEqual(vers1221.map(i => i.version), ["1.2.21"]);
const depuisServeur = selectionnerNotesMiseAJour({
  versionInstallee: "1.2.19",
  versionDistante: "1.2.25",
  notesDistantes: ["Nouveauté future du serveur"],
  historique: [],
});
assert.deepEqual(depuisServeur, [{ version: "1.2.25", notes: ["Nouveauté future du serveur"] }]);
const horsLigne = selectionnerNotesMiseAJour({ versionInstallee: "1.2.19", versionDistante: null });
assert.equal(horsLigne.length, 1);
assert.ok(NOM_SYNTHESE_ENSEIGNANT === "Synthèse Enseignant");

console.log("OK — parité synthèse web / Google Sheets (cas ciblés + 30 scénarios aléatoires) et notes de version vérifiés.");
