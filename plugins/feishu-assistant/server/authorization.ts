import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { pluginHome, python } from "./environment.js";

const program = `import base64,io,json,os,sys
os.umask(0o077)
import qrcode
from larkx.auth import QrLogin,LarkAuth
from larkx.region import get_region
from larkx import accounts
flow=QrLogin(get_region('feishu'))
buf=io.BytesIO()
qrcode.make(flow.qr_content).save(buf,format='PNG')
print("QR "+base64.b64encode(buf.getvalue()).decode(),flush=True)
ok,_=flow.wait(timeout=100,on_status=lambda status,step: print("SCANNED",flush=True) if status==2 else None)
if not ok: sys.exit(3)
auth=LarkAuth('default')
flow.finish(auth)
print('OK '+json.dumps([str(auth.user_id),accounts.display_name('default')]),flush=True)`;
type Stage =
  | "idle"
  | "starting"
  | "waiting"
  | "scanned"
  | "expired"
  | "failed"
  | "done"
  | "applying";
export class Authorization {
  state = { attempt: "", stage: "idle" as Stage, image: "", message: "" };
  private child: ReturnType<typeof spawn> | null = null;
  finishing: Promise<void> | null = null;
  get pending() {
    return ["starting", "waiting", "scanned", "applying"].includes(this.state.stage);
  }
  cancel() {
    if (this.finishing) throw Error("正在完成账号切换");
    this.state = { attempt: "", stage: "idle", image: "", message: "" };
    this.child?.kill();
    this.child = null;
  }
  start(apply: (uid: string, name: string, dir: string) => Promise<void>) {
    if (this.pending) throw Error("已有授权进行中，请完成或取消后重试");
    const dir = mkdtempSync(join(pluginHome(), "qr-"));
    const state = (this.state = {
      attempt: randomUUID(),
      stage: "starting" as Stage,
      image: "",
      message: "",
    });
    const child = spawn(python(), ["-u", "-c", program], {
      env: { ...process.env, LARKX_HOME: dir },
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 140000,
    });
    this.child = child;
    let result: [string, string] | undefined;
    createInterface({ input: child.stdout }).on("line", (line: string) => {
      if (this.state !== state) return;
      if (/^QR [A-Za-z0-9+/=]{1,32000}$/.test(line)) {
        state.image = "data:image/png;base64," + line.slice(3);
        state.stage = "waiting";
      } else if (line === "SCANNED") state.stage = "scanned";
      else if (line.startsWith("OK ")) {
        try {
          const v = JSON.parse(line.slice(3));
          if (
            Array.isArray(v) &&
            typeof v[0] === "string" &&
            /^\d{1,32}$/.test(v[0]) &&
            typeof v[1] === "string"
          )
            result = [v[0], v[1].slice(0, 120)];
        } catch {}
      }
    });
    child.on("error", () => {});
    child.on("close", (code) => {
      const clean = () => rmSync(dir, { recursive: true, force: true });
      if (this.state !== state) {
        clean();
        return;
      }
      this.child = null;
      state.image = "";
      if (code !== 0 || !result) {
        state.stage = code === 3 ? "expired" : "failed";
        state.message =
          code === 3 ? "二维码已过期或授权已取消" : "无法完成飞书授权，请检查环境和网络后重试";
        clean();
        return;
      }
      state.stage = "applying";
      this.finishing = (async () => {
        try {
          await apply(...result!, dir);
          state.stage = "done";
        } catch {
          state.stage = "failed";
          state.message = "保存账号失败，请重新授权";
        } finally {
          clean();
          this.finishing = null;
        }
      })();
    });
    return state;
  }
}
