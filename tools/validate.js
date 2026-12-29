#!/usr/bin/env node
/* 베릭스 캠페인 state 검증기
 *
 * 사용법: node tools/validate.js        (커밋 직전에 한 번 돌린다)
 *
 * 오류(ERROR)가 하나라도 있으면 종료 코드 1로 끝난다 — 이 상태로 커밋하면
 * 핸드북이 깨지거나 서술에 잘못된 수치가 섞인다.
 * 경고(WARN)는 커밋을 막지 않지만, 방치하면 나중에 오류가 된다.
 */
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { execSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const S = (...p) => path.join(ROOT, "state", ...p);

const errors = [];
const warns = [];
const err = (where, msg) => errors.push(`${where}: ${msg}`);
const warn = (where, msg) => warns.push(`${where}: ${msg}`);

function readJSON(rel, { required = true } = {}) {
  const file = path.join(ROOT, rel);
  if (!fs.existsSync(file)) {
    if (required) err(rel, "파일이 없습니다");
    return null;
  }
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    err(rel, "JSON 파싱 실패 — " + e.message);
    return null;
  }
}

/* ---------- 공통 검사 ---------- */
function checkDupIds(rel, arr, label, altKey) {
  if (!Array.isArray(arr)) return;
  const seen = new Map();
  arr.forEach((o, i) => {
    let key = null;
    if (o && typeof o === "object") {
      if (o.id !== undefined) key = "id:" + o.id;
      else if (o.n !== undefined) key = "n:" + o.n;
      else if (altKey && o[altKey] !== undefined) key = altKey + ":" + o[altKey];
    }
    if (key === null) {
      warn(rel, `${label}[${i}] 에 id도 n도 없습니다 — 병합·삭제 대상 지정이 불가능합니다`);
      return;
    }
    if (seen.has(key)) err(rel, `${label} 중복 키 ${key} (${seen.get(key)}번째와 ${i}번째)`);
    else seen.set(key, i);
  });
}

function checkHP(rel, hp, who) {
  if (!hp || typeof hp !== "object") return err(rel, `${who}: hp 객체가 없습니다`);
  for (const k of ["cur", "max"]) {
    if (typeof hp[k] !== "number") return err(rel, `${who}: hp.${k}가 숫자가 아닙니다 (${JSON.stringify(hp[k])})`);
  }
  if (hp.cur > hp.max) err(rel, `${who}: hp.cur(${hp.cur})이 hp.max(${hp.max})보다 큽니다`);
  if (hp.cur < 0) err(rel, `${who}: hp.cur이 음수입니다 (${hp.cur})`);
  if (hp.tmp !== undefined && typeof hp.tmp !== "number") err(rel, `${who}: hp.tmp가 숫자가 아닙니다`);
}

const RECHARGE = ["long", "short", "turn"];
function checkSheet(rel, sheet) {
  if (!sheet) return;
  checkDupIds(rel, sheet.resources, "sheet.resources");
  checkDupIds(rel, sheet.abilities, "sheet.abilities");
  (sheet.resources || []).forEach((r) => {
    if (typeof r.cur !== "number" || typeof r.max !== "number") err(rel, `자원 ${r.id}: cur/max가 숫자가 아닙니다`);
    else if (r.cur > r.max) err(rel, `자원 ${r.id}: cur(${r.cur})이 max(${r.max})를 넘습니다`);
    if (!RECHARGE.includes(r.recharge)) err(rel, `자원 ${r.id}: recharge 값이 유효하지 않습니다 (${r.recharge})`);
  });
}

/* v2.32 "쓸 수 있는 것" 카드용 필드: act(행동 종류) · res(횟수를 나눠 쓰는 자원 id) · sum(한 줄 요약).
   act 값이 틀리면 카드에서 사라지고, res가 없는 자원을 가리키면 남은 횟수가 비어 보인다. */
const ACTS = new Set(["action", "bonus", "reaction", "trigger", "passive"]);
function checkActs(rel, lists, resources, { pc = false } = {}) {
  const resIds = new Set((resources || []).map((r) => r.id));
  for (const [label, arr] of Object.entries(lists)) {
    (arr || []).forEach((x) => {
      const who = `${label} ${x.id || x.n}`;
      if (x.act !== undefined && !ACTS.has(x.act)) err(rel, `${who}: act 값이 유효하지 않습니다 (${x.act}) — action|bonus|reaction|trigger|passive`);
      if (x.res !== undefined && !resIds.has(x.res)) err(rel, `${who}: res(${x.res})가 자원 목록에 없습니다`);
      if (pc && x.act && !x.sum) warn(rel, `${who}: act는 있는데 sum(한 줄 요약)이 없습니다 — 카드에 설명 앞부분이 잘려 나옵니다`);
    });
  }
  if (pc) (resources || []).forEach((r) => {
    if (!r.sum) warn(rel, `자원 ${r.id}: sum(플레이어용 한 줄)이 없습니다 — 자원 카드에 GM 기록만 접혀 보입니다`);
  });
}

