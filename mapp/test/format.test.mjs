/**
 * src/utils/format.ts 的单测（node --test，不引入测试框架）。
 *
 * format.ts 不依赖 Taro，Node 可以直接 import .ts（类型擦除：22.6+ 要加
 * --experimental-strip-types，23+ 默认开启）；没有这个能力的旧版本 Node 整组跳过。
 * 运行时 Node 会提示 MODULE_TYPELESS_PACKAGE_JSON（建议加 "type": "module"），忽略即可：
 * Taro 的 babel.config.js / eslintrc.ts 是 CommonJS，mapp/package.json 不能加。
 */
import assert from "node:assert/strict";
import test from "node:test";

const noTs = process.features.typescript
  ? false
  : "当前 Node 不能直接运行 .ts（需要 22.6+ 并开启类型擦除）";
const format = () => import("../src/utils/format.ts");

test("rankText：有名次输出「第 N 名」，否则用兜底文案", { skip: noTs }, async () => {
  const { rankText } = await format();
  assert.equal(rankText(1), "第 1 名");
  assert.equal(rankText(128), "第 128 名");
  assert.equal(rankText(null), "还没上榜");
  assert.equal(rankText(undefined), "还没上榜");
  assert.equal(rankText(0), "还没上榜");
  assert.equal(rankText(-3), "还没上榜");
  assert.equal(rankText(null, "先来一局"), "先来一局");
  assert.equal(rankText(7, "先来一局"), "第 7 名");
});

test("compactNumber：万 / 亿缩写，非法输入按 0", { skip: noTs }, async () => {
  const { compactNumber } = await format();
  assert.equal(compactNumber(0), "0");
  assert.equal(compactNumber(9999), "9999");
  assert.equal(compactNumber(10000), "1万");
  assert.equal(compactNumber(12345), "1.2万");
  assert.equal(compactNumber(1e8), "1亿");
  assert.equal(compactNumber(234567890), "2.3亿");
  assert.equal(compactNumber(NaN), "0");
  assert.equal(compactNumber(undefined), "0");
});

test("formatCountdown：向上取整到秒，输出 m:ss", { skip: noTs }, async () => {
  const { formatCountdown } = await format();
  assert.equal(formatCountdown(0), "0:00");
  assert.equal(formatCountdown(1), "0:01");
  assert.equal(formatCountdown(61_000), "1:01");
  assert.equal(formatCountdown(600_000), "10:00");
  assert.equal(formatCountdown(-5_000), "0:00");
});
