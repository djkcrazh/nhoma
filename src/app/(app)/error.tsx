"use client";

import { useEffect } from "react";
import Link from "next/link";

// A page that throws (a bad address, a database hiccup) lands here instead of a white screen.
// The sidebar and top bar stay, because this boundary sits inside the app layout.
export default function AppError({
  error,
  unstable_retry,
}: {
  error: Error & { digest?: string };
  unstable_retry: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="card mx-auto max-w-lg space-y-3 p-6 text-center" role="alert">
      <h1 className="font-display text-lg font-bold">Something went wrong</h1>
      <p className="text-sm text-ink-soft">
        This page could not be shown. Try again; if it keeps happening, go back to the overview.
      </p>
      {error.digest && <p className="font-tag text-[11px] text-ink-faint">ref {error.digest}</p>}
      <div className="flex justify-center gap-2 pt-1">
        <button type="button" className="btn btn-primary" onClick={() => unstable_retry()}>
          Try again
        </button>
        <Link href="/dashboard" className="btn btn-secondary">
          Back to overview
        </Link>
      </div>
    </div>
  );
}
