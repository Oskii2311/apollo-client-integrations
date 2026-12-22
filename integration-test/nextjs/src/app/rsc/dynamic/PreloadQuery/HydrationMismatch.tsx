"use client";

/**
 * Renders different text on the server and in the browser, so that React
 * discards the server HTML and renders on the client during hydration.
 */
export function HydrationMismatch() {
  return <p>{typeof window === "undefined" ? "server text" : "client text"}</p>;
}
