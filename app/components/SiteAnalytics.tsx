"use client";

import { useEffect } from "react";
import { redactAnalyticsUrl } from "@/lib/securityRules";

type VaEvent = { type: string; url: string };
type Va = (command: string, arg: unknown) => void;

declare global {
  interface Window {
    va?: Va;
    vaq?: unknown[][];
  }
}

/**
 * Vercel Web Analytics (cookieless page-view counts, Vercel → Analytics), wired up
 * by hand: the @vercel/analytics package only does this same queue + script, and its
 * optional peer deps don't install cleanly alongside vitest's vite.
 *
 * beforeSend is queued *before* the script loads, so no page view ever leaves with a
 * teacher link's ?code= or a /submit, /hub token in it; admin pages aren't counted.
 * Only on Vercel production builds; the script 404s anywhere else.
 */
export default function SiteAnalytics() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production") return;
    if (document.querySelector("script[data-site-analytics]")) return;

    window.va =
      window.va ||
      function (...args: unknown[]) {
        (window.vaq = window.vaq || []).push(args);
      };
    window.va("beforeSend", (event: VaEvent) => {
      const url = redactAnalyticsUrl(event.url);
      return url ? { ...event, url } : null;
    });

    const script = document.createElement("script");
    script.src = "/_vercel/insights/script.js";
    script.defer = true;
    script.dataset.siteAnalytics = "";
    document.head.appendChild(script);
  }, []);

  return null;
}
