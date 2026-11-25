import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import test from "node:test";

const moduleExports = {
  "./src/audio.js": ["Purr"],
  "./src/moonlight.js": ["drawMoonlight"],
  "./src/photos.js": ["readPhoto"],
  "./src/proportions.js": ["Proportions"],
  "./src/cats/index.js": [
    "CoatSurface",
    "CoatOutline",
    "CatTail",
    "TailPhoto",
    "TailSocket",
    "OverheadCat",
  ],
  "./src/hands/index.js": [
    "sleeveReach",
    "HandLayer",
    "OverheadHand",
    "TailHand",
    "HandChange",
    "FurContact",
  ],
};

test("defines domain modules with explicit exports", async () => {
  for (const [file, names] of Object.entries(moduleExports)) {
    const url = new URL(file, import.meta.url);
    assert.ok(existsSync(url), `${file} should exist`);
    const module = await import(url.href);
    for (const name of names) {
      assert.equal(
        typeof module[name],
        "function",
        `${file} should export ${name}`,
      );
    }
  }
});

test("keeps the main entry focused on orchestration", async () => {
  const main = await readFile(
    new URL("./src/main.js", import.meta.url),
    "utf8",
  );
  assert.ok(
    main.split("\n").length < 950,
    "main.js should contain fewer than 950 lines",
  );
  for (const path of Object.keys(moduleExports)) {
    const relative = path.replace("./src/", "./");
    assert.ok(main.includes(relative), `main.js should import ${relative}`);
  }
});
