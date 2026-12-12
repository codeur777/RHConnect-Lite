import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router";
import BadgeCarte from "../../components/common/BadgeCarte";
import ChampPhoto from "../../components/common/ChampPhoto";
import EnrolementBiometrieDialog from "../../components/common/EnrolementBiometrieDialog";
import { FingerprintIcon, ListIcon, PlusIcon } from "../../icons";
import { useSession } from "../../context/SessionContext";
import { useToast } from "../../context/toast";
import { quotaEmployes, type QuotaEmployes } from "../../lib/activation";
import {
  creerEmploye,
  listerEmployes,
  listerPostes,
  type Employe,
  type Poste,
  type ResultatCreationEmploye,
} from "../../lib/employes";
import { genererQr } from "../../lib/qr";

type Creation = ResultatCreationEmploye & { qr: string };

const FORM_VIDE = { nom: "", prenom: "", email: "", posteId: "", photo: "" };

/** Formulaire d'ajout d'un employé et remise de son badge : réservé au compte Admin. */
export default function Employes() {
  const { utilisateur } = useSession();
  const toast = useToast();
  const [postes, setPostes] = useState<Poste[]>([]);
  const [employes, setEmployes] = useState<Employe[]>([]);
  const [nombreEmployes, setNombreEmployes] = useState(0);
  const [quota, setQuota] = useState<QuotaEmployes | null>(null);
  const [form, setForm] = useState({ ...FORM_VIDE });
  const [creation, setCreation] = useState<Creation | null>(null);
  const [employeAEnroler, setEmployeAEnroler] = useState<Employe | null>(null);
  const [occupe, setOccupe] = useState(false);

  const recharger = useCallback(async () => {
    const [listePostes, listeEmployes, quotaActuel] = await Promise.all([
      listerPostes(),
      listerEmployes(),
      quotaEmployes(),
    ]);
    setPostes(listePostes);
    setEmployes(listeEmployes);
    setNombreEmployes(listeEmployes.length);
    setQuota(quotaActuel);
    return listeEmployes;
  }, []);

  useEffect(() => {
    recharger().catch(erreur =>
      toast.erreur(erreur instanceof Error ? erreur.message : String(erreur)),
    );
  }, [recharger, toast]);

  const creer = async (evenement: FormEvent) => {
    evenement.preventDefault();
    if (!form.photo) {
      toast.erreur(
        "La photo de l'employé est obligatoire : importez un fichier ou prenez une photo avec la caméra.",
      );
      return;
    }
    setOccupe(true);
    try {
      const resultat = await creerEmploye({
        nom: form.nom,
        prenom: form.prenom,
        email: form.email,
        posteId: form.posteId || null,
        photo: form.photo,
      });
      setCreation({ ...resultat, qr: await genererQr(resultat.payloadQr) });
      setForm({ ...FORM_VIDE });
      const liste = await recharger();
      setEmployeAEnroler(liste.find(employe => employe.id === resultat.id) ?? null);
      toast.succes(
        `Employé ${resultat.prenom} ${resultat.nom} créé. Remettez le QR en main propre ; vous pouvez enregistrer sa biométrie ci-dessous.`,
      );
    } catch (erreur) {
      toast.erreur(erreur instanceof Error ? erreur.message : String(erreur));
    } finally {
      setOccupe(false);
    }
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Ajouter un employé</h1>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
            Connecté en tant qu'Admin : {utilisateur?.prenom} {utilisateur?.nom}. Ce poste compte{" "}
            {nombreEmployes} employé(s)
            {quota?.maximum !== null && quota?.maximum !== undefined
              ? ` sur ${quota.maximum} autorisé(s)`
              : ""}
            .
          </p>
        </div>
        <Link
          to="/employes/liste"
          className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
        >
          <ListIcon className="size-4" aria-hidden="true" />
          Voir la liste des employés
        </Link>
      </header>

      {creation && (
        <div className="space-y-3">
          <BadgeCarte
            prenom={creation.prenom}
            nom={creation.nom}
            matricule={creation.matricule}
            qr={creation.qr}
            payloadQr={creation.payloadQr}
          />
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Statut biométrie initial : <strong>non_enrole</strong>. Enregistrez le visage et/ou
            l'empreinte avec le bouton ci-dessous, ou plus tard depuis la{" "}
            <Link to="/employes/liste" className="text-brand-600 hover:underline dark:text-brand-400">
              liste des employés
            </Link>
            . Le badge reste affiché ici jusqu'à la création d'un nouvel employé.
          </p>
          <button
            type="button"
            onClick={() =>
              setEmployeAEnroler(employes.find(employe => employe.id === creation.id) ?? null)
            }
            className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
          >
            <FingerprintIcon className="size-4" aria-hidden="true" />
            Enregistrer la biométrie
          </button>
        </div>
      )}

      <section className="rounded-2xl bg-white p-6 shadow-sm dark:bg-gray-900">
        <h2 className="text-lg font-semibold text-gray-900 dark:text-white">Créer un employé</h2>
        {quota?.atteint && (
          <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950 dark:text-amber-200">
            Quota atteint ({quota.utilises}/{quota.maximum}). Renouvelez le code d'activation dans{" "}
            <Link to="/parametres" className="font-semibold underline">
              Paramètres
            </Link>{" "}
            pour créer de nouveaux employés.
          </p>
        )}
        <form onSubmit={creer} className="mt-4 grid gap-4 sm:grid-cols-2">
          <input
            aria-label="Nom de l'employé"
            required
            placeholder="Nom"
            value={form.nom}
            onChange={evenement => setForm({ ...form, nom: evenement.target.value })}
            className="rounded-lg border border-gray-300 bg-white px-4 py-3 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
          />
          <input
            aria-label="Prénom de l'employé"
            required
            placeholder="Prénom"
            value={form.prenom}
            onChange={evenement => setForm({ ...form, prenom: evenement.target.value })}
            className="rounded-lg border border-gray-300 bg-white px-4 py-3 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
          />
          <input
            aria-label="E-mail de l'employé"
            required
            type="email"
            placeholder="employé@entreprise.fr"
            value={form.email}
            onChange={evenement => setForm({ ...form, email: evenement.target.value })}
            className="rounded-lg border border-gray-300 bg-white px-4 py-3 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
          />
          <select
            aria-label="Poste de l'employé"
            value={form.posteId}
            onChange={evenement => setForm({ ...form, posteId: evenement.target.value })}
            className="rounded-lg border border-gray-300 bg-white px-4 py-3 text-sm dark:border-gray-700 dark:bg-gray-800 dark:text-white"
          >
            <option value="">Sans poste</option>
            {postes.filter(poste => poste.actif).map(poste => (
              <option key={poste.id} value={poste.id}>
                {poste.libelle}
              </option>
            ))}
          </select>
          <ChampPhoto
            photo={form.photo || null}
            onChange={photo => setForm({ ...form, photo })}
            disabled={occupe}
          />
          <button
            type="submit"
            disabled={occupe || Boolean(quota?.atteint)}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-brand-600 px-6 py-3 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
          >
            <PlusIcon className="size-4" aria-hidden="true" />
            {occupe ? "Création…" : "Créer l'employé et son badge"}
          </button>
        </form>
      </section>

      <EnrolementBiometrieDialog
        employe={employeAEnroler}
        onFermer={() => setEmployeAEnroler(null)}
        onEnrole={async () => {
          await recharger();
        }}
      />
    </div>
  );
}
