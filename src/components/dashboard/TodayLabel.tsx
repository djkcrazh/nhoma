"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/**
 * Today's date on the VIEWER's own clock ("Tuesday, December 29"). The server cannot know the
 * viewer's time zone, so it renders nothing here and the browser fills it in: server and
 * browser can never disagree, and the day is never the server's.
 */
export function TodayLabel() {
  const text = useSyncExternalStore(
    subscribe,
    () => new Date().toLocaleDateString("en", { weekday: "long", month: "long", day: "numeric" }),
    () => "",
  );
  return <span suppressHydrationWarning>{text}</span>;
}
