import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

function lastErrorLine(err: unknown): string {
  const stderr =
    typeof err === "object" && err !== null && "stderr" in err
      ? String((err as { stderr?: unknown }).stderr ?? "")
      : "";
  const lines = stderr.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (line) return line.slice(0, 180);
  }
  return "";
}

export function replaceRuntimeLink(root: string, dir: string, link = dir + ".link") {
  const target = join(root, "runtime");
  const backup = dir + ".prev";
  symlinkSync(dir, link);
  let backedUp = false;
  try {
    if (existsSync(target) && lstatSync(target).isDirectory()) {
      renameSync(target, backup);
      backedUp = true;
    }
    renameSync(link, target);
  } catch (err) {
    if (backedUp && !existsSync(target) && existsSync(backup)) {
      renameSync(backup, target);
    }
    throw err;
  }
  if (backedUp) {
    rmSync(backup, { recursive: true, force: true });
  }
}
export const pluginHome = () =>
  process.env.PASEO_FEISHU_HOME ||
  join(process.env.PASEO_HOME || join(homedir(), ".paseo"), "feishu-assistant");
export function python() {
  const paths = ["runtime", "venv"].map((name) => join(pluginHome(), name, "bin/python"));
  return process.env.PASEO_FEISHU_PYTHON || paths.find((p) => existsSync(p)) || "python3";
}
const probe =
  "import sys; assert sys.version_info >= (3,9); from larkx.auth import QrLogin,LarkAuth; from larkx.listener import Listener; import qrcode,PIL; from importlib.metadata import version; print(version('larkx'))";
export class Environment {
  installing: Promise<void> | null = null;
  error = "";
  async check() {
    const exe = python();
    const version = await run(exe, ["--version"], { timeout: 5000 })
      .then((r) => r.stdout.trim())
      .catch(() => "");
    const lark = version
      ? await run(exe, ["-c", probe], { timeout: 10000 })
          .then((r) => r.stdout.trim())
          .catch(() => "")
      : "";
    return {
      python: version,
      lark,
      installing: !!this.installing,
      error: lark ? "" : this.error,
    };
  }
  async install() {
    if (this.installing) return;
    this.error = "";
    this.installing = this.setup()
      .catch((e) => {
        this.error = e.message;
      })
      .finally(() => {
        this.installing = null;
      });
  }
  private async setup() {
    if ((await this.check()).lark) return;
    if (process.env.PASEO_FEISHU_PYTHON)
      throw Error("请修复主机指定的 PASEO_FEISHU_PYTHON，或取消此设置后重试");
    const root = pluginHome();
    mkdirSync(root, { recursive: true, mode: 0o700 });
    const dir = mkdtempSync(join(root, "runtime-"));
    const exe = join(dir, "bin/python");
    const link = dir + ".link";
    try {
      await run("python3", ["-m", "venv", dir], { timeout: 45000 }).catch(() => {
        throw Error("无法创建 Python 环境，请在该主机安装 Python 3.9+ 和 venv");
      });
      const archive = join(root, "release", "larkx-cbad6ad.tar.gz");
      let source =
        "git+ssh://git@code.byted.org/fengfeng.ffrank/LarkAgentX.git@cbad6ad62b05a970461985cb18ab48d483165a45";
      if (existsSync(archive)) {
        if (
          createHash("sha256").update(readFileSync(archive)).digest("hex") !==
          "d2e7e8f8e77941758ea7d9eee8ec78283983c9a6d3215ebcfb9da1dea17923d8"
        )
          throw Error("LarkAgentX 安装包校验失败");
        source = archive;
      }
      await run(
        exe,
        [
          "-m",
          "pip",
          "--disable-pip-version-check",
          "install",
          "--no-input",
          "--timeout",
          "45",
          source,
        ],
        {
          timeout: 300000,
          maxBuffer: 2 ** 20,
          env: {
            ...process.env,
            GIT_TERMINAL_PROMPT: "0",
            GIT_SSH_COMMAND: "ssh -o BatchMode=yes",
          },
        },
      ).catch((err) => {
        const detail = lastErrorLine(err);
        throw Error(
          "安装失败，请检查主机访问依赖源和代码仓库的权限后重试" +
            (detail ? `（${detail}）` : ""),
        );
      });
      await run(exe, ["-c", probe], { timeout: 10000 }).catch(() => {
        throw Error("安装后的 LarkAgentX 无法载入");
      });
      replaceRuntimeLink(root, dir, link);
    } catch (e) {
      rmSync(link, { force: true });
      rmSync(dir, { recursive: true, force: true });
      throw e;
    }
  }
}
