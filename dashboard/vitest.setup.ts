import "@testing-library/jest-dom/vitest"
import { cleanup } from "@testing-library/react"
import { afterEach } from "vitest"

// Testing Library only cleans up by itself when test globals are on; they are not here.
afterEach(cleanup)

// jsdom has no matchMedia. recharts' tooltip (3.11+) listens to prefers-reduced-motion through it; tests that
// need a particular answer still set their own.
if (typeof window !== "undefined" && typeof window.matchMedia !== "function") {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
}
