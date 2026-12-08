import React from "react";
import GridShape from "../../components/common/GridShape";
import { Link } from "react-router";
import ThemeTogglerTwo from "../../components/common/ThemeTogglerTwo";

export default function AuthLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="relative p-6 bg-white z-1 dark:bg-gray-900 sm:p-0">
      <div className="relative flex flex-col justify-center w-full h-screen lg:flex-row dark:bg-gray-900 sm:p-0">
        {children}
        <div className="items-center hidden w-full h-full lg:w-1/2 bg-brand-950 dark:bg-white/5 lg:grid">
          <div className="relative flex items-center justify-center z-1">
            {/* <!-- ===== Common Grid Shape Start ===== --> */}
            <GridShape />
            <div className="flex flex-col items-center max-w-xs">
              <Link
                to="/"
                aria-label="RHConnect Lite"
                className="mb-6 block rounded-2xl bg-white px-6 py-4 shadow-lg"
              >
                <img
                  width={261}
                  height={135}
                  src="/images/logo/rhconnect-lite.png"
                  alt="RHConnect Lite"
                  className="h-20 w-auto"
                />
              </Link>
              <p className="text-center text-gray-400 dark:text-white/60">
                Pointage local et synchronisation vers Google Sheets.
              </p>
            </div>
          </div>
        </div>
        <div className="fixed z-50 hidden bottom-6 right-6 sm:block">
          <ThemeTogglerTwo />
        </div>
      </div>
    </div>
  );
}
