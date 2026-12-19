import "@testing-library/jest-dom/vitest";
import { beforeEach, vi } from "vitest";

beforeEach(() => {
  window.history.replaceState({}, "", "/login");
  vi.stubGlobal("scrollTo", vi.fn());
});
