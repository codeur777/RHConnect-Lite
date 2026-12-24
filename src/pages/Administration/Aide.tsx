import { useState } from "react";
import GuideWeb from "../../components/aide/GuideWeb";
import PageMeta from "../../components/common/PageMeta";
import { DocsIcon, DownloadIcon, MailIcon } from "../../icons";

const GUIDE_HREF = "/" + encodeURIComponent("Guide d'utilisation.pdf");

export default function Aide() {
  const [guideOuvert, setGuideOuvert] = useState(false);

  return (
    <>
      <PageMeta title="Aide | RHConnect Lite" description="Guide d'utilisation et support" />
      <div className="space-y-6">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Aide</h1>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              Retrouvez le guide d&apos;utilisation et les coordonnées du support.
            </p>
          </div>
          <a
            href={GUIDE_HREF}
            download="Guide d'utilisation.pdf"
            className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200 dark:hover:bg-gray-800"
          >
            <DownloadIcon className="size-4" aria-hidden="true" />
            Télécharger le guide (PDF)
          </a>
        </header>

        <section className="rounded-2xl bg-white p-6 shadow-sm dark:bg-gray-900">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-gray-900 dark:text-white">
            <DocsIcon className="size-5" aria-hidden="true" />
            Guide d&apos;utilisation
          </h2>
          <p className="mt-2 text-sm text-gray-600 dark:text-gray-300">
            Consultez le guide directement dans l&apos;application, avec son sommaire à gauche et
            l&apos;accès rapide à chaque chapitre, ou téléchargez-le au format PDF.
          </p>
          <button
            type="button"
            onClick={() => setGuideOuvert(true)}
            className="mt-5 inline-flex items-center gap-2 rounded-lg bg-brand-600 px-6 py-3 text-base font-semibold text-white shadow-sm hover:bg-brand-700"
          >
            <DocsIcon className="size-5" aria-hidden="true" />
            Consulter le guide
          </button>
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

      {guideOuvert && <GuideWeb onFermer={() => setGuideOuvert(false)} />}
    </>
  );
}