const ITEM_CATS = new Set(["weapon", "accessory", "consumable", "trinket", "misc"]);
function checkItems(rel, items) {
  checkDupIds(rel, items, "items");
  (items || []).forEach((it) => {
    if (!it.n) err(rel, `소지품 ${it.id || "?"}: 이름은 n, 수량은 q, 설명은 d에 적습니다 (name·qty·desc로 적으면 화면에 안 나옵니다)`);
    if (!it.id) return;
    if (!it.cat) warn(rel, `아이템 ${it.id}에 cat이 없습니다 — 획득 시점에 지정하는 것이 규칙입니다`);
    else if (!ITEM_CATS.has(it.cat)) err(rel, `아이템 ${it.id}의 cat이 유효하지 않습니다: ${it.cat}`);
    if (it.charge) {
      const c = it.charge;
      if (typeof c.cur !== "number" || typeof c.max !== "number") err(rel, `아이템 ${it.id}의 charge.cur/max가 숫자가 아닙니다`);
      else if (c.cur > c.max) err(rel, `아이템 ${it.id}의 charge.cur(${c.cur})이 max(${c.max})를 넘습니다`);
      if (!RECHARGE.includes(c.recharge)) err(rel, `아이템 ${it.id}의 charge.recharge 값이 유효하지 않습니다: ${c.recharge}`);
    }
  });
}

/* ---------- core.json (세션 헤더) ---------- */
const core = readJSON("state/core.json");
if (core) {
  if (core.pc) err("state/core.json", "pc 객체가 남아 있습니다 — 베릭스의 단일 출처는 state/chars/verrix.json입니다");
  if (typeof core.session !== "number") warn("state/core.json", "session이 숫자가 아닙니다");
  for (const k of ["arc", "place", "checkpoint"]) if (!core[k]) warn("state/core.json", `${k}가 비어 있습니다`);
}

/* ---------- 캐릭터 파일 ---------- */
const idx = readJSON("state/chars/_index.json");
if (idx) {
  const seenIds = new Set();
  const loadChar = (rel, id) => {
    const o = readJSON(rel);
    if (!o) return null;
    if (!o.char) { err(rel, '{"char":{...}} 래핑이 아닙니다'); return null; }
    const c = o.char;
    if (!c.id) err(rel, "char.id가 없습니다");
    else if (c.id !== id) err(rel, `char.id(${c.id})가 인덱스의 id(${id})와 다릅니다`);
    if (seenIds.has(id)) err("state/chars/_index.json", `id ${id}가 인덱스에 두 번 있습니다`);
    seenIds.add(id);
    return c;
  };

  if (!idx.pc) err("state/chars/_index.json", "pc가 지정되지 않았습니다");
  else {
    const rel = `state/chars/${idx.pc}.json`;
    const pc = loadChar(rel, idx.pc);
    if (pc) {
      checkHP(rel, pc.hp, "pc");
      checkItems(rel, pc.items);
      checkDupIds(rel, pc.feats, "feats");
      checkDupIds(rel, pc.spells, "spells");
      checkActs(rel, { 주문: pc.spells, 특성: pc.feats, 자원: pc.resources, 아이템: pc.items }, pc.resources, { pc: true });
      if (pc.slots && pc.slots.cur > pc.slots.max) err(rel, `슬롯 cur(${pc.slots.cur})이 max(${pc.slots.max})를 넘습니다`);
    }
  }

  (idx.party || []).forEach((id) => {
    const rel = `state/chars/${id}.json`;
    const c = loadChar(rel, id);
    if (!c) return;
    checkHP(rel, c.hp, id);
    checkSheet(rel, c.sheet);
    if (c.sheet) checkActs(rel, { 주문: c.sheet.spells, 소마법: c.sheet.cantrips, 특성: c.sheet.abilities, 자원: c.sheet.resources, 아이템: c.items }, c.sheet.resources);
    ["cantrips", "spells", "abilities"].forEach((k) => (((c.sheet || {})[k]) || []).forEach((x, i) => { if (!x || !x.n) err(rel, `sheet.${k}[${i}]: {n,t,d} 꼴이 아닙니다 — 화면에 undefined로 나옵니다`); }));
    if (c.items === undefined) warn(rel, "items 배열이 없습니다 — 맡긴 물건을 기록할 자리가 없습니다");
    else checkItems(rel, c.items);
    if (!c.sheet) warn(rel, "sheet가 없습니다 — 핸드북에 스탯·자원이 표시되지 않습니다");
    for (const f of ["align", "voice", "code", "drive", "bond"])
      if (!c[f]) warn(rel, `${f}(개성 필드)가 없습니다 — 동료가 전투 유닛으로만 쓰이기 쉽습니다`);
    if (c.code && (!c.code.does || !c.code.wont)) warn(rel, "code에 does/wont 두 줄이 모두 있어야 판단 기준이 됩니다");
    if (!c.susp) warn(rel, "susp(의심도)가 없습니다");
    else if (typeof c.susp.cur !== "number" || typeof c.susp.max !== "number") err(rel, "susp.cur/max가 숫자가 아닙니다");
    else if (c.susp.cur > c.susp.max) err(rel, `susp.cur(${c.susp.cur})이 max(${c.susp.max})를 넘습니다`);
    (c.equipment || []).forEach((e, i) => { if (!e.slot) warn(rel, `equipment[${i}]에 slot이 없습니다`); });
  });

  (idx.npcs || []).forEach((id) => {
    const rel = `state/npcs/${id}.json`;
    const c = loadChar(rel, id);
    if (!c) return;
    if (!c.name) warn(rel, "name이 비어 있습니다 — 관계 탭에 이름 없이 표시됩니다");
    if (!c.voice) warn(rel, "voice(말투)가 없습니다 — 대사를 즉석으로 지어내게 됩니다");
    if (!c.role && !c.trait) warn(rel, "role·trait가 모두 비어 있습니다 — 인물 정보가 사실상 없습니다");
  });

  if (idx.npcMinor) {
    const rel = `state/npcs/${idx.npcMinor}.json`;
    const mf = readJSON(rel);
    if (mf) {
      if (!Array.isArray(mf.npcs)) err(rel, '{"npcs":[...]} 래핑이 아닙니다');
      else {
        checkDupIds(rel, mf.npcs, "npcs");
        mf.npcs.forEach((n) => {
          if (!n.name) warn(rel, `${n.id}: name이 비어 있습니다`);
          if (seenIds.has(n.id)) err(rel, `${n.id}는 개별 파일로도 있습니다 — 관계 탭에 두 번 나옵니다`);
        });
      }
    }
  }

  /* 인덱스에 없는 파일은 핸드북이 읽지 않는다 — 조용히 사라지는 것을 막는다 */
  const listed = new Set([idx.pc, ...(idx.party || [])]);
  for (const f of fs.existsSync(S("chars")) ? fs.readdirSync(S("chars")) : []) {
    if (!f.endsWith(".json") || f === "_index.json") continue;
    if (!listed.has(f.replace(/\.json$/, ""))) warn("state/chars", `${f}은 _index.json에 없어 읽히지 않습니다`);
  }
  const listedN = new Set([...(idx.npcs || []), idx.npcMinor]);
  for (const f of fs.existsSync(S("npcs")) ? fs.readdirSync(S("npcs")) : []) {
    if (!f.endsWith(".json")) continue;
    if (!listedN.has(f.replace(/\.json$/, ""))) warn("state/npcs", `${f}은 _index.json에 없어 읽히지 않습니다`);
  }
}

