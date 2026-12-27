import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Must be set before the modules are loaded.
const dir = mkdtempSync(join(tmpdir(), "pos-print-"));
process.env.DB_PATH = join(dir, "test.db");

const { db } = await import("../src/db/connection.js");
const { runMigrations } = await import("../src/db/migrate.js");
const { printReceipt, getPrinterStatus } = await import("../src/services/printService.js");

const output = join(dir, "printer.bin"); // the "printer" is a file
const setting = (k, v) =>
  db.prepare("INSERT INTO settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(k, v);

before(async () => {
  await runMigrations();
  setting("printer_address", output);
  db.exec("INSERT INTO transactions (id, ref_no, total) VALUES (1, 'TXN-1', 10)");
});

after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test("receipts print by default and not while printing is switched off", async () => {
  setting("printer_enabled", "false");
  await printReceipt(1);
  assert.equal(existsSync(output), false);
  assert.equal((await getPrinterStatus()).reason, "disabled");

  db.exec("DELETE FROM settings WHERE key='printer_enabled'");
  await printReceipt(1);
  assert.equal(existsSync(output), true);
  assert.notEqual((await getPrinterStatus()).reason, "disabled");
});
