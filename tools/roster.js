// 동행 명단 — assist.js·gm-guard.js·recall.js가 함께 쓴다. 파일은 바꾸지 않는다.
// 동행 판단: _index.party 중 at이 없거나 '동행'이 들어간 사람 + npcs 중 at에 '동행'이 들어간 사람
//           + 단역 모음(_minor.json) 중 at에 '동행'이 들어간 사람(68회차 강평 ㅁ — 카야가 여기 있어 명단에서 빠졌다).
// 갈라서면(가게에 남음·여관에 남음) at에서 '동행'을 지운다 — 남은 곳만 적는다.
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

// [{id, name, minor}] — 베릭스 제외
function companions() {
  const idx = rj("state/chars/_index.json");
  const out = [];
  (idx.party || []).forEach((id) => { const c = load(id); if (c && (!c.at || /동행/.test(c.at))) out.push({ id, name: c.name || id, minor: false }); });
  (idx.npcs || []).forEach((id) => { const c = load(id); if (c && c.at && /동행/.test(c.at)) out.push({ id, name: c.name || id, minor: false }); });
  try {
    const m = rj(`state/npcs/${idx.npcMinor || "_minor"}.json`);
    (m.npcs || []).forEach((c) => { if (c && c.at && /동행/.test(c.at) && !/사망/.test(c.status || "")) out.push({ id: c.id, name: c.name || c.id, minor: true }); });
  } catch {}
  const seen = new Set();
  return out.filter((x) => x.id !== "verrix" && !seen.has(x.id) && seen.add(x.id));
}

// 서술에서 그 인물을 가리키는 이름들 — '이자벨 크레인' → 이자벨 크레인·이자벨
function names(c) {
  const n = String(c.name || "").replace(/\(.*?\)/g, "").trim();
  const first = n.split(/\s+/)[0];
  return [...new Set([n, first].filter((s) => s && s.length >= 2))];
}

module.exports = { load, companions, names };
