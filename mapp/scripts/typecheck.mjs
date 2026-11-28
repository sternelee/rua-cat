/**
 * 轻量类型检查：跑一遍 tsc，只把 src/ 与 types/ 下的报错当成失败。
 *
 * node_modules 里 Taro 自带的 .d.ts 本身就有一批类型错误（缺 react-native、@types/node
 * 的声明），它们不影响构建 —— Taro 用 esbuild/babel 转译，不做类型检查 —— 所以直接
 * 过滤掉；业务代码里的报错（拼错的名字、重复声明、漏导入、未使用的变量等）才要拦。
 *
 * 用法：node scripts/typecheck.mjs（pnpm typecheck）
 */
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// 只有业务代码要负责，node_modules 里第三方声明文件的报错不算
const owned = (file) => /^(src|types)\//.test(file);
// 形如 src/pages/spcat/index.tsx(91,3): error TS2304: Cannot find name 'holdingRef'.
const diagnostic = /^([^(]+)\(\d+,\d+\): error (TS\d+): (.*)$/;

const run = spawnSync(
  process.execPath,
  [
    join(root, "node_modules", "typescript", "bin", "tsc"),
    "--noEmit",
    "--pretty",
    "false",
    "-p",
    "tsconfig.json",
  ],
  { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
);

if (run.error) {
  console.error(
    `tsc 没能启动：${run.error.message}\n先在 mapp/ 下执行 pnpm install。`,
  );
  process.exit(1);
}

const output = `${run.stdout}${run.stderr}`;
const lines = output.split(/\r?\n/);
const failures = [];
let ignored = 0;
let failed = 0;
let current = null;
for (const line of lines) {
  const match = diagnostic.exec(line);
  if (match) {
    // 多行诊断（如 TS2322）的续行缩进两格，跟着首行走
    current = owned(match[1]) ? failures : null;
    if (current) failed += 1;
    else ignored += 1;
  } else if (!line.startsWith("  ")) {
    // 空行、tsc 末尾的 "Found N errors" 汇总等：一段诊断到此结束
    current = null;
  }
  if (current) current.push(line);
}

if (ignored + failed === 0 && run.status !== 0) {
  // 一条诊断都没有却失败了：tsc 自己没跑起来（配置错误等），原样输出看原因
  console.error(output.trim());
  process.exit(run.status ?? 1);
}
if (failures.length > 0) {
  console.error(
    `类型检查失败：src/、types/ 下 ${failed} 处报错\n\n${failures.join("\n")}`,
  );
  process.exit(1);
}
console.log(
  `类型检查通过：src/、types/ 下没有报错（已忽略 node_modules 里 Taro 自带类型的 ${ignored} 处报错）`,
);
