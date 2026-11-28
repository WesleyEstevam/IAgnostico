import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nativeRequire = createRequire(import.meta.url);
const now = Date.parse("2026-11-28T12:00:00Z");
class TestDate extends Date { constructor(...args) { super(...(args.length ? args : [now])); } static now() { return now; } }

function runtime({ env = {}, fetch = async () => { throw new Error("Unexpected network call"); }, mocks = {} } = {}) {
  const modules = new Map();
  const context = vm.createContext({ process: { env }, fetch, Buffer, AbortSignal, Date: TestDate, console });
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
const configPath = "src/core/ai/config.ts";
const gatewayPath = "src/infrastructure/ai/text-generation.ts";
const pricingPath = "src/core/ai/pricing.ts";
const input = { feature: "chat", promptVersion: "test-v1", instructions: "Paciente fictício: dor desde ontem.", messages: [{ role: "user", content: "Quando começou?" }] };
const usage = { input_tokens: 1000, input_tokens_details: { cached_tokens: 200, cache_write_tokens: 0 }, output_tokens: 100, output_tokens_details: { reasoning_tokens: 30 }, total_tokens: 1100 };
function fixture(override = {}) { return { id: "resp_test", model: "gpt-6-luna", service_tier: "default", status: "completed", output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "A dor começou ontem." }] }], usage, ...override }; }
const json = (payload, status = 200) => new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json", "x-request-id": "req_test" } });
function gatewayHarness({ payload = fixture(), http = 200, count = 1000, env = {}, overrideFetch } = {}) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, ...init, body: JSON.parse(init.body) });
    if (overrideFetch) return overrideFetch(url, init);
    return url.endsWith("/input_tokens") ? json({ input_tokens: count }) : json(payload, http);
  };
  const load = runtime({ env: { AI_PROVIDER: "openai", OPENAI_API_KEY: "fake-test-secret", ...env }, fetch });
  const gateway = load(gatewayPath);
  return { ...gateway, generateText: request => gateway.generateText(request, { beforeDispatch: async () => {}, clientRequestId: "unit-test-attempt" }), load, calls };
}

test("config: defaults, limits, no secret in public config", () => {
  const { getAIConfig } = runtime()(configPath);
  const config = getAIConfig({ OPENAI_API_KEY: "secret" });
  assert.equal(config.model, "gpt-6-luna");
  assert.equal(config.reasoningEffort, "none");
  assert.equal(config.limits.chat.maxInputTokens, 8192);
  assert.equal(config.limits.chat.maxOutputTokens, 256);
  assert.equal(config.limits.diagnosis.maxOutputTokens, 512);
  assert.equal(JSON.stringify(config).includes("secret"), false);
  assert.equal(getAIConfig({ AI_CHAT_MAX_OUTPUT_TOKENS: "384" }).limits.chat.maxOutputTokens, 384);
});
for (const env of [{ AI_PROVIDER: "gemini" }, { AI_MODEL: "../unsafe" }, { AI_CHAT_MAX_OUTPUT_TOKENS: "-1" }, { AI_CHAT_MAX_INPUT_TOKENS: "NaN" }, { AI_DIAGNOSIS_MAX_OUTPUT_TOKENS: "999999" }, { AI_TIMEOUT_MS: "0" }]) {
  test(`config rejects ${JSON.stringify(env)}`, () => assert.throws(() => runtime()(configPath).getAIConfig(env), /Configuração de IA inválida/));
}

test("gateway: preflight, full response contract and no duplicate token costs", async () => {
  const h = gatewayHarness(); const r = await h.generateText(input);
  assert.equal(r.status, "success"); assert.equal(r.text, "A dor começou ontem.");
  assert.equal(h.calls.length, 2); assert.equal(h.calls[0].url.endsWith("/input_tokens"), true);
  assert.equal(h.calls[1].body.max_output_tokens, 256);
  assert.equal(h.calls[1].body.reasoning.effort, "none");
  assert.equal(h.calls[1].body.store, false); assert.equal(h.calls[1].body.truncation, "disabled");
  assert.equal(h.calls[1].body.tools.length, 0);
  assert.equal(r.usage.status, "known"); assert.equal(r.usage.totalTokens, 1100);
  assert.equal(r.usage.reasoningTokens, 30); assert.equal(r.cost.amountUsd, "0.000132000000");
  assert.equal(r.responseId, "resp_test"); assert.equal(r.providerRequestId, "req_test");
  assert.equal(r.modelReturned, "gpt-6-luna"); assert.equal(r.generationSent, true);
  assert.equal(JSON.stringify(r).includes("fake-test-secret"), false);
  assert.equal(JSON.stringify(r.usage).includes("Paciente fictício"), false);
});

