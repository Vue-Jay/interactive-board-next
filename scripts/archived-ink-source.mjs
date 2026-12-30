// Historic fixture modules are deliberately excluded from production src.
import {existsSync, readFileSync} from "node:fs";
export function readArchivedInkSource(name, suffix=".ts") {
  const relative = name.split("/").pop() + suffix;
  const archived = new URL("../tests/fixtures/archive-vnext/" + relative, import.meta.url);
  const source = existsSync(archived) ? archived : new URL("../src/" + relative, import.meta.url);
  // The vm fixture requires dependencies by basename; real Vite imports
  // preserve their complete path. Normalize only for these isolated tests.
  return readFileSync(source, "utf8").replaceAll("../../../src/", "./");
}
