import fs from "node:fs";
import vm from "node:vm";

const dir = "C:/Users/17584/Documents/deepseek-harness/default-workspace/plugins/free-quota-view";
const src = fs.readFileSync(dir + "/client.js", "utf8");

// 1) compile as a plain script (this is how the page evaluates a client bundle)
try {
  new vm.Script(src, { filename: "client.js" });
  console.log("client.js: compiles OK, bytes=" + Buffer.byteLength(src));
} catch (e) {
  console.log("client.js: SYNTAX ERROR " + e.message);
}

// 2) no key may live in the bundle: the client half goes through the same-origin
//    host route (renderer CSP is connect-src 'self', and the bundle gets shared).
const leaked = fs.readdirSync(dir)
  .filter((f) => /\.(js|json|yml|svg|md)$/i.test(f))
  .filter((f) => { try { return /ms-[0-9a-f]{8}-/.test(fs.readFileSync(dir + "/" + f, "utf8")); } catch { return false; } });
console.log("key in bundle files:", leaked.length ? "LEAK " + leaked.join(",") : "none (good)");
console.log("client uses host route:", src.includes("/magicube/balance"), "| direct modelscope fetch:", /fetch\(\s*['"]https:\/\/modelscope/.test(src));
console.log("secrets file:", fs.existsSync(process.env.USERPROFILE + "/.dsh/secrets/modelscope.key") ? "present" : "MISSING");
const hostSrc = fs.readFileSync(dir + "/index.js", "utf8");
console.log("host route + ttl:", hostSrc.includes("webServer.register"), hostSrc.includes("TTL_MS"));

// 3) host half parses as ESM
const host = fs.readFileSync(dir + "/index.js", "utf8");
try {
  new vm.SourceTextModule(host);
  console.log("index.js: ESM OK");
} catch (e) {
  if (String(e).includes("SourceTextModule")) {
    // vm module api unavailable without flag: fall back to a naive check
    console.log("index.js: " + (host.includes("export function apply") ? "contains export function apply (vm api unavailable)" : "MISSING apply"));
  } else console.log("index.js: SYNTAX ERROR " + e.message);
}

// 4) manifest + patch shape
const pkg = JSON.parse(fs.readFileSync(dir + "/package.json", "utf8"));
console.log("pkg name=" + pkg.name + " client=" + JSON.stringify(pkg.dsh.client) + " patch=" + pkg.dsh.bundle.patch);
console.log("exports=" + Object.keys(pkg.exports).join(","));
console.log("files=" + pkg.files.join(","));
console.log("patch yml:\n" + fs.readFileSync(dir + "/cordis.patch.yml", "utf8"));
console.log("locale en meta keys=" + Object.keys(JSON.parse(fs.readFileSync(dir + "/locale/en.json", "utf8")).meta).join(","));
console.log("locale zh meta keys=" + Object.keys(JSON.parse(fs.readFileSync(dir + "/locale/zh.json", "utf8")).meta).join(","));
const svg = fs.readFileSync(dir + "/icon.svg", "utf8");
console.log("icon bytes=" + Buffer.byteLength(svg) + " hasStyleTag=" + /<style|onclick|foreignObject|<text/.test(svg));