test("input exactly at limit allowed; one token over stops generation", async () => {
  const allowed = gatewayHarness({ count: 128, env: { AI_CHAT_MAX_INPUT_TOKENS: "128" } });
  assert.equal((await allowed.generateText(input)).status, "success");
  const blocked = gatewayHarness({ count: 129, env: { AI_CHAT_MAX_INPUT_TOKENS: "128" } });
  const r = await blocked.generateText(input);
  assert.equal(r.errorCode, "input_token_limit"); assert.equal(r.generationSent, false);
  assert.equal(r.cost.status, "not_sent"); assert.equal(blocked.calls.length, 1);
});

test("missing key and oversized payload never call the provider", async () => {
  const missing = gatewayHarness({ env: { OPENAI_API_KEY: "" } });
  assert.equal((await missing.generateText(input)).errorCode, "api_key_missing"); assert.equal(missing.calls.length, 0);
  const large = gatewayHarness();
  assert.equal((await large.generateText({ ...input, instructions: "a".repeat(140000) })).errorCode, "invalid_input"); assert.equal(large.calls.length, 0);
});

test("counting failures never trigger generation", async () => {
  const h = gatewayHarness({ overrideFetch: async () => json({ error: {} }, 429) });
  const r = await h.generateText(input);
  assert.equal(r.status, "not_sent"); assert.equal(r.errorCode, "token_count_failed"); assert.equal(h.calls.length, 1);
});

test("invalid token count is rejected", async () => {
  const h = gatewayHarness({ count: -1 });
  assert.equal((await h.generateText(input)).errorCode, "invalid_token_count"); assert.equal(h.calls.length, 1);
});

test("incomplete response retains billable usage but never exposes partial text", async () => {
  const h = gatewayHarness({ payload: fixture({ status: "incomplete", incomplete_details: { reason: "max_output_tokens" } }) });
  const r = await h.generateText(input);
  assert.equal(r.status, "incomplete"); assert.equal(r.text, null);
  assert.equal(r.errorCode, "max_output_tokens"); assert.equal(r.cost.amountUsd, "0.000132000000");
});

test("refusals and overlong outputs are not surfaced as patient replies", async () => {
  for (const [content, expected] of [[{ type: "refusal", refusal: "refused" }, "refused"], [{ type: "output_text", text: "a".repeat(351) }, "error"]]) {
    const h = gatewayHarness({ payload: fixture({ output: [{ type: "message", role: "assistant", content: [content] }] }) });
    const r = await h.generateText(input); assert.equal(r.status, expected); assert.equal(r.text, null); assert.equal(r.usage.status, "known");
  }
});

test("reasoning/tool messages are excluded; unsafe raw usage fields are dropped", async () => {
  const h = gatewayHarness({ payload: fixture({ output: [{ type: "reasoning", content: [{ type: "output_text", text: "PRIVATE" }] }, ...fixture().output], usage: { ...usage, prompt: "PRIVATE", reasoning_text: "PRIVATE" } }) });
  const r = await h.generateText(input); assert.equal(r.text, "A dor começou ontem."); assert.equal(JSON.stringify(r).includes("PRIVATE"), false);
});

test("HTTP error and lost connection preserve unknown cost; no retry", async () => {
  const h = gatewayHarness({ http: 429, payload: { error: { code: "credit_balance_exhausted", message: "secret-prompt" } } });
  const r = await h.generateText(input); assert.equal(r.status, "error"); assert.equal(r.cost.amountUsd, null); assert.equal(r.usage.status, "unknown"); assert.equal(h.calls.length, 2); assert.equal(JSON.stringify(r).includes("secret-prompt"), false);
  const network = gatewayHarness({ overrideFetch: async (url) => { if (url.endsWith("input_tokens")) return json({ input_tokens: 10 }); throw new TypeError("lost connection"); } });
  const n = await network.generateText(input); assert.equal(n.generationSent, true); assert.equal(n.cost.amountUsd, null); assert.equal(n.status, "error"); assert.equal(network.calls.length, 2);
});

test("timeout after generation is sent remains unknown", async () => {
  const h = gatewayHarness({ env: { AI_TIMEOUT_MS: "1000" }, overrideFetch: async (url, init) => {
    if (url.endsWith("input_tokens")) return json({ input_tokens: 10 });
    await new Promise((resolve) => setTimeout(resolve, 1010));
    init.signal.throwIfAborted();
  } });
  const r = await h.generateText(input); assert.equal(r.status, "timeout"); assert.equal(r.generationSent, true); assert.equal(r.usage.status, "unknown"); assert.equal(r.cost.amountUsd, null);
});