/* ---------- threads / log ---------- */
const threadsFile = readJSON("state/threads.json");
if (threadsFile) {
  const th = threadsFile.threads;
  if (!Array.isArray(th)) err("state/threads.json", '{"threads":[...]} 래핑이 아닙니다');
  else {
    checkDupIds("state/threads.json", th, "threads", "t");
    th.forEach((t, i) => {
      if (!t.id) warn("state/threads.json", `threads[${i}] "${t.t}"에 id가 없습니다`);
      if (t.st && !["open", "resolved"].includes(t.st))
        err("state/threads.json", `${t.id || t.t}: st는 open/resolved 중 하나여야 합니다 (현재 ${t.st})`);
      else if (!t.st) warn("state/threads.json", `${t.id || t.t}: st(open/resolved)가 없습니다`);
      if (!t.t || !t.x) err("state/threads.json", `${t.id || i}: 제목은 t, 내용은 x에 적습니다 (n·note로 적으면 화면에 안 나옵니다)`);
      if (t.st === "open" && (!t.s || !Array.isArray(t.who) || !t.at)) warn("state/threads.json", `${t.id}: 실마리 판에 쓸 s(생긴 회차)·who(걸린 사람 이름 배열, 없으면 [])·at(곳)이 없습니다`);
    });
  }
}
const logFile = readJSON("state/log.json");
if (logFile && !Array.isArray(logFile.log)) err("state/log.json", '{"log":[...]} 래핑이 아닙니다');
else if (logFile && logFile.log.length > 80)
  warn("state/log.json", `${logFile.log.length}항목입니다 — 오래된 회차를 archive/log_archive.json으로 옮기세요(동기화할 때마다 통째로 내려받습니다)`);

// 회차 로그 누락 검사 — 46·47회차 진행 기록이 log.json에 한 번도 안 남았던 사고(2026-10-06) 방지.
// 현재 회차에 로그가 0건이거나, 체크포인트 폴더가 있는 최근 회차에 로그가 없으면 알린다.
if (logFile && Array.isArray(logFile.log) && core && typeof core.session === "number") {
  const archived = readJSON("archive/log_archive.json", { required: false });
  const allLog = logFile.log.concat(archived && Array.isArray(archived.log) ? archived.log : []);
  const hasLog = (n) => allLog.some((e) => e && e.t === `세션 ${n}`);
  if (!hasLog(core.session))
    warn("state/log.json", `현재 회차(세션 ${core.session}) 항목이 0건입니다 — 개시·주요 사건을 로그에 남기세요`);
  const cpDir = path.join(ROOT, "archive/sessions/_checkpoints");
  if (fs.existsSync(cpDir)) {
    fs.readdirSync(cpDir).forEach((d) => {
      const m = /^S(\d+)$/.exec(d);
      if (!m) return;
      const n = Number(m[1]);
      if (n < core.session - 4 || n === core.session) return; // 최근 5회차만 log.json 대상
      if (!hasLog(n)) warn("state/log.json", `세션 ${n}은 체크포인트(${d})가 있는데 로그 항목이 0건입니다`);
    });
  }
}

