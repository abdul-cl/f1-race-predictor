import { useEffect, useState } from "react";

import { tick } from "../lib/media";

const SITE = "Gridcast: F1 race predictions";

/** The browser tab's title for a page (and the default, for pages that don't set one). */
export function usePageTitle(title: string | null | undefined) {
  useEffect(() => {
    document.title = title ? `${title} | Gridcast` : SITE;
  }, [title]);
}

/**
 * Share the page you're on. On a phone it opens the phone's own share sheet (Instagram, WhatsApp,
 * Messages...); elsewhere it copies the link. The link shows the page's headline and circuit when
 * it's pasted (backend/app/share.py draws it).
 */
export function ShareButton({ title, text, className = "" }: { title: string; text?: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 2200);
    return () => window.clearTimeout(t);
  }, [copied]);

  const share = async () => {
    tick();
    const url = window.location.href;
    if (navigator.share) {
      try {
        await navigator.share({ title, text, url });
      } catch {
        // closed without sharing
      }
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      window.prompt("Copy this link", url);
    }
  };

  return (
    <button type="button" onClick={share} className={`btn btn-ghost ${className}`}>
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        <path d="M8 1.75v8.5M4.75 5 8 1.75 11.25 5" />
        <path d="M3 8.25v4.5c0 .83.67 1.5 1.5 1.5h7c.83 0 1.5-.67 1.5-1.5v-4.5" />
      </svg>
      <span aria-live="polite">{copied ? "Link copied" : "Share"}</span>
    </button>
  );
}
