"use client";

import { useState } from "react";
import { Icon } from "@/components/ui/NhomaIcons";

/**
 * A small dismissible notice shown on the dashboard after a non-admin was turned away from
 * Settings (the page redirects to /dashboard?forbidden=1). Dismissing it also drops the query
 * string, so a reload does not bring it back.
 */
export function ForbiddenNotice({ message }: { message: string }) {
  const [shown, setShown] = useState(true);
  if (!shown) return null;
  return (
    <div
      role="status"
      className="card flex items-center gap-3 border-l-4 px-4 py-3 text-sm"
      style={{ borderLeftColor: "var(--due)" }}
    >
      <p className="min-w-0 flex-1">{message}</p>
      <button
        type="button"
        className="btn btn-ghost btn-sm -my-1 -mr-2 px-2"
        aria-label="Dismiss"
        onClick={() => {
          setShown(false);
          const url = new URL(window.location.href);
          url.searchParams.delete("forbidden");
          window.history.replaceState(null, "", url.pathname + url.search + url.hash);
        }}
      >
        <Icon.Close className="nhoma-icon" size={14} />
      </button>
    </div>
  );
}
