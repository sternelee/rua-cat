import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import test from "node:test";

const requiredAssets = [
  "grip-slim",
  "hand-slim",
  "room",
  "kuro",
  "mugi",
  "hana",
  "shiro",
  "hachi",
  "sabi",
  "gray",
  "kiji",
  "siam",
  "ragdoll",
  "siberian",
  "norwegian",
  "kuro-tail",
  "mugi-tail",
  "hana-tail",
  "shiro-tail",
  "hachi-tail",
  "sabi-tail",
  "gray-tail",
  "kiji-tail",
  "siam-tail",
  "ragdoll-tail",
  "siberian-tail",
  "norwegian-tail",
];

test("uses separate maintainable HTML, CSS, and JavaScript sources", async () => {
  const html = await readFile(new URL("./index.html", import.meta.url), "utf8");
  assert.doesNotMatch(html, /id=["']pack["']/);
  assert.match(html, /<link[^>]+href=["']\.\/src\/styles\.css["']/);
  assert.match(
    html,
    /<script[^>]+type=["']module["'][^>]+src=["']\.\/src\/main\.js["']/,
  );

  for (const file of ["./src/styles.css", "./src/main.js"]) {
    assert.ok(
      existsSync(new URL(file, import.meta.url)),
      `${file} should exist`,
    );
  }

  const main = await readFile(
    new URL("./src/main.js", import.meta.url),
    "utf8",
  );
  assert.match(main, /soundButton\.onclick/);
  assert.doesNotMatch(main, /document\.getElementById\(["']pack["']\)/);
});

test("keeps all cats, hand poses, and room assets available", async () => {
  const file = new URL("./src/assets.js", import.meta.url);
  assert.ok(existsSync(file), "src/assets.js should exist");

  const { directory, photos } = await import(file.href);
  for (const name of requiredAssets)
    assert.ok(directory[name], `missing asset: ${name}`);
  assert.equal(photos.length, 513587);
});
