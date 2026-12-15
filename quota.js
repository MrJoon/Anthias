import {command as cliCommand} from './platform.js'
import { spawn } from "node:child_process";
import { cliEnv } from './runner.js'

const TIMEOUT_MS = 15000, MAX_BUF = 1048576;
const okPct = (n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 100;
const remain = (u) => (okPct(u) ? Math.round((100 - u) * 100) / 100 : undefined);

export function parseGemini(text) {
  const out = {};
  if (typeof text !== "string") return out;
  for (const line of text.split(/\r?\n/)) {
    const [provider, label, raw, reset] = line.split("\t").map((s) => s.trim());
    const m = provider === "Gemini Models" && raw && /^(\d+(?:\.\d+)?)%$/.exec(raw);
    const val = m ? Number(m[1]) : NaN;
    if (!okPct(val)) continue;
    const key = label === "Five Hour Limit Remaining" ? "five" : label === "Weekly Limit Remaining" ? "week" : null;
    if (!key) continue;
    out[key] = val;
    if (Number.isFinite(Date.parse(reset))) out[key+"ResetAt"] = Date.parse(reset);
  }
  return out;
}

function run(cmd, args, stdin, setup) {
  return new Promise((resolve) => {
    let child, done = false;
    const finish = (res = {}) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      for (const s of [child?.stdin, child?.stdout]) try { s?.destroy(); } catch {}
      try { if (child && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL"); } catch {}
      resolve(res);
    };
    const timer = setTimeout(finish, TIMEOUT_MS);
    timer.unref?.();
    try { child = spawn(...cliCommand(cmd,args), {windowsHide:true, env: cliEnv(), stdio: [stdin, "pipe", "ignore"] }); } catch { return finish(); }
    child.stdout.setEncoding("utf8");
    for (const s of [child, child.stdout]) s?.on("error", () => finish());
    child.stdin?.on("error", () => {});
    setup(child, finish);
  });
}

const readGemini = () => run("agy", ["usage"], "ignore", (child, finish) => {
  let buf = "";
  child.stdout.on("data", (c) => { if ((buf += c).length > MAX_BUF) finish(); });
  child.on("close", (code) => finish(code === 0 ? parseGemini(buf) : {}));
});

const readCodex = () => run("codex", ["app-server"], "pipe", (child, finish) => {
  let buf = "";
  const send = (m) => { try { child.stdin.write(`${JSON.stringify(m)}\n`); } catch { finish(); } };
  const onLine = (line) => {
    let m;
    try { m = JSON.parse(line); } catch { return; }
    if (!m || typeof m !== "object" || m.method !== undefined) return;
    if (m.id === 1 && m.error) return finish();
    if (m.id !== 2) return;
    if (m.error) return finish();
    const rl = m.result?.rateLimits;
    const five = remain(rl?.primary?.usedPercent), week = remain(rl?.secondary?.usedPercent);
    const out = { ...(five !== undefined && { five }), ...(week !== undefined && { week }) };
    for (const [key, limit] of [["five", rl?.primary], ["week", rl?.secondary]]) {
      const at = limit?.resetsAt;
      if (out[key] != null && Number.isFinite(at) && at > 0) out[key+"ResetAt"] = at < 1e12 ? at * 1000 : at;
    }
    finish(out);
  };
  child.stdout.on("data", (c) => {
    if ((buf += c).length > MAX_BUF) return finish();
    const lines = buf.split("\n");
    buf = lines.pop();
    for (const l of lines) if (l.trim()) onLine(l.trim());
  });
  child.on("close", () => { if (buf.trim()) onLine(buf.trim()); finish(); });
  send({ id: 1, method: "initialize", params: { clientInfo: { name: "anthias", version: "1" } } });
  send({ method: "initialized" });
  send({ id: 2, method: "account/rateLimits/read", params: {} });
});

// Grok's plan allowance has no fixed duration in some accounts. Keep it
// separate from the five-hour and weekly windows used for comparisons.
export function parseGrokQuota(text) {
  try {
    const {status,usedPercent,resetsAt}=JSON.parse(text);
    if(status!=="ok"||!okPct(usedPercent))return {};
    const out={planRemaining:remain(usedPercent)};
    const at=typeof resetsAt==="string"?Date.parse(resetsAt):NaN;
    if(Number.isFinite(at))out.planResetAt=at;
    return out;
  } catch{return {}}
}
const readGrok = () => run("grok", ["--no-auto-update","usage","--json"], "ignore", (child,finish)=>{
  let buf="";
  child.stdout.on("data",c=>{if((buf+=c).length>MAX_BUF)finish()});
  child.on("close",code=>finish(code===0?parseGrokQuota(buf):{}));
});

export async function readQuota(names=["Codex","Gemini","Grok"]) {
  const readers={Codex:readCodex,Gemini:readGemini,Grok:readGrok};
  const rows=await Promise.all(Object.entries(readers).filter(([name])=>names.includes(name))
    .map(async([name,read])=>[name,await read()]));
  return Object.fromEntries(rows.filter(([,data])=>Object.keys(data).length));
}

// Only show a change that can be observed in the same five-hour allowance.
export function quotaChange(before,after,steps,windowKey='five'){
  const result={}
  for(const {name} of steps){
    const start=before[name]?.[windowKey],end=after[name]?.[windowKey]
    const reset=windowKey+'ResetAt'
    if(before[name]?.[reset]&&after[name]?.[reset]&&before[name][reset]!==after[name][reset])continue
    if(okPct(start)&&okPct(end)&&start>end)result[name]=Math.round((start-end)*100)/100
  }
  return result
}
