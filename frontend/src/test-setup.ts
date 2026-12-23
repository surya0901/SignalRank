import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// The page is kept in the address, which jsdom carries over from one test to the next.
afterEach(() => window.history.replaceState(null, "", "/"));