/* ---------- world.json ---------- */
const indexHtml = fs.existsSync(path.join(ROOT, "index.html")) ? fs.readFileSync(path.join(ROOT, "index.html"), "utf8") : "";
const worldFile = readJSON("state/world.json");
if (worldFile) {
  const w = worldFile.world;
  if (!w) err("state/world.json", '{"world":{...}} 래핑이 아닙니다');
  else {
    checkDupIds("state/world.json", w.customPlaces, "customPlaces");
    const CATS = new Set(["settlement", "dungeon", "terrain", "waypoint"]);
    (w.customPlaces || []).forEach((p) => {
      if (!p.cat) warn("state/world.json", `${p.id}: cat이 없습니다 — 지도 마커가 기타로 분류됩니다`);
      else if (!CATS.has(p.cat)) err("state/world.json", `${p.id}: cat 값이 유효하지 않습니다 (${p.cat})`);
      if (p.cat === "settlement" && !p.tier) warn("state/world.json", `${p.id}: settlement인데 tier(city/village)가 없습니다`);
      if (typeof p.x !== "number" || typeof p.y !== "number") err("state/world.json", `${p.id}: 좌표가 숫자가 아닙니다`);
      else if (p.x < 0 || p.x > 4050 || p.y < 0 || p.y > 3000) err("state/world.json", `${p.id}: 좌표가 4050x3000 범위를 벗어납니다`);
    });
    const placeIds = new Set([
      ...[...indexHtml.matchAll(/\{\s*id:\s*"([^"]+)"\s*,\s*n:\s*"/g)].map((m) => m[1]),
      ...(w.customPlaces || []).map((p) => p.id),
    ]);
    if (placeIds.size === 0) warn("index.html", "PLACES 목록을 찾지 못해 지점 참조 검사를 건너뜁니다");
    else {
      (w.discovered || []).forEach((id) => {
        if (!placeIds.has(id)) err("state/world.json", `discovered의 "${id}"에 해당하는 지점이 없습니다 (PLACES·customPlaces 모두)`);
      });
      if (w.here && !placeIds.has(w.here)) err("state/world.json", `here "${w.here}"에 해당하는 지점이 없습니다`);
      if (w.here && !(w.discovered || []).includes(w.here)) warn("state/world.json", `here "${w.here}"가 discovered에 없습니다`);
    }
  }
}

/* ---------- 지금 장면(core.scene) — 핸드북 전투창의 장면 카드·연결도 (v3.11, 2026-12-22) ----------
   장소가 바뀌면 카드도 바뀌어야 한다: scene.of는 core.place와 글자까지 같아야 하고, node는 world.here와 같아야 한다.
   손으로 좌표를 짜지 않도록 trail·node·exits.to는 이미 있는 지점(PLACES·customPlaces)만 가리킨다. */
if (core && worldFile && worldFile.world) {
  const sc = core.scene, W = worldFile.world;
  const pids = new Set([
    ...[...indexHtml.matchAll(/\{\s*id:\s*"([^"]+)"\s*,\s*n:\s*"/g)].map((m) => m[1]),
    ...(W.customPlaces || []).map((p) => p.id),
  ]);
  if (!sc) err("state/core.json", "scene이 없습니다 — 핸드북 '지금 장면'을 그릴 수 없습니다(archive/state_schema.md의 scene)");
  else {
    if (sc.of !== core.place) err("state/core.json", `scene.of가 place와 다릅니다 — 장소가 바뀌었으면 장면 카드(scene)도 고치고 of에 place를 그대로 옮긴다\n    place: ${core.place}\n    of:    ${sc.of}`);
    if (!sc.now) warn("state/core.json", "scene.now(지금 상황 한 줄)가 비어 있습니다");
    if (!sc.node || !pids.has(sc.node)) err("state/core.json", `scene.node "${sc.node}"에 해당하는 지점이 없습니다 — 가장 가까운 알려진 지점 id`);
    else if (W.here !== sc.node) err("state/core.json", `scene.node "${sc.node}"와 world.here "${W.here}"가 다릅니다 — 둘을 같이 옮긴다`);
    const tr = sc.trail || [];
    tr.forEach((id) => { if (!pids.has(id)) err("state/core.json", `scene.trail의 "${id}"에 해당하는 지점이 없습니다`); });
    if (tr.length && sc.node && tr[tr.length - 1] !== sc.node) err("state/core.json", `scene.trail의 끝("${tr[tr.length - 1]}")이 node("${sc.node}")가 아닙니다 — 옮겨 간 지점을 trail 끝에 붙인다`);
    (sc.exits || []).forEach((e, i) => {
      if (e.to && !pids.has(e.to)) err("state/core.json", `scene.exits[${i}].to "${e.to}"에 해당하는 지점이 없습니다`);
      if (!e.to && !e.n) err("state/core.json", `scene.exits[${i}]에 to도 n도 없습니다`);
    });
    const thIds = new Map(((threadsFile && threadsFile.threads) || []).map((t) => [t.id, t]));
    (sc.threads || []).forEach((id) => {
      const t = thIds.get(id);
      if (!t) err("state/core.json", `scene.threads의 "${id}"가 threads.json에 없습니다`);
      else if (t.st === "resolved") warn("state/core.json", `scene.threads의 "${id}"는 이미 종결된 실마리입니다`);
    });
    const people = new Set();
    try {
      for (const d of ["state/chars", "state/npcs"]) for (const f of fs.readdirSync(path.join(ROOT, d))) {
        if (!f.endsWith(".json")) continue;
        const o = JSON.parse(fs.readFileSync(path.join(ROOT, d, f), "utf8"));
        if (o && o.id) people.add(o.id);
        for (const k of ["npcs", "minor", "list"]) if (Array.isArray(o && o[k])) o[k].forEach((n) => n && n.id && people.add(n.id));
      }
    } catch {}
    (sc.here || []).forEach((h) => { if (/^[a-z][a-z0-9_]*$/.test(h) && !people.has(h)) err("state/core.json", `scene.here의 "${h}"는 id처럼 생겼지만 그런 인물 파일이 없습니다(이름을 그대로 적으려면 한글로)`); });
  }
}

