"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const { buildEnv, makeTempDir, removeDir } = require("../helpers/env.js");
const { runCli } = require("../helpers/spawn.js");
const {
  readFile, writeFile, assertExists, assertNotExists, cleanup,
} = require("../helpers/fs.js");

// --- Direct module access (avoids `need()` config requirement for find/index) ---
const indexMod = require("../../bin/index.js");
const findMod = require("../../bin/find.js");

const MCP_PATH = path.resolve(__dirname, "..", "..", "bin", "mcp.js");

function makeFixture(root) {
  const files = {
    // Python backend - catalog
    "apps/backend/catalog/models.py":
      "class Product:\n    def create_product(self):\n        pass\n    def archive_product(self):\n        pass\n\nclass Variant:\n    def __init__(self, product):\n        self.product = product\n",
    "apps/backend/catalog/views.py":
      "class ProductViewSet:\n    def list_products(self):\n        return []\n    def archive(self):\n        pass\n",
    "apps/backend/catalog/serializers.py":
      "class ProductSerializer:\n    class Meta:\n        model = Product\n",
    "apps/backend/catalog/services.py":
      "def allocate_inventory(product, qty):\n    return qty\n",
    "apps/backend/catalog/tests/test_models.py":
      "def test_product_creation():\n    assert Product()\n",
    // Python backend - inventory
    "apps/backend/inventory/models.py":
      "class InventoryItem:\n    def update_stock(self, qty):\n        pass\n",
    "apps/backend/inventory/views.py":
      "class InventoryViewSet:\n    def list_stock(self):\n        return []\n",
    "apps/backend/inventory/services.py":
      "def reserve_stock(item, qty):\n    return qty\n",
    "apps/backend/inventory/tests/test_inventory.py":
      "def test_inventory_reserve():\n    assert reserve_stock\n",
    // Python backend - orders (basket for glossary alias test)
    "apps/backend/orders/basket.py":
      "class Basket:\n    def add_to_basket(self, item):\n        pass\n    def checkout(self):\n        pass\n",
    // TypeScript frontend
    "frontend/src/pages/product/ProductPage.tsx":
      "export class ProductPage {\n  loadProduct(id: string) { return id; }\n}\nexport function viewProduct() {}\n",
    "frontend/src/pages/product/item.tsx":
      "export function ProductItem() { return null; }\n",
    "frontend/src/components/ProductCard.tsx":
      "export function ProductCard({ product }) { return null; }\n",
    "frontend/src/components/VariantSelector.tsx":
      "export function VariantSelector({ variant }) { return null; }\n",
    "frontend/src/api/products.ts":
      "export function fetchProducts() { return []; }\nexport function createProduct() {}\n",
    "frontend/src/api/inventory.ts":
      "export function fetchInventory() { return []; }\n",
    // Ignored / never indexed
    "node_modules/somepkg/index.js": "console.log('ignored');\n",
    "dist/bundle.min.js": "var a=1;".repeat(500) + "\n",
    "package-lock.json": "{}",
    ".env": "SECRET=1\n",
    ".env.local": "SECRET=2\n",
  };
  for (const [rel, content] of Object.entries(files)) {
    writeFile(path.join(root, rel), content);
  }
}

async function initProject(root, env) {
  const res = await runCli(["init", "--agents=claude", "--share=skills", "--no-layers", "--link", "--yes", "--no-backup"], { cwd: root, env });
  assert.strictEqual(res.code, 0, `init failed: ${res.stderr}`);
  return res;
}

// Spawn the MCP server, send JSON-RPC lines, collect parsed stdout objects.
function mcpSession(lines, cwd, env) {
  return new Promise((resolve) => {
    const proc = spawn("node", [MCP_PATH, "--cwd=" + cwd], {
      cwd, env, stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try { proc.kill("SIGTERM"); } catch { }
      resolve({ code: null, stdout, stderr: "\n[TIMEOUT]" });
    }, 15000);
    proc.stdout.on("data", (d) => (stdout += d.toString()));
    proc.on("close", (code) => {
      clearTimeout(timer);
      if (timedOut) return;
      const parsed = [];
      for (const line of stdout.split(/\r?\n/).filter(Boolean)) {
        try { parsed.push(JSON.parse(line)); } catch { parsed.push({ _raw: line, _parseError: true }); }
      }
      resolve({ code: code === null ? -1 : code, stdout, stderr: "", parsed });
    });
    for (const line of lines) proc.stdin.write(line + "\n");
    proc.stdin.end();
  });
}

function rpcRequest(id, method, params) {
  return JSON.stringify({ jsonrpc: "2.0", id, method, params });
}

