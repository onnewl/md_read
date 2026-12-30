import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** 将 npm 仓库简写转为公开链接，避免将本地路径或带凭据的地址写入发布包。 */
function repositoryUrl({ name, repository }) {
  const source = typeof repository === "string" ? repository : repository?.url ?? "";
  const url = source.replace(/^git\+/, "").replace(/^(git|http):\/\//, "https://").replace(/\.git$/, "");
  const github = /^(?:github:)?([\w.-]+\/[\w.-]+)$/.exec(url);
  if (github) return "https://github.com/" + github[1];
  if (/^https:\/\/(?:github\.com|code\.haverbeke\.berlin)\/[\w./-]+$/.test(url)) return url;
  return "https://www.npmjs.com/package/" + name;
}

/** 从包内许可证文件确认缺失的 MIT 声明。无法确认时中止，保留原清单供复核。 */
function resolveLicense(entry, directory) {
  if (entry.license && entry.license !== "Unknown") return entry.license;
  // khroma 等依赖只在随包文件中提供许可，沿用旧清单的星号标识推断来源。
  const text = readFileSync(join(directory, "license"), "utf8");
  if (/^The MIT License \(MIT\)\s/.test(text)) return "MIT*";
  throw new Error("需要核对依赖许可证 " + entry.name);
}

// 复用启动脚本的 pnpm，避免从 PATH 调用另一个版本。子命令失败时不能覆盖已有清单。
const pnpm = process.env.npm_execpath;
if (!pnpm || !process.env.npm_config_user_agent?.startsWith("pnpm/")) {
  throw new Error("请运行 pnpm license:check");
}
const [executable, ...args] = /\.[cm]?js$/i.test(pnpm) ? [process.execPath, pnpm] : [pnpm];
const inventory = JSON.parse(execFileSync(executable, [...args, "licenses", "list", "--prod", "--json"], {
  encoding: "utf8",
  maxBuffer: 8 * 1024 * 1024
}));
const rows = new Map();
const missing = new Set(Object.keys(JSON.parse(readFileSync("package.json", "utf8")).dependencies));

// pnpm 按许可证和包名合并多个版本，逐个读取元数据，避免错误地共用首个版本的仓库链接。
for (const entry of Object.values(inventory).flat()) {
  for (const directory of entry.paths) {
    const pkg = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));
    if (pkg.name !== entry.name || !entry.versions.includes(pkg.version)) {
      throw new Error("依赖清单与安装目录不匹配 " + entry.name);
    }
    missing.delete(pkg.name);
    const id = `${pkg.name}@${pkg.version}`;
    rows.set(id, `- [${id}](${repositoryUrl(pkg)}) - ${resolveLicense(entry, directory)}`);
  }
}

if (missing.size) throw new Error("生产依赖清单缺少 " + [...missing].join(", "));
const lines = [...rows.keys()].sort().map((id) => rows.get(id));
writeFileSync("THIRD_PARTY_LICENSES.md", lines.join("\n") + "\n", "utf8");