/* ---------- 전투·던전 (있을 때만) ---------- */
const battleFile = readJSON("state/battle.json", { required: false });
if (battleFile) {
  const b = battleFile.battle;
  if (!b) err("state/battle.json", '{"battle":{...}} 래핑이 아닙니다');
  else {
    checkDupIds("state/battle.json", b.tokens, "tokens");
    (b.tokens || []).forEach((t) => {
      if (typeof t.x !== "number" || typeof t.y !== "number") err("state/battle.json", `${t.id}: 좌표가 숫자가 아닙니다`);
      else if (t.x < 0 || t.y < 0 || (b.cols && t.x >= b.cols) || (b.rows && t.y >= b.rows))
        err("state/battle.json", `${t.id}: 좌표(${t.x},${t.y})가 그리드(${b.cols}x${b.rows})를 벗어납니다`);
      if (t.hp !== undefined && !/^\d+\/\d+$/.test(String(t.hp)))
        err("state/battle.json", `${t.id}: hp는 "현재/최대" 형식이어야 합니다 (현재 ${JSON.stringify(t.hp)})`);
      if (!["pc", "ally", "enemy", "neutral"].includes(t.side)) err("state/battle.json", `${t.id}: side 값이 유효하지 않습니다 (${t.side})`);
      if (t.from) {
        if (typeof t.from.x !== "number" || typeof t.from.y !== "number") err("state/battle.json", `${t.id}: from 좌표가 숫자가 아닙니다`);
        else if (t.from.x === t.x && t.from.y === t.y) warn("state/battle.json", `${t.id}: from이 현재 좌표와 같습니다 — 이동하지 않았으면 빼세요`);
      }
      if (t.st !== undefined && !Array.isArray(t.st)) err("state/battle.json", `${t.id}: st(상태)는 배열이어야 합니다`);
      for (const k of ["move", "range"])
        if (t[k] !== undefined && (typeof t[k] !== "number" || t[k] < 0))
          err("state/battle.json", `${t.id}: ${k}는 칸 수(0 이상 숫자)여야 합니다`);
    });
    const tokenIds = new Set((b.tokens || []).map((t) => t.id));
    if (b.init !== undefined) {
      if (!Array.isArray(b.init)) err("state/battle.json", "init(이니셔티브)은 토큰 id 배열이어야 합니다");
      else {
        b.init.forEach((id) => { if (!tokenIds.has(id)) err("state/battle.json", `init의 "${id}"에 해당하는 토큰이 없습니다`); });
        (b.tokens || []).forEach((t) => { if (!b.init.includes(t.id)) warn("state/battle.json", `${t.id}가 init 순서에 빠져 있습니다`); });
      }
    } else if (b.round !== 0) warn("state/battle.json", "init(이니셔티브 순서)이 없습니다 — 화면에 차례가 표시되지 않습니다");
    // round 0 = 전투 준비(배치만 그린 판, 53회차 사용자 지시) — 우선권을 굴리기 전이라 init·turn을 비워 둔다.
    if (b.turn !== undefined && !tokenIds.has(b.turn)) err("state/battle.json", `turn "${b.turn}"에 해당하는 토큰이 없습니다`);
    /* 57회차 사용자 지시 — 전투 중에도 자원 소모를 캐릭터 파일에 바로 적는다(핸드북 주문 잔량).
       베릭스 토큰 메모의 '슬롯 N레벨 a/b'·'영감의 말 a/b'가 verrix.json과 다르면 막는다. */
    const vt = (b.tokens || []).find((t) => t.id === "verrix");
    const vf = readJSON("state/chars/verrix.json", { required: false });
    if (vt && vt.note && vf && vf.char) {
      const vc = vf.char;
      for (const m of String(vt.note).matchAll(/(\d)레벨\s*(\d+)\/(\d+)/g)) {
        const s = (vc.slots || []).find((x) => x.lvl === +m[1]);
        if (s && (s.cur !== +m[2] || s.max !== +m[3]))
          err("state/battle.json", `베릭스 ${m[1]}레벨 슬롯 — 전투판 메모 ${m[2]}/${m[3]}, verrix.json ${s.cur}/${s.max}. 쓰는 즉시 verrix.json도 고친다`);
      }
      const im = String(vt.note).match(/영감의 말\s*(\d+)\/(\d+)/);
      const ir = (vc.resources || []).find((r) => r.id === "res_bardic_inspiration");
      if (im && ir && (ir.cur !== +im[1] || ir.max !== +im[2]))
        err("state/battle.json", `베릭스 영감의 말 — 전투판 메모 ${im[1]}/${im[2]}, verrix.json ${ir.cur}/${ir.max}. 쓰는 즉시 verrix.json도 고친다`);
    }
  }
}
const dungeonFile = readJSON("state/dungeon.json", { required: false });
if (dungeonFile) {
  const dg = dungeonFile.dungeon;
  if (!dg) err("state/dungeon.json", '{"dungeon":{...}} 래핑이 아닙니다');
  else {
    checkDupIds("state/dungeon.json", dg.rooms, "rooms");
    const rid = new Set((dg.rooms || []).map((r) => r.id));
    (dg.doors || []).forEach((d, i) => {
      if (!Array.isArray(d) || d.length !== 2) return err("state/dungeon.json", `doors[${i}]는 [방id, 방id] 형식이어야 합니다`);
      d.forEach((x) => { if (!rid.has(x)) err("state/dungeon.json", `doors[${i}]가 존재하지 않는 방 "${x}"를 가리킵니다`); });
    });
    if (dg.here && !rid.has(dg.here)) err("state/dungeon.json", `here "${dg.here}"에 해당하는 방이 없습니다`);
  }
}

