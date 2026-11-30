import type { ReactNode } from "react";
import type { TypePointage } from "../../lib/pointages";

interface Props {
  onPointage: (type: TypePointage) => void;
  occupe: boolean;
}

/** Icônes pleines et lisibles, adaptées à un écran tactile de service. */
function IconeArrivee() {
  return (
    <svg viewBox="0 0 24 24" className="size-7" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4" />
      <path d="M10 17l5-5-5-5" />
      <path d="M15 12H3" />
    </svg>
  );
}

function IconePause() {
  return (
    <svg viewBox="0 0 24 24" className="size-7" fill="currentColor" aria-hidden="true">
      <rect x="6" y="4" width="4.5" height="16" rx="1.2" />
      <rect x="13.5" y="4" width="4.5" height="16" rx="1.2" />
    </svg>
  );
}

function IconeReprise() {
  return (
    <svg viewBox="0 0 24 24" className="size-7" fill="currentColor" aria-hidden="true">
      <path d="M7 4.5v15l13-7.5z" />
    </svg>
  );
}

function IconeDepart() {
  return (
    <svg viewBox="0 0 24 24" className="size-7" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <path d="M16 17l5-5-5-5" />
      <path d="M21 12H9" />
    </svg>
  );
}

const ACTIONS: Array<{ type: TypePointage; icone: ReactNode; libelle: string; couleur: string }> = [
  {
    type: "arrivee",
    icone: <IconeArrivee />,
    libelle: "Arrivée",
    couleur: "bg-emerald-600 hover:bg-emerald-700",
  },
  {
    type: "pause",
    icone: <IconePause />,
    libelle: "Pause",
    couleur: "bg-amber-500 hover:bg-amber-600",
  },
  {
    type: "reprise",
    icone: <IconeReprise />,
    libelle: "Reprise",
    couleur: "bg-sky-600 hover:bg-sky-700",
  },
  {
    type: "depart",
    icone: <IconeDepart />,
    libelle: "Départ",
    couleur: "bg-slate-700 hover:bg-slate-800",
  },
];

/** Les quatre boutons de l'écran d'accueil du service. */
export default function FloatingActions({ onPointage, occupe }: Props) {
  return (
    <div
      className="fixed bottom-6 right-6 z-40 flex flex-col items-end gap-3 sm:bottom-8 sm:right-8"
      aria-label="Actions de pointage"
    >
      <div className="grid grid-cols-2 gap-3">
        {ACTIONS.map(action => (
          <button
            key={action.type}
            type="button"
            onClick={() => onPointage(action.type)}
            disabled={occupe}
            title={`Enregistrer l'${action.libelle.toLowerCase()}`}
            aria-label={action.libelle}
            className={`flex min-w-36 items-center justify-center gap-3 rounded-2xl px-6 py-4 text-base font-semibold text-white shadow-xl transition hover:-translate-y-0.5 active:translate-y-0 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:translate-y-0 ${action.couleur}`}
          >
            {action.icone}
            <span>{action.libelle}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
