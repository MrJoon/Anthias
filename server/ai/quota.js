import {command as cliCommand,cliEnv} from '../platform/platform.js'
import { execFile, spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const TIMEOUT_MS = 15000, MAX_BUF = 1048576;
const okPct = (n) => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 100;
const remain = (u) => (okPct(u) ? Math.round((100 - u) * 100) / 100 : undefined);

export function parseClaudeUsage(json) {
  const out = {};
  for (const [key, window] of [["five", json?.five_hour], ["week", json?.seven_day]]) {
    const value = remain(window?.utilization_precise ?? window?.utilization);
    if (value === undefined) continue;
    out[key] = value;
    const at = typeof window.resets_at === "string" ? Date.parse(window.resets_at) : NaN;
    if (Number.isFinite(at)) out[key+"ResetAt"] = at;
  }
  return out;
}

// The one rule for whether a reading shows an AI as used up. Applies to every AI and window.
// A used-up window stops counting once its reset has passed, unless a successful reading was requested after
// that reset. While any used-up window has a future or unknown reset, the AI stays used up.
// `measuredAt` is when that reading was requested; without it, nothing shows it is newer than the reset.
// `reading` is what routing may rely on: the expired zeros are removed, so they count as unknown.
export function quotaState(reading, now=Date.now(), measuredAt=reading?.checkedAt) {
  const spent = [["five","fiveResetAt"], ["week","weekResetAt"], ["planRemaining","planResetAt"]]
    .filter(([key]) => Number.isFinite(reading?.[key]) && reading[key] <= 0);
  const expired = spent.length > 0 && spent.every(([, reset]) => {
    const at = reading[reset];
    return Number.isFinite(at) && at <= now && !(measuredAt >= at);
  });
  if (!expired) return {exhausted:spent.length > 0, stale:false, reading};
  const usable = {...reading};
  for (const [key] of spent) delete usable[key];
  return {exhausted:false, stale:true, resetAt:Math.max(...spent.map(([, reset]) => reading[reset])), reading:usable};
}

const execute = promisify(execFile);
async function readClaudeToken() {
  if (process.platform === "darwin" && process.env.USER) {
    try {
      const { stdout } = await execute("/usr/bin/security", [
        "find-generic-password", "-a", process.env.USER, "-w", "-s", "Claude Code-credentials"
      ], { timeout: 6000, maxBuffer: MAX_BUF });
      const oauth = JSON.parse(stdout)?.claudeAiOauth;
      if (oauth?.accessToken) return oauth;
    } catch {} // Claude Code can also use its credentials file.
  }
  const dir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
  return JSON.parse(await readFile(join(dir, ".credentials.json"), "utf8"))?.claudeAiOauth;
}

const minute = 60000;
const backoff = [5, 10, 30].map(minutes => minutes * minute);

// Cache reads have no side effects. All API requests pass through the same timer.
export function createClaudeReader({
  readToken=readClaudeToken, fetchImpl=fetch, now=Date.now,
  setTimer=setTimeout, clearTimer=clearTimeout, onReading=()=>{}, canRead=()=>true, tokenThreshold=200000
}={}) {
  let active=false, requested=false, pending, timer, last;
  let lastCallAt=-Infinity, retryAt=0, failures=0;
  const empty=Object.freeze({});

  async function load() {
    try {
      const {accessToken, expiresAt} = await readToken() || {};
      if (typeof accessToken !== "string" || !accessToken.trim() ||
          (expiresAt != null && (!Number.isFinite(expiresAt) || expiresAt <= now())) || !active || !canRead()) return;
      // A reading is dated by when its request was sent: an answer that arrives just after a reset may still
      // describe the old window.
      const checkedAt=lastCallAt=now();
      const response = await fetchImpl("https://api.anthropic.com/api/oauth/usage", {
        method: "GET", redirect: "error", signal: AbortSignal.timeout(6000),
        headers: {Authorization: "Bearer " + accessToken, "anthropic-beta": "oauth-2025-04-20"}
      });
      if (response.ok) {
        const reading = parseClaudeUsage(await response.json());
        if (Object.keys(reading).length) return Object.freeze({...reading, checkedAt});
      }
    } catch {} // Never propagate request details or credential errors.
  }

  function wake() {
    clearTimer(timer);
    if (!active || pending) return;
    const resets=[last?.fiveResetAt, last?.weekResetAt].filter(at=>at>lastCallAt);
    const due=requested ? now() : Math.min(lastCallAt+30*minute, ...resets);
    const at=Math.max(due, lastCallAt+2*minute, retryAt);
    if (at>now()) {
      timer=setTimer(wake, at-now());
      timer?.unref?.();
      return;
    }
    if (!canRead()) {
      timer=setTimer(wake, 30*minute);
      timer?.unref?.();
      return;
    }
    // Only the trigger that starts a request receives its fresh result.
    requested=false;
    pending=load().then(reading=>{
      if (!active) return;
      if (reading) {
        last=reading;
        failures=retryAt=0;
        onReading(reading);
      } else {
        requested=true;
        retryAt=now()+backoff[Math.min(failures++,backoff.length-1)];
      }
      return reading;
    }).finally(()=>{
      pending=undefined;
      wake();
    });
    return pending;
  }

  function request() {
    if (!active) return;
    requested=true;
    return wake();
  }
  return {
    start() {
      if (active) return;
      active=true;
      return request();
    },
    stop() {
      active=false;
      clearTimer(timer);
    },
    cached:()=>last ?? empty,
    reason:()=>failures?'failed':undefined,
    task() {
      let callAt=lastCallAt, tokens=0, thresholdRequested=false;
      return {
        report(count, running) {
          if (callAt!==lastCallAt) {
            callAt=lastCallAt;
            tokens=0;
          }
          tokens+=count;
          if (running && !thresholdRequested && tokens>=tokenThreshold) {
            thresholdRequested=true;
            void request();
          }
        },
        limited:request,
        finish:request
      };
    }
  };
}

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

function run(cmd, args, stdin, setup, subcommand=args[0]) {
  return new Promise((resolve) => {
    let child, done = false;
    let stderr='';
    const finish = (reading = {}, reason) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      for (const s of [child?.stdin, child?.stdout, child?.stderr]) try { s?.destroy(); } catch {}
      try { if (child && child.exitCode === null && child.signalCode === null) child.kill("SIGKILL"); } catch {}
      resolve({reading,reason:reason ?? (Object.keys(reading).length?undefined:'failed')});
    };
    const timer = setTimeout(finish, TIMEOUT_MS);
    timer.unref?.();
    try { child = spawn(...cliCommand(cmd,args), {windowsHide:true, env: cliEnv(), stdio: [stdin, "pipe", "pipe"] }); } catch { return finish(); }
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", chunk=>{if(stderr.length<4096)stderr+=chunk.slice(0,4096-stderr.length)});
    for (const s of [child, child.stdout, child.stderr]) s?.on("error", () => finish());
    child.stdin?.on("error", () => {});
    child.on("close", code=>{
      const unsupported=code!==0&&new RegExp(`(?:unknown|unrecognized|invalid) (?:subcommand|command)[: ]+['"]?${subcommand}(?=['"\\s]|$)`,'i').test(stderr);
      if(unsupported)finish({},'unsupported');
    });
    setup(child, finish);
  });
}