/* ---------- base (거점 단면도, v2.36) ---------- */
const baseFile = readJSON("state/base.json", { required: false });
if (baseFile) {
  const bs = baseFile.base;
  if (!bs) err("state/base.json", '{"base":{...}} 래핑이 아닙니다');
  else {
    checkDupIds("state/base.json", bs.rooms, "rooms");
    /* v3.19 사업 현황 — 맡은 사람 id와 돈 줄 id가 실제로 있어야 한다 */
    if (bs.biz) {
      checkDupIds("state/base.json", bs.biz, "biz");
      const cal = (readJSON("state/calendar.json", { required: false }) || {}).calendar || {};
      const mid = new Set([...(cal.recurring || []), ...(cal.estimates || [])].map((r) => r.id));
      const minor = new Map((((readJSON("state/npcs/_minor.json", { required: false }) || {}).npcs) || []).map((x) => [x.id, x]));
      const used = new Set();
      bs.biz.forEach((b) => {
        (b.money || []).forEach((m) => { used.add(m); if (!mid.has(m)) err("state/base.json", `biz ${b.id}: 달력에 없는 돈 줄 "${m}"`); });
        (b.who || []).forEach(([id]) => {
          const f = ["state/chars", "state/npcs"].map((d) => `${d}/${id}.json`).find((x) => require("fs").existsSync(x)), c = f ? readJSON(f).char : minor.get(id);
          if (!c) err("state/base.json", `biz ${b.id}: 없는 인물 "${id}"`); else if (c.dead) warn("state/base.json", `biz ${b.id}: 죽은 인물 "${id}"이 맡고 있습니다`);
        });
      });
      (cal.recurring || []).filter((r) => !used.has(r.id)).forEach((r) => warn("state/base.json", `정기 돈 "${r.n}"(${r.id})이 어느 사업(biz)에도 없습니다 — 사업 현황 합계에서 빠집니다`));
    }
    const ids = new Set([...(bs.rooms || []).map((r) => r.id), ...(bs.outside || []).map((o) => o.id), ...(bs.annexes || []).flatMap((x) => (x.rooms || []).map((r) => r.id))]);
    /* 2026-12-02: 땅 밑 지도(state/underworld.json)의 지점 id도 인물 room으로 쓴다 */
    const uwFile = readJSON("state/underworld.json", { required: false });
    const uw = uwFile && uwFile.underworld;
    if (uwFile && !uw) err("state/underworld.json", '{"underworld":{...}} 래핑이 아닙니다');
    if (uw) {
      checkDupIds("state/underworld.json", uw.nodes, "nodes");
      const nid = new Set((uw.nodes || []).map((n) => n.id));
      (uw.nodes || []).forEach((n) => { ["x", "y", "z"].forEach((k) => { if (typeof n[k] !== "number") err("state/underworld.json", `${n.id}: ${k}가 숫자가 아닙니다`); }); ids.add(n.id); });
      (uw.links || []).forEach((l, i) => {
        if (!nid.has(l.a) || !nid.has(l.b)) err("state/underworld.json", `links[${i}] ${l.a}→${l.b}: 없는 지점을 잇습니다`);
        if (!Array.isArray(l.pts) || l.pts.length < 2) err("state/underworld.json", `links[${i}]: pts가 두 점 이상이어야 합니다`);
      });
    }
    const fs2 = require("fs"), path2 = require("path");
    for (const dir of ["state/chars", "state/npcs"]) {
      for (const f of fs2.readdirSync(dir).filter((n) => n.endsWith(".json") && !n.startsWith("_"))) {
        const o = readJSON(path2.join(dir, f), { required: false });
        const c = o && o.char;
        if (c && c.room !== undefined && !ids.has(c.room)) warn(path2.join(dir, f), `room "${c.room}"이 state/base.json·underworld.json에 없습니다 — 거점 탭·땅 밑 지도에 표시되지 않습니다`);
        // 거점에 방이 있는 NPC는 at이 있어야 가게 장면 명단(grep '"at": "상점"')에 걸린다(56회차 — 세이 누락)
        if (dir === "state/npcs" && c && c.room && !c.at && !/사망/.test(String(c.tag || "")))
          err(path2.join(dir, f), `${c.id || f}: room("${c.room}")은 있는데 at이 없습니다 — 가게 장면 명단에서 빠집니다("at": "상점")`);
      }
    }
    // 단역 모음도 같은 규칙
    const minor = readJSON("state/npcs/_minor.json", { required: false });
    const mlist = minor ? (minor.npcs || Object.values(minor).find(Array.isArray) || []) : [];
    for (const n of mlist) {
      if (n && n.room && !n.at && !/사망/.test(String(n.tag || "")))
        err("state/npcs/_minor.json", `${n.id || n.name}: room("${n.room}")은 있는데 at이 없습니다 — 가게 장면 명단에서 빠집니다("at": "상점")`);
    }
  }
}

