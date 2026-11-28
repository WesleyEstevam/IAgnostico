import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nativeRequire = createRequire(import.meta.url);
const now = Date.parse("2026-11-28T12:00:00Z");
class TestDate extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } }
export function runtime({ env = {}, fetch = async () => { throw new Error("Unexpected network call"); }, mocks = {} } = {}) {
  const modules = new Map();
  const context = vm.createContext({ process: { env }, fetch, Buffer, AbortSignal, URL, URLSearchParams, Response, Date: TestDate, console });
  function load(filename) {
    const resolved = path.resolve(root, filename);
    if (modules.has(resolved)) return modules.get(resolved).exports;
    const loadedModule = { exports: {} };
    modules.set(resolved, loadedModule);
    const require = (name) => {
      if (name in mocks) return mocks[name];
      if (name === "server-only") return {};
      if (name.startsWith("@/")) return load(`src/${name.slice(2)}.ts`);
      if (name.startsWith(".")) return load(`${path.relative(root, path.resolve(path.dirname(resolved), name))}.ts`);
      return nativeRequire(name);
    };
    const js = ts.transpileModule(fs.readFileSync(resolved, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
    vm.runInContext(`(function(require,module,exports){${js}\n})`, context)(require, loadedModule, loadedModule.exports);
    return loadedModule.exports;
  }
  return load;
}