test("missing or inconsistent usage cannot become zero consumption", async () => {
  for (const value of [undefined, { ...usage, total_tokens: 9 }, { ...usage, output_tokens: -1 }]) {
    const r = await gatewayHarness({ payload: fixture({ usage: value }) }).generateText(input);
    assert.equal(r.status, "success"); assert.equal(r.usage.status, "unknown"); assert.equal(r.cost.amountUsd, null);
  }
});

test("missing cache detail and unknown effective tariff remain explicit", async () => {
  const partial = await gatewayHarness({ payload: fixture({ usage: { input_tokens: 10, output_tokens: 5 } }) }).generateText(input);
  assert.equal(partial.cost.status, "partial"); assert.equal(partial.cost.amountUsd, null);
  for (const extra of [{ model: "unpriced-model" }, { service_tier: "priority" }]) {
    const r = await gatewayHarness({ payload: fixture(extra) }).generateText(input); assert.equal(r.cost.status, "unavailable"); assert.equal(r.cost.reason, "pricing_not_found");
  }
});

test("cache writes priced separately; precision and tariff history", () => {
  const load = runtime(); const gateway = load(gatewayPath); const pricing = load(pricingPath);
  const measured = gateway.readOpenAIUsage({ ...usage, input_tokens_details: { cached_tokens: 200, cache_write_tokens: 100 } });
  assert.equal(pricing.estimateAICost(measured, "gpt-6-luna", "default", new TestDate().toISOString()).amountUsd, "0.000134500000");
  const at = "2026-12-01T00:00:00Z";
  const old = { ...pricing.AI_PRICING_VERSIONS[0], effectiveTo: at };
  const next = { ...old, id: "next", effectiveFrom: at, effectiveTo: null, inputPerMillionUsd: "0.20" };
  assert.equal(pricing.resolveAIPricing("gpt-6-luna", "default", "2026-11-30T23:59:59Z", [old, next]).id, old.id);
  assert.equal(pricing.resolveAIPricing("gpt-6-luna", "default", at, [old, next]).id, "next");
  assert.equal(pricing.resolveAIPricing("gpt-6-luna", "default", at, [next, next]), null);
  assert.equal(pricing.resolveAIPricing("gpt-6-luna", "default", "2026-01-01"), null);
});

function adminRuntime(role, authenticated = true) {
  return runtime({ env: { AI_PROVIDER: "openai", OPENAI_API_KEY: "secret" }, mocks: {
    "@/infrastructure/firebase/session": { getCurrentFirebaseUser: async () => authenticated ? { uid: "test" } : null },
    "@/infrastructure/firebase/admin": { getFirebaseAdminFirestore: () => ({ collection: () => ({ doc: () => ({ get: async () => ({ data: () => ({ role }) }) }) }) }) },
    "next/server": { NextResponse: { json: (body, options = {}) => ({ body, status: options.status ?? 200, headers: options.headers }) } },
  } });
}

test("RBAC: superadmin manages AI; admin reads/exports; support/player denied", async () => {
  for (const role of ["superadmin", "admin", "support", "player"]) {
    const load = adminRuntime(role); const admin = load("src/core/admin/admin-service.ts");
    for (const permission of ["ai.usage.read", "ai.usage.export", "ai.settings.manage", "ai.pricing.manage", "ai.reconciliation.manage"]) {
      const allowed = role === "superadmin" || role === "admin" && ["ai.usage.read", "ai.usage.export"].includes(permission);
      if (allowed) await admin.requirePermission(permission);
      else await assert.rejects(admin.requirePermission(permission), (e) => e instanceof admin.AdminAccessError);
    }
  }
});

test("admin configuration route enforces RBAC, disables caching and exposes no keys", async () => {
  for (const role of ["superadmin", "admin", "support", "player"]) {
    const r = await adminRuntime(role)("src/app/api/admin/ai/config/route.ts").GET();
    assert.equal(r.status, ["superadmin", "admin"].includes(role) ? 200 : 403);
    assert.equal(r.headers["Cache-Control"], "private, no-store");
    assert.equal(JSON.stringify(r.body).includes("secret"), false);
    if (r.status === 200) assert.equal(r.body.instrumentation, "durable-v1");
  }
  assert.equal((await adminRuntime("admin", false)("src/app/api/admin/ai/config/route.ts").GET()).status, 403);
});