/* ---------- chronicle / secrets (핸드북 연대기 지도 · 비밀 장부) ---------- */
{
  const F = "state/chronicle.json", d = readJSON(F, { required: false });
  if (d) {
    const c = d.chronicle || {}, ss = c.sessions, ids = new Set((c.places || []).map((p) => p.id));
    if (!Array.isArray(ss)) err(F, '{"chronicle":{"sessions":[...]}} 래핑이 아닙니다');
    else {
      const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
      ((readJSON("state/world.json", { required: false }) || {}).world || {}).customPlaces?.forEach((p) => ids.add(p.id));
      ss.forEach((r, i) => {
        if (r.s !== i + 1) err(F, `${r.s}회차: 회차 순서가 어긋났습니다(${i + 1}번째)`);
        if (!(r.stops || []).length) err(F, `${r.s}회차: stops가 비었습니다`);
        (r.stops || []).forEach((k) => { if (!ids.has(k) && !html.includes(`id:"${k}"`)) err(F, `${r.s}회차: 지도에 없는 지점 ${k}`); });
        [...(r.join || []), ...(r.leave || []).map((x) => x.n)].forEach((n) => { if (!r.with.includes(n)) err(F, `${r.s}회차: ${n}이 with에 없습니다`); });
      });
      const cal = ((readJSON("state/calendar.json", { required: false }) || {}).calendar || {}).sessions || [];
      cal.filter((x) => x.s > ss.length).forEach((x) => warn(F, `${x.s}회차 동선이 없습니다 — 회차가 끝나면 sessions에 한 줄 넣고 node tools/chronicle.js`));
    }
  }
  const G = "state/secrets.json", e = readJSON(G, { required: false });
  if (e) {
    const x = e.secrets || {};
    if (!Array.isArray(x.items) || !Array.isArray(x.people)) err(G, '{"secrets":{"people":[],"items":[]}} 래핑이 아닙니다');
    else {
      checkDupIds(G, x.items, "items"); checkDupIds(G, x.people, "people");
      const ps = new Set(x.people.map((p) => p.id));
      x.items.forEach((i) => i.who.forEach((w) => {
        if (!ps.has(w.p)) err(G, `${i.id}: people에 없는 사람 ${w.p}`);
        if (!["know", "part", "fooled", "suspect", "none"].includes(w.st)) err(G, `${i.id}/${w.p}: st는 know/part/fooled/suspect/none 중 하나여야 합니다 (${w.st})`);
      }));
    }
  }
}

/* ---------- clocks / factions ---------- */
const clocksFile = readJSON("state/clocks.json", { required: false });
if (clocksFile) {
  const cl = clocksFile.clocks;
  if (!Array.isArray(cl)) err("state/clocks.json", '{"clocks":[...]} 래핑이 아닙니다');
  else {
    checkDupIds("state/clocks.json", cl, "clocks");
    cl.forEach((c) => {
      if (typeof c.cur !== "number" || typeof c.max !== "number") err("state/clocks.json", `${c.id}: cur/max가 숫자가 아닙니다`);
      else if (c.cur > c.max) err("state/clocks.json", `${c.id}: cur(${c.cur})이 max(${c.max})를 넘습니다`);
      else if (c.cur < 0) err("state/clocks.json", `${c.id}: cur이 음수입니다`);
      if (c.vis && !["open", "gm"].includes(c.vis)) err("state/clocks.json", `${c.id}: vis는 open/gm 중 하나여야 합니다 (${c.vis})`);
      if (c.st && !["open", "done"].includes(c.st)) err("state/clocks.json", `${c.id}: st는 open/done 중 하나여야 합니다 (${c.st})`);
      if (c.cur === c.max && c.st !== "done") warn("state/clocks.json", `${c.id}: 시계가 가득 찼습니다 — 발동 처리 후 st를 done으로 바꾸세요`);
    });
  }
}
const facFile = readJSON("state/factions.json", { required: false });
if (facFile) {
  const fa = facFile.factions;
  if (!Array.isArray(fa)) err("state/factions.json", '{"factions":[...]} 래핑이 아닙니다');
  else {
    checkDupIds("state/factions.json", fa, "factions");
    fa.forEach((f) => {
      if (typeof f.rep !== "number" || f.rep < -3 || f.rep > 3) err("state/factions.json", `${f.id}: rep는 -3~+3 사이 숫자여야 합니다 (${f.rep})`);
      if (!f.stance) warn("state/factions.json", `${f.id}: stance가 없습니다`);
      if (f.st && !["active", "ended"].includes(f.st)) err("state/factions.json", `${f.id}: st는 active/ended 중 하나여야 합니다 (${f.st})`);
    });
  }
}

