import { expect, test } from "vitest";
import { Pin2151ExplorerError } from "../src/Pin2151Explorer.js";

test("an error has a code that a program can compare with", () => {
  const error = new Pin2151ExplorerError("missing-u18", "U18 is missing");
  expect(error).toBeInstanceOf(Error);
  expect(error).toMatchObject({ name: "Pin2151ExplorerError", code: "missing-u18" });
});
