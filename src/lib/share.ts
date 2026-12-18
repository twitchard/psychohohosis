// Per-challenge share stories. The share is the *story* of what
// happened — different per challenge, built from data the app already
// has — plus a link back to the site. No "Day N" anywhere.

export const SITE_URL = "https://psychohohosis.com";

/** Wrap one challenge's story into the full share text. */
export function formatShareText(story: string): string {
  return `Psychohohosis — ${story} Can you do better? ${SITE_URL}`;
}

/** Generic fallback for attempts recorded before share stories existed. */
export function fallbackShareText(title: string, outcome: string): string {
  return formatShareText(`${title}. ${outcome}`);
}
