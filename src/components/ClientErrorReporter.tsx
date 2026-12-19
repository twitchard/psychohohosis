"use client";

import { useEffect } from "react";

/**
 * Reports client-side JavaScript errors to the server so they land in
 * Vercel's Runtime Logs (stdout). The app is mostly tested on mobile
 * Safari, which has no dev tools, so an uncaught error or an unhandled
 * promise rejection in the browser would otherwise be invisible.
 *
 * Listens for `error` (window.onerror) and `unhandledrejection`, and
 * POSTs a small JSON payload to /api/client-errors (fire-and-forget,
 * sendBeacon when available so it still goes out during page unload).
 * Renders nothing. Deduplicates identical messages within 5 seconds so a
 * looping error can't flood the logs.
 */
export default function ClientErrorReporter() {
  useEffect(() => {
    const lastSent = new Map<string, number>();

    function report(payload: Record<string, unknown>) {
      const key = `${payload.type}:${payload.message}`;
      const now = Date.now();
      if (now - (lastSent.get(key) ?? 0) < 5000) return;
      lastSent.set(key, now);
      try {
        const body = JSON.stringify({
          ...payload,
          url: window.location.href,
          userAgent: navigator.userAgent,
        });
        if (navigator.sendBeacon) {
          navigator.sendBeacon(
            "/api/client-errors",
            new Blob([body], { type: "application/json" }),
          );
        } else {
          void fetch("/api/client-errors", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body,
            keepalive: true,
          });
        }
      } catch {
        // The reporter must never throw.
      }
    }

    function onError(event: ErrorEvent) {
      report({
        type: "error",
        message: event.message || "(unknown error)",
        stack: event.error instanceof Error ? event.error.stack : undefined,
        source: event.filename || undefined,
        lineno: event.lineno || undefined,
        colno: event.colno || undefined,
      });
    }

    function onRejection(event: PromiseRejectionEvent) {
      const reason = event.reason;
      report({
        type: "unhandledrejection",
        message:
          reason instanceof Error
            ? reason.message
            : typeof reason === "string"
              ? reason
              : `Unhandled rejection: ${String(reason)}`,
        stack: reason instanceof Error ? reason.stack : undefined,
      });
    }

    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);

  return null;
}
