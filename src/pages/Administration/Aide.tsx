import PageMeta from "../../components/common/PageMeta";
import { DocsIcon, MailIcon } from "../../icons";

const GUIDE_HREF = "/" + encodeURIComponent("Guide d'utilisation.pdf");

export default function Aide() {
  return (
    <>
      <PageMeta title="Aide | RHConnect Lite" description="Guide d'utilisation et support" />
      <div className="space-y-6">
        <header>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Aide</h1>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
            Retrouvez le guide d&apos;utilisation et les coordonnées du support.
          </p>
        </header>

        <section className="rounded-2xl bg-white p-6 shadow-sm dark:bg-gray-900">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-gray-900 dark:text-white">
            <DocsIcon className="size-5" aria-hidden="true" />
            Guide d&apos;utilisation
          </h2>
          <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">
            Téléchargez le guide d&apos;utilisation pour consulter les étapes de configuration et
            d&apos;utilisation de l&apos;application.
          </p>
          <a
            href={GUIDE_HREF}
            download="Guide d'utilisation.pdf"
            className="mt-4 inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
          >
            <DocsIcon className="size-4" aria-hidden="true" />
            Télécharger le guide (PDF)
          </a>
        </section>

        <section className="rounded-2xl bg-white p-6 shadow-sm dark:bg-gray-900">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-gray-900 dark:text-white">
            <MailIcon className="size-5" aria-hidden="true" />
            Support
          </h2>
          <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">
            Pour toute assistance, contactez le support :
          </p>
          <a
            href="mailto:newbrain02@gmail.com"
            className="mt-3 inline-flex items-center gap-2 text-sm font-medium text-brand-600 hover:underline dark:text-brand-400"
          >
            newbrain02@gmail.com
          </a>
        </section>
      </div>
    </>
  );
}