/* ---------- index.html ---------- */
if (indexHtml) {
  const blocks = [...indexHtml.matchAll(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  if (!blocks.length) warn("index.html", "<script> 블록을 찾지 못했습니다");
  blocks.forEach((code, i) => {
    try { new vm.Script(code); }
    catch (e) { err("index.html", `script[${i}] 구문 오류 — ${e.message} (이 상태로 올리면 핸드북이 아예 뜨지 않습니다)`); }
  });
  const partsMatch = indexHtml.match(/const REMOTE_PARTS\s*=\s*\[([^\]]*)\]/);
  if (partsMatch) {
    [...partsMatch[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]).forEach((n) => {
      if (!fs.existsSync(S(n + ".json")))
        err("index.html", `REMOTE_PARTS의 ${n}.json이 없습니다 — 핸드북이 통째로 "로컬 모드"로 떨어집니다`);
    });
  }
}

/* ---------- rev.json 갱신 여부 ---------- */
const rev = readJSON("state/rev.json");
try {
  const changed = execSync("git status --porcelain -- state/", { cwd: ROOT, encoding: "utf8" })
    .split("\n").map((l) => l.slice(3).trim()).filter(Boolean);
  if (changed.length && !changed.some((f) => f.endsWith("state/rev.json")))
    err("state/rev.json", `state 파일이 ${changed.length}개 바뀌었는데 rev.json은 그대로입니다 — 핸드북 화면이 갱신되지 않습니다`);
  if (rev && !/^S\d+-\d+$/.test(String(rev.rev))) warn("state/rev.json", `rev 형식이 S{회차}-{일련번호}가 아닙니다 (${rev.rev})`);
} catch {
  warn("state/rev.json", "git 상태를 읽지 못해 rev 갱신 검사를 건너뜁니다");
}

/* ---------- 이번 회차 새 NPC의 태도(stance) ---------- */
// 53회차 강평: 이득을 본 NPC가 증거 없이 의심·압박하는 서술이 되풀이됐다. 이번 회차에 만든 인물(tag가 "{회차}회차"로 시작, 사망 제외)은
// 만들 때 stance(호의·중립·경계·적대)를 정하고, 경계·적대면 stanceWhy에 구체적 사건(거짓말·모욕·위험·목격)을 적어야 한다.
{
  const sess = core && core.session;
  const STANCES = ["호의", "중립", "경계", "적대"];
  const check = (rel, n) => {
    const m = String(n.tag || "").match(/^(\d+)회차/);
    if (!m || Number(m[1]) !== sess || /사망/.test(n.tag)) return;
    if (!STANCES.includes(n.stance)) return err(rel, `${n.id || n.name}: stance(호의·중립·경계·적대)가 없습니다 — 새 인물은 만들 때 태도를 정합니다`);
    if ((n.stance === "경계" || n.stance === "적대") && String(n.stanceWhy || "").trim().length < 8)
      err(rel, `${n.id || n.name}: stance가 ${n.stance}인데 stanceWhy(구체적 사건)가 없습니다 — 증거 없는 의심·적대는 쓰지 않습니다`);
  };
  const dirN = path.join(ROOT, "state", "npcs");
  if (fs.existsSync(dirN))
    for (const f of fs.readdirSync(dirN).filter((x) => x.endsWith(".json"))) {
      try {
        const j = JSON.parse(fs.readFileSync(path.join(dirN, f), "utf8"));
        const rel = `state/npcs/${f}`;
        if (Array.isArray(j.npcs)) j.npcs.forEach((n) => check(rel, n));
        else if (j.char) check(rel, j.char);
      } catch {}
    }
}

/* ---------- 금지 표현 ---------- */
// 시간은 "시간·분"으로 쓴다(CLAUDE.md "수치와 전투"). 옛 단위(시진)가 상태·설계 문서에 섞이면 알린다.
{
  const scan = (dirRel, exts) => {
    const dir = path.join(ROOT, dirRel);
    if (!fs.existsSync(dir)) return;
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = path.join(dirRel, f.name);
      if (f.isDirectory()) scan(rel, exts);
      else if (exts.some((e) => f.name.endsWith(e))) {
        const m = fs.readFileSync(path.join(ROOT, rel), "utf8").match(/시진/g);
        if (m) warn(rel, `옛 시간 단위("시진") ${m.length}건 — 시간·분으로 고치세요`);
      }
    }
  };
  scan("state", [".json"]);
  scan("gm_notes", [".md"]);
}

/* ---------- 결과 ---------- */
const out = [];
if (errors.length) out.push("오류 " + errors.length + "건", ...errors.map((e) => "  ✗ " + e));
if (warns.length) out.push("경고 " + warns.length + "건", ...warns.map((w) => "  ! " + w));
if (!errors.length && !warns.length) out.push("문제 없습니다.");
else if (!errors.length) out.push("\n오류 없음 — 커밋 가능합니다.");
console.log(out.join("\n"));
process.exit(errors.length ? 1 : 0);
