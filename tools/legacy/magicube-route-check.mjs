const base = "http://127.0.0.1:9004";
const res = await fetch(base + "/magicube/balance", { method: "GET" });
console.log("GET /magicube/balance ->", res.status, JSON.stringify(Object.fromEntries(res.headers)));
console.log("body:", (await res.text()).slice(0, 200));
