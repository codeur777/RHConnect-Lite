import { Link } from "react-router";

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-gray-100 p-6 text-center dark:bg-gray-950">
      <h1 className="text-3xl font-bold text-gray-900 dark:text-white">Page introuvable</h1>
      <p className="text-sm text-gray-500 dark:text-gray-400">
        Cette page n'existe pas dans RHConnect Lite.
      </p>
      <Link
        to="/"
        className="rounded-lg bg-brand-600 px-5 py-3 text-sm font-medium text-white hover:bg-brand-700"
      >
        Retour à l'accueil
      </Link>
    </div>
  );
}