describe("find feature (project-aware code discovery)", () => {
  test("1. ranks catalog and inventory files first with symbol-labeled ranges", async () => {
    const root = makeTempDir("possum-find-1-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      makeFixture(root);
      const res = await runCli(["find", "add variants to the product catalog and inventory", "--top=6"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `find failed: ${res.stderr}`);
      const out = res.stdout;
      assert.ok(out.includes("catalog") && out.includes("inventory"), `should rank catalog and inventory files, got:\n${out}`);
      assert.ok(/L\d+-\d+\s+\w+/.test(out), `should include symbol-labeled ranges, got:\n${out}`);
      assert.ok(out.includes("Reads ~"), `should report lines read, got:\n${out}`);
    } finally { cleanup(root); cleanupEnv(); }
  });

  test("2. only-generic query returns too-generic message, not noise", async () => {
    const root = makeTempDir("possum-find-2-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      makeFixture(root);
      const res = await runCli(["find", "get data page"], { cwd: root, env });
      assert.strictEqual(res.code, 0);
      const out = res.stdout;
      assert.ok(
        /too generic/i.test(out) || /only generic/i.test(out),
        `should return too-generic message, got:\n${out}`
      );
      assert.ok(!out.includes("models.py") && !out.includes("views.py"), `should not return noise files, got:\n${out}`);
    } finally { cleanup(root); cleanupEnv(); }
  });

  test("3. glossary alias makes cart find basket files; unmatched terms reported", async () => {
    const root = makeTempDir("possum-find-3-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      makeFixture(root);
      await runCli(["glossary", "add", "cart", "basket"], { cwd: root, env });
      const res = await runCli(["find", "cart zipzap", "--top=6"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `find failed: ${res.stderr}`);
      const out = res.stdout;
      assert.ok(out.includes("basket"), `should find basket via cart alias, got:\n${out}`);
      assert.ok(/Not found/.test(out) && out.includes("zipzap"), `should report unmatched zipzap, got:\n${out}`);
    } finally { cleanup(root); cleanupEnv(); }
  });

  test("4. plural/singular and camelCase/snake_case matching", async () => {
    const root = makeTempDir("possum-find-4-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      makeFixture(root);
      const res = await runCli(["find", "products ProductViewSet product_view", "--top=6"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `find failed: ${res.stderr}`);
      const out = res.stdout;
      assert.ok(out.includes("catalog"), `should find catalog files, got:\n${out}`);
      assert.ok(out.includes("Product") || out.includes("ProductViewSet"), `should match product symbols, got:\n${out}`);
    } finally { cleanup(root); cleanupEnv(); }
  });

  test("5. node_modules, dist, lockfiles, and .env are never indexed or printed", async () => {
    const root = makeTempDir("possum-find-5-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      makeFixture(root);
      await initProject(root, env);
      const indexRes = await runCli(["index", "--rebuild", "--stats"], { cwd: root, env });
      assert.strictEqual(indexRes.code, 0, `index failed: ${indexRes.stderr}`);
      const indexPath = path.join(root, ".possum-agent-index.json");
      assertExists(indexPath);
      const indexText = readFile(indexPath);
      for (const bad of ["node_modules", "dist/bundle.min.js", "package-lock.json", "/.env"]) {
        assert.ok(!indexText.includes(bad), `index must not include ${bad}`);
      }
      const findRes = await runCli(["find", "product catalog inventory", "--top=6"], { cwd: root, env });
      assert.strictEqual(findRes.code, 0);
      const out = findRes.stdout;
      for (const bad of ["node_modules", "dist/", "package-lock", ".env"]) {
        assert.ok(!out.includes(bad), `find output must not include ${bad}, got:\n${out}`);
      }
    } finally { cleanup(root); cleanupEnv(); }
  });

  test("6. index updates on edit/add/delete; incremental skips unchanged", async () => {
    const root = makeTempDir("possum-find-6-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      makeFixture(root);
      await initProject(root, env);
      const first = await runCli(["index", "--rebuild", "--stats"], { cwd: root, env });
      assert.strictEqual(first.code, 0);
      assert.ok(/Processed: \d+, Skipped/.test(first.stdout), `expected processed/skipped line, got:\n${first.stdout}`);

      // Second run: everything unchanged -> all skipped (incremental, no --rebuild)
      const second = await runCli(["index", "--stats"], { cwd: root, env });
      assert.strictEqual(second.code, 0);
      const m = /Skipped \(unchanged\): (\d+)/.exec(second.stdout);
      assert.ok(m && +m[1] > 0, `expected unchanged files to be skipped, got:\n${second.stdout}`);

      // Edit a file -> incremental run processes only the changed file
      writeFile(path.join(root, "apps/backend/catalog/services.py"), "def allocate_inventory(product, qty):\n    return qty + 1\n");
      const third = await runCli(["index", "--stats"], { cwd: root, env });
      assert.strictEqual(third.code, 0);
      const p = /Processed: (\d+)/.exec(third.stdout);
      assert.ok(p && +p[1] >= 1, `expected edited file to be processed, got:\n${third.stdout}`);

      // Add a file -> indexed
      writeFile(path.join(root, "apps/backend/catalog/reports.py"), "def weekly_report():\n    return []\n");
      const fourth = await runCli(["index", "--stats"], { cwd: root, env });
      assert.strictEqual(fourth.code, 0);
      const idx = JSON.parse(readFile(path.join(root, ".possum-agent-index.json")));
      assert.ok(idx.files["apps/backend/catalog/reports.py"], "added file should be indexed");

      // Delete a file -> removed from index
      fs.unlinkSync(path.join(root, "apps/backend/catalog/reports.py"));
      const fifth = await runCli(["index", "--stats"], { cwd: root, env });
      assert.strictEqual(fifth.code, 0);
      const idx2 = JSON.parse(readFile(path.join(root, ".possum-agent-index.json")));
      assert.ok(!idx2.files["apps/backend/catalog/reports.py"], "deleted file should be removed from index");
    } finally { cleanup(root); cleanupEnv(); }
  });

  test("7. output stays under 1,600 characters and never contains file contents", async () => {
    const root = makeTempDir("possum-find-7-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      makeFixture(root);
      const res = await runCli(["find", "product catalog inventory variant", "--top=10", "--ranges=5"], { cwd: root, env });
      assert.strictEqual(res.code, 0);
      const out = res.stdout;
      assert.ok(out.length <= 1600, `output too long: ${out.length} chars`);
      // A distinctive content string that must never appear
      assert.ok(!out.includes("def create_product"), "must not print file contents");
    } finally { cleanup(root); cleanupEnv(); }
  });

  test("8. works in a non-Git directory", async () => {
    const root = makeTempDir("possum-find-8-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      makeFixture(root);
      // Ensure no .git exists so the non-Git walker is used
      assertNotExists(path.join(root, ".git"));
      const res = await runCli(["find", "inventory reserve_stock", "--top=6"], { cwd: root, env });
      assert.strictEqual(res.code, 0, `find failed: ${res.stderr}`);
      assert.ok(res.stdout.includes("inventory"), `should work without git, got:\n${res.stdout}`);
    } finally { cleanup(root); cleanupEnv(); }
  });

  test("9. MCP tools/list under 1,500 chars; find_context returns text; missing index built on demand", async () => {
    const root = makeTempDir("possum-find-9-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      makeFixture(root);
      // No index built yet -> find_context must build on demand
      assertNotExists(path.join(root, ".possum-agent-index.json"));
      const res = await mcpSession([
        rpcRequest(1, "initialize", { protocolVersion: "2024-11-05", clientInfo: { name: "codex" } }),
        rpcRequest(2, "tools/list", {}),
        rpcRequest(3, "tools/call", { name: "find_context", arguments: { query: "product catalog inventory" } }),
      ], root, env);
      assert.strictEqual(res.code, 0, `mcp failed: ${res.stderr}`);
      const listResp = res.parsed.find(p => p.id === 2);
      const payload = JSON.stringify({ tools: listResp.result.tools });
      assert.ok(payload.length < 1500, `tools/list payload ${payload.length} chars must be under 1500`);
      const callResp = res.parsed.find(p => p.id === 3);
      assert.ok(callResp.result && !callResp.result.isError, "find_context should return text result");
      assert.ok(typeof callResp.result.content[0].text === "string", "find_context should return text");
      const indexExists = fs.existsSync(path.join(root, ".possum-agent-index.json"));
      assert.ok(indexExists, "missing index should be built on demand by find_context");
    } finally { cleanup(root); cleanupEnv(); }
  });

  test("10. task_plan saves context and task_status shows a Start here: line", async () => {
    const root = makeTempDir("possum-find-10-");
    const { env, cleanup: cleanupEnv } = buildEnv();
    try {
      makeFixture(root);
      await initProject(root, env);
      const planRes = await runCli(["task", "new", "add variants to the product catalog and inventory", "--steps=plan;implement"], { cwd: root, env });
      assert.strictEqual(planRes.code, 0, `task new failed: ${planRes.stderr}`);
      const taskFile = JSON.parse(readFile(path.join(root, ".possum-agent-tasks", "current")));
      const task = JSON.parse(readFile(path.join(root, ".possum-agent-tasks", taskFile.id + ".json")));
      assert.ok(Array.isArray(task.context) && task.context.length > 0, `task_plan should save context, got: ${JSON.stringify(task.context)}`);
      assert.ok(task.context.length <= 6, `task_plan context should store at most top 6 results, got ${task.context.length}`);
      assert.ok(task.context.some(c => /L\d+-\d+/.test(c)), `context entries should include a range, got: ${JSON.stringify(task.context)}`);

      const statusRes = await runCli(["task", "status"], { cwd: root, env });
      assert.strictEqual(statusRes.code, 0);
      assert.ok(/Start here: .* L\d+-\d+/.test(statusRes.stdout), `task_status should show Start here: line, got:\n${statusRes.stdout}`);
    } finally { cleanup(root); cleanupEnv(); }
  });
});
