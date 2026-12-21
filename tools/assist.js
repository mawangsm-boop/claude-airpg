#!/usr/bin/env node
// 동행 동료의 쓸 수 있는 능력·자원을 뽑는다 — 보조 GM(동료 담당)에게 넘기는 카드이자, 주 GM의 점검표.
// 60회차 강평 ㄷ: 전투 준비에 이드라의 인도를 GM이 꺼내지 않은 일.
//
// 사용:
//   node tools/assist.js                 동행 동료 전원의 자원 요약 + 보조 능력 후보(전투 준비·대기 장면용)
//   node tools/assist.js card [id ...]   보조 GM 첫 호출용 인물 카드(개성·지식·관계·장비·주문 전부)
//   node tools/assist.js --with nadin    동행 명단에 id를 더한다(at이 낡았을 때) · --without neri 빼기
//   node tools/assist.js turn [id]       전투 중 동료 차례 점검(battle.json) — 곁의 적이면 근접 무기, 모인 적이면 광역 주문,
//                                        쓰러진·위태로운 아군. id를 빼면 동료 토큰 전원(67회차 강평 ㄴ — 나딘 불꽃 화살·리브 손쇠뇌)
//
// 동행 판단: _index.party 중 at이 없거나 '동행'이 들어간 사람 + npcs 중 at에 '동행'이 들어간 사람.
// 파일은 바꾸지 않는다.
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const rj = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), "utf8"));

function load(id) {
  for (const dir of ["state/chars", "state/npcs"]) {
    const f = path.join(ROOT, dir, id + ".json");
    if (fs.existsSync(f)) { const d = JSON.parse(fs.readFileSync(f, "utf8")); return d.char || d.npc || d; }
  }
  return null;
}

const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : null; };
const plus = (opt("--with") || "").split(",").filter(Boolean);
const minus = (opt("--without") || "").split(",").filter(Boolean);
const fileArg = opt("--file");
const mode = args[0] === "card" ? "card" : args[0] === "turn" ? "turn" : "list";
const named = mode !== "list" ? args.slice(1) : [];

const ROSTER = require("./roster.js");
function roster() {
  const ids = ROSTER.companions().filter((c) => !c.minor).map((c) => c.id);
  return [...new Set([...ids, ...plus])].filter((id) => !minus.includes(id));
}
// 단역 모음의 동행(시트 없음) — 이름만 알린다(68회차 강평 ㅁ: 카야 누락)
const minorTag = () => { const m = ROSTER.companions().filter((c) => c.minor && !minus.includes(c.id)); return m.length ? `  · 단역 동행(시트 없음, 장면에 함께 있다): ${m.map((c) => `${c.name}(${c.id})`).join(", ")}` : ""; };

// 전투 준비·대기 장면에서 먼저 꺼낼 만한 것(보조·보호·회복·탐색·통역)
const SUPPORT = /인도|축복|보호|방패|영웅|나무껍질|치유|치료|회복|착한 열매|은신|투명|변신|야수|대지의 가호|탐지|대화|통역|언어|용언어|추적|안개 걸음|빛|어둠 시야|신속|원조|도움|강화|이점/;
const short = (s, n = 70) => (s && s.length > n ? s.slice(0, n) + "…" : s || "");

function mech(c) {
  const sh = c.sheet || {};
  const lines = [];
  const hp = c.hp ? `HP ${c.hp.cur}/${c.hp.max}${c.hp.tmp ? ` (+임시 ${c.hp.tmp})` : ""}` : "";
  lines.push(`${hp} · AC ${sh.ac ?? "?"}${sh.slots ? " · 슬롯 " + sh.slots.map((s) => `${s.lvl}레벨 ${s.cur}/${s.max}`).join(", ") : ""}`);
  const res = (sh.resources || []).map((r) => `${r.n} ${r.cur}/${r.max}`);
  if (res.length) lines.push("자원: " + res.join(" · "));
  const all = [...(c.equipment || []), ...(c.items || [])];
  const eq = [...new Set(all.filter((x) => x.equipped).map((x) => x.item || x.n))];
  if (eq.length) lines.push("장착: " + eq.join(" · "));
  const carry = [...new Set(all.filter((x) => !x.equipped).map((x) => x.item || x.n))].filter((n) => !eq.includes(n));
  if (carry.length) lines.push("소지(장착 아님): " + carry.join(" · "));
  if (sh.attacks) lines.push("공격: " + sh.attacks.map((a) => `${a.n} ${a.atk} ${a.dmg}`).join(" / "));
  return lines;
}

