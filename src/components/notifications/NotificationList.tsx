"use client";

import { useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { EarTag } from "@/components/ui/EarTag";
import {
  dismissNotificationAction,
  markAllNotificationsReadAction,
  markNotificationReadAction,
} from "@/server/actions";
import { Icon } from "@/components/ui/NhomaIcons";
import { formatDay } from "@/lib/domain/dates";
import type { ActionResult } from "@/server/actions";

interface Item {
  id: string;
  type: string;
  severity: string;
  message: string;
  pigTag: string | null;
  readAt: string | null;
  createdAt: string;
}

const FILTERS = [
  { key: "", label: "All" },
  { key: "critical", label: "Critical" },
  { key: "warning", label: "Warnings" },
  { key: "success", label: "Opportunities" },
  { key: "info", label: "Info" },
];

// "Now" for relative times. The server has no clock the browser would agree with, so the first
// render (server, and the browser's hydration pass) shows the date instead; once mounted the
// browser switches to "5m ago" and refreshes it every minute. No Date.now() during render.
const subscribeMinute = (cb: () => void) => {
  const t = setInterval(cb, 60_000);
  return () => clearInterval(t);
};
const minuteNow = () => Math.floor(Date.now() / 60_000) * 60_000;
const serverNow = () => null;

function relTime(iso: string, now: number | null) {
  if (now === null) return formatDay(iso, { month: "short", day: "numeric", year: "numeric" }, "en");
  const mins = Math.floor((now - new Date(iso).getTime()) / 60000);
  if (mins < 60) return `${Math.max(mins, 1)}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

export function NotificationList({ notifications }: { notifications: Item[] }) {
  const router = useRouter();
  const now = useSyncExternalStore(subscribeMinute, minuteNow, serverNow);
  const [filter, setFilter] = useState("");

  // Every action: say so when it fails (never a silent click), and always refresh the list.
  async function act(fn: () => Promise<ActionResult<unknown>>, success?: string) {
    try {
      const r = await fn();
      if (!r.ok) toast.error(r.error);
      else if (success) toast.success(success);
    } catch {
      toast.error("Could not reach the server. Check your connection and try again.");
    } finally {
      router.refresh();
    }
  }
  const items = filter ? notifications.filter((n) => n.severity === filter) : notifications;
  const unread = notifications.filter((n) => !n.readAt).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Alerts</h1>
          <p className="mt-0.5 text-sm text-ink-soft">
            {notifications.length} open · {unread} unread
          </p>
        </div>
        {unread > 0 && (
          <button
            className="btn btn-secondary btn-sm"
            onClick={() => act(() => markAllNotificationsReadAction())}
          >
            Mark all read
          </button>
        )}
      </div>

      <div className="chip-row">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            className={`rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
              filter === f.key
                ? "border-accent bg-accent-soft text-accent"
                : "border-rule-strong text-ink-soft hover:text-ink"
            }`}
            onClick={() => setFilter(f.key)}
          >
            {f.label}
          </button>
        ))}
      </div>

      {items.length === 0 ? (
        <div className="card px-6 py-14 text-center">
          <div className="mx-auto flex h-11 w-11 items-center justify-center text-ok">
            <Icon.Check size={26} />
          </div>
          <p className="mt-2 font-display font-semibold">All clear</p>
          <p className="mt-1 text-sm text-ink-faint">Nothing needs your attention in this view.</p>
        </div>
      ) : (
        <ul className="space-y-2">
          {items.map((n) => (
            <li
              key={n.id}
              className={`alert-stripe alert-stripe--${n.severity} card flex flex-wrap items-center gap-x-3 gap-y-2 py-3 pl-5 pr-4 ${
                n.readAt ? "opacity-70" : ""
              }`}
            >
              {/* Phones: message on its own row, tag and actions underneath */}
              <div className="min-w-0 basis-full sm:flex-1 sm:basis-0">
                <p className="text-sm">{n.message}</p>
                <p className="mt-0.5 font-tag text-[10px] uppercase tracking-wider text-ink-faint">
                  {n.type.replaceAll("_", " ").toLowerCase()} · {relTime(n.createdAt, now)}
                  {!n.readAt && <span className="ml-2 font-bold text-accent">● new</span>}
                </p>
              </div>
              {n.pigTag && <EarTag tagId={n.pigTag} />}
              <div className="ml-auto flex gap-1">
                {!n.readAt && (
                  <button
                    className="btn btn-ghost btn-sm"
                    onClick={() => act(() => markNotificationReadAction(n.id))}
                  >
                    Read
                  </button>
                )}
                <button
                  className="btn btn-ghost btn-sm text-ink-faint"
                  title="Dismiss"
                  onClick={() => act(() => dismissNotificationAction(n.id), "Dismissed")}
                >
                  <Icon.Close size={13} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