const readGemini = () => run("agy", ["usage"], "ignore", (child, finish) => {
  let buf = "";
  child.stdout.on("data", (c) => { if ((buf += c).length > MAX_BUF) finish(); });
  child.on("close", (code) => finish(code === 0 ? parseGemini(buf) : {}));
});

// Plans differ in their windows: a paid plan has five hours and a week, a free plan
// can have a single 30-day window. Place each by its length, not its position.
const codexSlot = (limit, fallback) => {
  const mins = limit?.windowDurationMins;
  if (!Number.isFinite(mins) || mins <= 0) return fallback;
  if (mins <= 6 * 60) return "five";
  if (mins <= 8 * 24 * 60) return "week";
  return "plan";
};
export function parseCodexLimits(rl) {
  const out = {};
  for (const [limit, fallback] of [[rl?.primary, "five"], [rl?.secondary, "week"]]) {
    const left = remain(limit?.usedPercent), slot = codexSlot(limit, fallback);
    const key = slot === "plan" ? "planRemaining" : slot;
    if (left === undefined || out[key] !== undefined) continue;
    out[key] = left;
    const at = limit?.resetsAt;
    if (Number.isFinite(at) && at > 0) out[slot + "ResetAt"] = at < 1e12 ? at * 1000 : at;
  }
  return out;
}

const readCodex = () => run("codex", ["app-server"], "pipe", (child, finish) => {
  let buf = "";
  const send = (m) => { try { child.stdin.write(`${JSON.stringify(m)}\n`); } catch { finish(); } };
  const onLine = (line) => {
    let m;
    try { m = JSON.parse(line); } catch { return; }
    if (!m || typeof m !== "object" || m.method !== undefined) return;
    if (m.id === 1 && m.error) return finish();
    if (m.id !== 2) return;
    // Some versions may reject an unknown method as an invalid request instead of -32601.
    if (m.error) return finish({},m.error.code===-32601||
      /unknown variant\W+account\/rateLimits\/read\b/i.test(m.error.message)?'unsupported':'failed');
    finish(parseCodexLimits(m.result?.rateLimits));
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
},'usage');

export async function readQuota(names=["Codex","Claude","Gemini","Grok"], claude) {
  const readers={Codex:readCodex,Gemini:readGemini,Grok:readGrok};
  if(claude)readers.Claude=()=>({reading:claude.cached(),reason:claude.reason()});
  const rows=await Promise.all(names.map(async name=>[
    name,Object.hasOwn(readers,name)?await readers[name]():{reading:{},reason:'unsupported'}
  ]));
  return {
    quota:Object.fromEntries(rows.filter(([,result])=>Object.keys(result.reading).length).map(([name,result])=>[name,result.reading])),
    quotaReasons:Object.fromEntries(rows.filter(([,result])=>result.reason).map(([name,result])=>[name,result.reason]))
  };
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