function supportList(c) {
  const sh = c.sheet || {};
  const out = [];
  (sh.cantrips || []).forEach((s) => { if (SUPPORT.test(s.n + (s.d || ""))) out.push(`[소마법] ${s.n} — ${short(s.sum || s.d)}`); });
  (sh.spells || []).forEach((s) => { if (SUPPORT.test(s.n + (s.sum || "") + (s.d || "").slice(0, 120))) out.push(`[${s.t || "주문"}${s.c ? " · " + s.c : ""}] ${s.n} — ${short(s.sum || s.d)}`); });
  (sh.abilities || []).forEach((a) => { if (SUPPORT.test(a.n + (a.sum || "") + (a.d || "").slice(0, 120))) out.push(`[${a.t || "특성"}] ${a.n} — ${short(a.sum || a.d)}`); });
  (sh.resources || []).forEach((r) => { if (r.cur > 0 && SUPPORT.test(r.n + (r.sum || ""))) out.push(`[자원 ${r.cur}/${r.max}] ${r.n} — ${short(r.sum || r.note)}`); });
  return out;
}

const tail = (s, n) => (s && s.length > n ? "…" + s.slice(-n) : s);
const str = (v) => (typeof v === "string" ? v : JSON.stringify(v));

if (mode === "turn") {
  const bf = path.join(ROOT, "state", "battle.json");
  const B = JSON.parse(fs.readFileSync(fileArg ? path.resolve(fileArg) : bf, "utf8")).battle;
  const T = B.tokens || [];
  const alive = (t) => !t.down && !/^0\//.test(String(t.hp || ""));
  const party = (t) => t.side === "pc" || t.side === "ally";
  const D = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
  const hp = (t) => { const m = String(t.hp || "").match(/(\d+)\/(\d+)/); return m ? [+m[1], +m[2]] : null; };
  const foes = T.filter((t) => t.side === "enemy" && alive(t));
  const ids = named.length ? named : T.filter((t) => t.side === "ally" && alive(t)).map((t) => t.id);
  for (const id of ids) {
    const me = T.find((t) => t.id === id); const c = load(id);
    if (!me || !c) { console.log(`[${id}] 판이나 파일에 없음`); continue; }
    const sh = c.sheet || {}; const out = [];
    const adj = foes.filter((f) => D(me, f) <= 1);
    const atks = sh.attacks || [];
    const melee = atks.filter((a) => !/쇠뇌|활|화살|투척|광선/.test(a.n) && !/사거리/.test(a.note || ""));
    if (adj.length) out.push(`곁에 적 ${adj.length}(${adj.map((f) => f.name).join(", ")}) — 근접 무기 먼저${melee.length ? ": " + melee.map((a) => a.n).join(" · ") : ""}. 원거리는 곁에 적이 있어 불리점`);
    /* 광역 주문: 설명에서 '반경 Nm'·'사거리 Nm'을 읽고, 아군 없이 적이 가장 많이 드는 중심을 찾는다 */
    const slots = sh.slots || [];
    const hasSlot = (lv) => slots.some((x) => x.lvl >= lv && x.cur > 0);
    for (const sp of sh.spells || []) {
      const txt = `${sp.sum || ""} ${sp.d || ""}`;
      const r = txt.match(/(?:반경|반지름)\s?(\d+(?:\.\d+)?)\s?m/); if (!r) continue;
      const lv = +(String(sp.t || "").match(/(\d)레벨/) || [0, 0])[1];
      if (lv && !hasSlot(lv)) continue;
      const rc = Math.floor(+r[1] / 1.5);
      const rg = txt.match(/사거리\s?(\d+)\s?m/); const rangeC = rg ? Math.floor(+rg[1] / 1.5) : 0;
      let best = null;
      for (let x = 0; x < (B.cols || 30); x++) for (let y = 0; y < (B.rows || 30); y++) {
        if (D(me, { x, y }) > rangeC) continue;
        const inside = T.filter((t) => alive(t) && D({ x, y }, t) <= rc);
        if (inside.some(party)) continue;
        const n = inside.filter((t) => t.side === "enemy").length;
        if (!best || n > best.n) best = { x, y, n, who: inside.filter((t) => t.side === "enemy").map((t) => t.name) };
      }
      if (best && best.n >= 3) out.push(`⚑ 모인 적 — ${sp.n}(${lv ? lv + "레벨" : "소마법"}, 반경 ${r[1]}m): 중심 (${best.x},${best.y})에 적 ${best.n}(${best.who.join(", ")}), 아군 없음`);
      else if (best && best.n === 2) out.push(`${sp.n}: 아군 없이 적 둘까지 — (${best.x},${best.y}) ${best.who.join(", ")}`);
    }
    const hurt = T.filter((t) => party(t) && t.id !== id).filter((t) => { const h = hp(t); return t.down || (h && h[0] <= h[1] / 4); });
    if (hurt.length) out.push(`위태로운 아군: ${hurt.map((t) => `${t.name} ${t.hp}${t.down ? " 쓰러짐" : ""}`).join(", ")} — 물약·회복 주문을 먼저 볼 것`);
    const res = (sh.resources || []).filter((x) => x.cur > 0).map((x) => `${x.n} ${x.cur}/${x.max}`);
    console.log(`=== ${c.name} (${id}) 차례 점검 ===`);
    (out.length ? out : ["특이점 없음 — code·드라이브대로"]).forEach((l) => console.log("  " + l));
    if (res.length) console.log("  남은 자원: " + res.join(" · "));
  }
} else if (mode === "list") {
  const ids = roster();
  if (!ids.length) { console.log("동행 동료 없음 — --with id로 더할 수 있다"); process.exit(0); }
  console.log(`동행: ${ids.join(", ")}  (낡은 at이면 --with/--without)`);
  if (minorTag()) console.log(minorTag());
  for (const id of ids) {
    const c = load(id); if (!c) { console.log(`[${id}] 없음`); continue; }
    console.log(`\n=== ${c.name} (${id}) ===`);
    mech(c).forEach((l) => console.log("  " + l));
    const sup = supportList(c);
    if (sup.length) { console.log("  먼저 꺼낼 만한 것:"); sup.forEach((l) => console.log("   · " + l)); }
  }
} else {
  const ids = named.length ? named : roster();
  for (const id of ids) {
    const c = load(id); if (!c) { console.log(`[${id}] 없음`); continue; }
    console.log(`=== ${c.name} (${id}) ===`);
    for (const k of ["role", "at", "align", "stance", "voice", "drive", "fear", "spotlight", "comply"]) if (c[k] !== undefined) console.log(`${k}: ${str(c[k])}`);
    if (c.code) console.log(`code.does: ${c.code.does}\ncode.wont: ${c.code.wont}`);
    if (c.knows) console.log(`knows: ${str(c.knows)}`);
    if (c.unknown) console.log(`unknown: ${str(c.unknown)}`);
    if (c.bond) console.log(`bond(최근): ${tail(c.bond, 900)}`);
    if (c.susp !== undefined) console.log(`susp: ${str(c.susp)}`);
    mech(c).forEach((l) => console.log(l));
    const sh = c.sheet || {};
    const sp = [...(sh.cantrips || []).map((s) => `${s.n}(소마법)`), ...(sh.spells || []).map((s) => `${s.n}(${s.t || ""}${s.c ? ", " + s.c : ""})`)];
    if (sp.length) console.log("주문: " + sp.join(" · "));
    const ab = (sh.abilities || []).map((a) => `${a.n}${a.sum ? "(" + a.sum + ")" : ""}`);
    if (ab.length) console.log("특성: " + ab.join(" · "));
    if (sh.languages) console.log("언어: " + str(sh.languages));
    console.log("");
  }
  /* 최근 일 — 동료가 그 자리에 있었는지는 주 GM이 장면 요약에서 밝힌다(시험 호출에서 나온 지적) */
  try {
    const core = rj("state/core.json"), lg = rj("state/log.json");
    const recent = (lg.log || []).filter((e) => e.t === `세션 ${core.session}`).slice(0, 10).reverse();
    if (recent.length) { console.log(`=== 이번 회차 최근 일(오래된 것부터 · 누가 그 자리에 있었는지는 주 GM의 장면 요약을 따른다) ===`); recent.forEach((e) => console.log("- " + e.x)); }
  } catch {}
}
