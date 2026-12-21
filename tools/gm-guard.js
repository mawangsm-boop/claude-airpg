#!/usr/bin/env node
/* GM 서술 점검 장치 — 회차를 녹화하는 동안에만 돈다(설계·시스템 작업 대화는 건드리지 않는다).
 *
 *   node tools/gm-guard.js remind   UserPromptSubmit 훅 — 매 턴 시작에 점검 목록을 GM에게 다시 보여 준다
 *   node tools/gm-guard.js lint     Stop 훅 — 방금 끝낸 GM 답변에 금지어·억지 의심이 있으면 한 번 막고 고쳐 쓰게 한다
 *   node tools/gm-guard.js test "문장"   문장 하나를 검사해 본다(훅 없이)
 *
 * 문서에 규칙만 적어서는 같은 실수(조선풍 말·셈 표현·회차 번호·억지 의심)가 되풀이돼서 만들었다(53회차 강평).
 * 점검에서 빼려면: 코드 펜스(```) 안, 또는 "[메타]"로 시작하는 줄.
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const REC = path.join(ROOT, "transcripts", ".recording.json");

function recording() {
  try {
    const st = JSON.parse(fs.readFileSync(REC, "utf8"));
    return !!(st.ranges || []).find((r) => !r.stoppedAt);
  } catch {
    return false;
  }
}

// 하드 금지어 — 하나라도 있으면 고쳐 쓴다.
const HARD = [
  [/양반|주막|객주|마님|도련님|너벅선|저잣거리|(?<!개)나리(?![꽃])/, "조선풍 호칭·장소(양반·주막·객주·나리·너벅선 등) — 여관·선술집·이름+씨로"],
  [/시진|반각|일각/, "옛 시간 단위 — 시간·분으로"],
  [/셈(?!배|방)/, "'셈' 표현 — 봅니다·짐작합니다·계산이 맞다로 (셈배·셈방만 예외)"],
  [/[一-鿿]/, "한자 글자 — 한글로"],
  // 62회차 강평(사용자 결정 "닢 그냥 쓰자"): 닢은 점검하지 않는다. gp 약어만 막는다.
  [/\b\d+\s?gp\b/i, "화폐 — gp 대신 골드·실버·코퍼로"],
  [/가게\s?줄/, "'가게 줄' — 가게 거리·강변 골목으로(60회차 사용자 지적)"],
  // 67회차 강평 ㅂ: 기억(장부 소재 금지)이 있는데도 '장부 한 줄' 비유가 나왔다. 물건 이름 '수금 장부'만 예외.
  [/(?<!수금 )장부(?!표)/, "'장부' — 장부 소재·비유 금지(65회차 사용자 결정). 물건 이름 '수금 장부'만 예외"],
  // 59회차 지식 분리 오류 대책(사용자 지적 2건) — NPC가 자기 지식 밖을 단정하는 길을 막는다.
  [/지식근거:[^\]\n]*(일반 상식|세상 이치|누구나 아는)/, "지식근거에 '일반 상식'은 쓸 수 없다 — 그 인물이 그 정보를 얻은 구체적 사건(대화·목격·문서·직접 다룬 일)을 적는다. 못 적으면 그 대사를 쓰지 않는다"],
  [/(이야기의|말의|나머지)\s?(반|절반)(?!드시)/, "NPC가 '말하지 않은 몫'을 가늠하고 있다 — 그는 들은 것만 안다. '들은 것은 …뿐'으로"],
];
// 대사·서술 속 회차 번호
const TURN_NO = /["“][^"”\n]{0,200}\d+회차[^"”\n]{0,200}["”]/;
// 소프트 — 서로 다른 신호가 셋 이상 겹치면 '억지 의심' 가능성으로 다시 보게 한다.
const SOFT = ["의심", "믿을 수 없", "믿기 어렵", "믿지 않", "못 믿", "수상", "캐묻", "따지", "추궁", "증명", "거짓이", "장사하지 못", "다시는 장사", "협박", "재 본", "시험"];

// 67회차 강평 ㄹ: 재생의 부적(반 아래면 저절로 2d6)을 한 라운드 놓쳤다 — 전투 중 베릭스 HP와 충전을 대조한다.
function regenWarn() {
  try {
    const B = JSON.parse(fs.readFileSync(path.join(ROOT, "state", "battle.json"), "utf8")).battle;
    const v = (B.tokens || []).find((t) => t.id === "verrix");
    const m = v && String(v.hp || "").match(/(\d+)\/(\d+)/);
    if (!m || +m[1] === 0 || +m[1] > +m[2] / 2) return "";
    const c = JSON.parse(fs.readFileSync(path.join(ROOT, "state", "chars", "verrix.json"), "utf8")).char;
    const it = [...(c.items || []), ...(c.equipment || [])].find((x) => /재생의 부적/.test(x.n || x.item || ""));
    if (it && it.equipped && it.charge && it.charge.cur > 0) return `베릭스 ${v.hp} — 반 아래인데 재생의 부적 충전이 ${it.charge.cur}/${it.charge.max}로 남아 있다. 반 아래로 떨어진 그 순간 저절로 2d6을 굴려 적용한다`;
  } catch {}
  return "";
}

// 보조 GM 강제(67회차 강평 ㅇ, 사용자 결정 2026-12-15 "다음 시나리오에서만 1로") — 시험 회차에서만 돈다.
// ①회차 첫 장면 ②전투 준비판(round 0)마다 보조 GM(Agent '보조 GM…' 또는 SendMessage)을 부르지 않았으면 한 번 막는다.
// 부른 기록은 transcripts/.subgm.json에 남겨 세션·압축이 바뀌어도 이어 간다(git 제외 폴더).
const SUBGM_TRIAL = (n) => n >= 68; // 68회차 시험 → 68회차 강평(2026-12-18): 준비판 강제만 계속, 첫 장면 강제는 풂
const SUBGM = path.join(ROOT, "transcripts", ".subgm.json");
function subgmCheck(transcriptPath) {
  let core, rec;
  try { core = JSON.parse(fs.readFileSync(path.join(ROOT, "state", "core.json"), "utf8")); rec = JSON.parse(fs.readFileSync(REC, "utf8")); } catch { return []; }
  if (!SUBGM_TRIAL(core.session)) return [];
  const range = (rec.ranges || []).find((r) => !r.stoppedAt);
  if (!range) return [];
  let mk = {};
  try { mk = JSON.parse(fs.readFileSync(SUBGM, "utf8")); } catch {}
  if (mk.session !== core.session) mk = { session: core.session, first: false, boards: {} };
  const calls = [];
  try {
    for (const line of fs.readFileSync(transcriptPath, "utf8").split("\n")) {
      if (!line.includes("tool_use")) continue;
      let e; try { e = JSON.parse(line); } catch { continue; }
      const c = e.message && e.message.content;
      if (e.type !== "assistant" || !Array.isArray(c)) continue;
      for (const b of c) if (b.type === "tool_use" && ((b.name === "Agent" && /보조/.test((b.input && b.input.description) || "")) || b.name === "SendMessage")) calls.push(Date.parse(e.timestamp || 0));
    }
  } catch {}
  const since = (t) => calls.some((x) => x >= t);
  const out = [];
  if (!mk.first) {
    if (since(Date.parse(range.startedAt))) mk.first = true;
    else out.push("(68회차 보조 GM 시험) 회차 첫 장면인데 보조 GM을 부르지 않았다 — templates/sub_gm_companions.md·assist.js card·장면 요약으로 부르고, 받은 것으로 동료 대사를 다시 쓴다");
  }
  try {
    const B = JSON.parse(fs.readFileSync(path.join(ROOT, "state", "battle.json"), "utf8")).battle;
    if (!B.round) {
      const key = B.name || "board";
      const b = mk.boards[key] || (mk.boards[key] = { seen: Date.now(), done: false });
      if (!b.done) {
        if (since(b.seen - 10 * 60 * 1000)) b.done = true;
        else out.push(`(보조 GM — 준비판 강제) 전투 준비판(round 0 「${key}」)을 그렸는데 보조 GM을 부르지 않았다 — 동료마다 먼저 꺼낼 능력과 이번 싸움의 방침(누구를 노리나·광역 주문·회복·위치)을 받아 battle.json 동료 토큰 note에 적고, 차례마다 그 방침과 assist.js turn으로 정한다`);
      }
    }
  } catch {}
  try { fs.writeFileSync(SUBGM, JSON.stringify(mk, null, 2)); } catch {}
  return out;
}

// 68회차 강평 ㅁ(사용자 지적): 동행 카야가 두 닻 장면 뒤로 일주일 동안 서술에서 사라졌다.
// 장면 답변(서술이 있는 긴 답변)마다 동행 각자의 이름이 나왔는지 세어, PRESENCE_LIMIT번 연달아 안 나오면 한 번 막는다.
// 기록은 transcripts/.presence.json(git 제외). 막은 뒤엔 그 인물의 수를 0으로 되돌린다 — 같은 인물로 거듭 막지 않는다.
const PRESENCE = path.join(ROOT, "transcripts", ".presence.json");
const PRESENCE_LIMIT = 6;
function presenceCheck(text) {
  const prose = strip(text);
  if (prose.replace(/\s/g, "").length < 600) return []; // 짧은 메타 답변은 세지 않는다
  let ROSTER, core;
  try { ROSTER = require("./roster.js"); core = JSON.parse(fs.readFileSync(path.join(ROOT, "state", "core.json"), "utf8")); } catch { return []; }
  let mk = {};
  try { mk = JSON.parse(fs.readFileSync(PRESENCE, "utf8")); } catch {}
  if (mk.session !== core.session) mk = { session: core.session, miss: {} };
  const out = [];
  const now = ROSTER.companions();
  const miss = {};
  for (const c of now) {
    const seen = ROSTER.names(c).some((n) => prose.includes(n));
    miss[c.id] = seen ? 0 : (mk.miss[c.id] || 0) + 1;
    if (miss[c.id] >= PRESENCE_LIMIT) {
      out.push(`동행 ${c.name}이(가) 장면 답변 ${miss[c.id]}번째 서술에 안 나왔다 — 장면에 함께 있으면 한 줄이라도 자기 방식으로 반응시키고(spotlight·code), 갈라섰으면 그 인물 파일의 at에서 '동행'을 지우고 남은 곳을 적는다(68회차: 카야가 두 닻 뒤로 사라짐)`);
      miss[c.id] = 0;
    }
  }
  mk.miss = miss;
  try { fs.writeFileSync(PRESENCE, JSON.stringify(mk, null, 2)); } catch {}
  return out;
}

function strip(text) {
  return text
    .replace(/```[\s\S]*?```/g, "")
    .split("\n")
    .filter((l) => !l.trim().startsWith("[메타]"))
    .join("\n");
}

// 전투 서술 형식 — 53회차 3라운드 예문(CLAUDE.md "수치와 전투")처럼: 행동마다 서술 문단 → 인용(>) 블록에 수치.
// 54회차에 굵은 제목+수치 나열식으로 무너져 사용자가 지적했다("두 번에 한 번꼴로 이야기하는 게 지겹다").
const ROLL = /vs AC|d20\[|\d+d\d+\[/;
function combatCheck(text) {
  const out = [];
  const lines = text.split("\n");
  const bare = lines.filter((l) => ROLL.test(l) && !l.trim().startsWith(">"));
  if (bare.length) out.push(`수치 줄이 인용(>) 블록 밖에 있음 — "${bare[0].trim().slice(0, 40)}…" 수치는 서술 문단 아래 > 블록에만`);
  const noTarget = lines.filter((l) => l.trim().startsWith(">") && /vs AC/.test(l) && !/→[^:]*:/.test(l));
  if (noTarget.length) out.push(`공격 줄에 '공격자 → 대상:'이 없음 — "${noTarget[0].trim().slice(0, 40)}…"`);
  const heads = lines.filter((l) => /^\s*\*\*[^*\n]{1,40}\.\*\*/.test(l));
  if (heads.length) out.push(`행동마다 굵은 제목을 붙였음 — "${heads[0].trim().slice(0, 30)}" 제목 없이 서술 문단으로 시작한다(라운드 제목만 허용)`);
  // 인용 블록마다 바로 앞 서술 문단이 두 문장 이상인지
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim().startsWith(">") || (i > 0 && lines[i - 1].trim().startsWith(">"))) continue;
    if (!ROLL.test(lines.slice(i, i + 6).join("\n"))) continue;
    let j = i - 1;
    while (j >= 0 && !lines[j].trim()) j--;
    const para = [];
    while (j >= 0 && lines[j].trim() && !lines[j].trim().startsWith(">")) para.unshift(lines[j--]);
    const sentences = (para.join(" ").match(/(다|요|오|까|군|네)[.!?]/g) || []).length;
    if (sentences < 2) {
      out.push(`수치 블록 앞 서술이 ${sentences}문장 — 누가 누구에게 무엇을 했고 어떻게 보였는지 두세 문장 이상 쓴다`);
      break;
    }
  }
  const coord = lines.find((l) => /\(\d+,\s?\d+\)/.test(l) && !/^\s*([-*>]|\d+\.)/.test(l) && !l.includes("|"));
  if (coord) out.push(`서술 문단에 좌표 — "${coord.trim().slice(0, 30)}…" 좌표는 '현재 상황' 목록에만`);
  return out;
}

// '쥐다' 비유 — 설계 문서의 '손(쥘 것)' 용어가 서술로 새어 나와 반복됐다(56회차 사용자 지적).
// 칼자루·고삐를 쥐는 실제 손동작은 괜찮다. 비유로 굳은 표현이나, 한 답변에 세 번 넘게 나오면 잡는다.
const GRIP_FIG = /장부(?:를|는)?\s?쥐|쥐여\s?주|쥘\s?것|(?:돈|밑천|금화|열쇠)(?:은|는|을|를)?\s?(?:내가\s?)?쥐고\s?있/;
const GRIP_ANY = /쥐(?:[다고는며면어었여]|ㄴ|던)|쥔|쥘/g;

// 동료 무기 — 장착하지 않은 무기를 들려 쓰지 않는다(56회차: 손쇠뇌를 단 리브에게 '활'을 메게 함).
const WEAPON_FAMILY = [
  ["활", /(?:장궁|단궁|활시위|활을|활은|활이|활도|활만)/],
  ["쇠뇌", /쇠뇌/],
  ["레이피어", /레이피어/],
];
function partyWeapons() {
  try {
    const idx = JSON.parse(fs.readFileSync(path.join(ROOT, "state", "chars", "_index.json"), "utf8"));
    return [idx.pc, ...(idx.party || [])].map((id) => {
      const c = JSON.parse(fs.readFileSync(path.join(ROOT, "state", "chars", id + ".json"), "utf8")).char;
      const gear = [
        ...(c.items || []).filter((i) => i.equipped).map((i) => i.n || ""),
        ...(c.equipment || []).filter((i) => i.equipped).map((i) => i.item || i.n || ""),   /* 네리처럼 equipment 칸에 장비를 적은 파일 */
        ...(((c.sheet || {}).attacks) || []).map((a) => a.n || ""),
        ...((c.attacks || []).map((a) => a.n || "")),
      ].join(" ");
      return { name: String(c.name || id).split(" ")[0], gear };
    });
  } catch {
    return [];
  }
}
function weaponCheck(prose) {
  const out = [];
  const sentences = prose.split(/(?<=[.!?。…])\s+|\n/);
  for (const p of partyWeapons()) {
    for (const [fam, re] of WEAPON_FAMILY) {
      if (p.gear.includes(fam) || (fam === "활" && /장궁|단궁|활/.test(p.gear))) continue;
      // 그 동료가 주어로 나오고(리브는·리브가·리브도…) 그 뒤에 무기가 오는 문장만 — 맞는 쪽(베릭스의·베릭스에게)은 빼고
      const subj = new RegExp(p.name + "(?:이|가|은|는|도)\\s[^.!?]*?" + re.source);
      const s = sentences.find((x) => subj.test(x) && !/["“]/.test(x));
      if (s) { out.push(`${p.name}에게 장착하지 않은 무기(${fam}) — "${s.trim().slice(0, 40)}…" 캐릭터 파일의 equipped·attacks를 확인한다`); break; }
    }
  }
  return out;
}

/* 57회차 사용자 지시 — 베릭스의 반응(기회 공격)은 그 자리에서 묻는다.
   battle.json에서 '이번에 움직인 적'(from이 있는 토큰) 가운데, 움직이기 전엔 베릭스 곁(1칸)이었는데
   지금은 곁을 벗어난 자가 있으면, 답변에 '기회 공격'이 한 번도 나오지 않을 때 막는다. */
function oaCheck(text) {
  let b;
  try { b = JSON.parse(fs.readFileSync(path.join(ROOT, "state", "battle.json"), "utf8")).battle; } catch { return []; }
  if (!b || !Array.isArray(b.tokens)) return [];
  const v = b.tokens.find((t) => t.id === "verrix");
  if (!v) return [];
  const d = (a, c) => Math.max(Math.abs(a.x - c.x), Math.abs(a.y - c.y));
  const left = b.tokens.filter((t) => t.side === "enemy" && t.from && typeof t.from.x === "number" && d(t.from, v) <= 1 && d(t, v) > 1);
  if (!left.length || /기회\s?공격/.test(text)) return [];
  return [`베릭스 곁(1.5m)을 벗어난 적이 있음(${left.map((t) => t.name || t.id).join("·")}) — 그 자리에서 멈추고 "기회 공격을 쓰시겠습니까?"를 물었는가(답변에 '기회 공격'이 없음). 베릭스의 반응은 플레이어가 정한다`];
}

function check(raw, opts = {}) {
  const text = strip(raw);
  const out = [];
  {
    const prose0 = text.split("\n").filter((l) => !l.trim().startsWith(">")).join("\n");
    const fig = prose0.match(GRIP_FIG);
    const n = (prose0.match(GRIP_ANY) || []).length;
    if (fig) out.push(`'쥐다' 비유 「${fig[0]}」 — 맡다·갖고 있다·건네다로(실제 손동작만 '쥐다')`);
    else if (n >= 3) out.push(`'쥐다'가 한 답변에 ${n}번 — 실제 손동작이 아니면 맡다·갖다·건네다로 바꾼다`);
    out.push(...weaponCheck(prose0));
    /* 60회차 강평 ㅁ: 서술에 영어 문장이 섞임(큰 것이 솟는 장면을 영어로 씀). 괄호 속 원어 표기·인라인 코드는 뺀다 */
    const eng = prose0.split("\n").find((l) => {
      const t = l.replace(/`[^`]*`/g, "").replace(/\([^)]*\)/g, "").replace(/https?:\S+/g, "");
      const words = (t.match(/[A-Za-z]{2,}/g) || []).length, han = (t.match(/[가-힣]/g) || []).length, lat = (t.match(/[A-Za-z]/g) || []).length;
      return words >= 6 && lat > han;
    });
    if (eng) out.push(`서술에 영어 문장 — "${eng.trim().slice(0, 40)}…" 서술·대사는 모두 한국어로 쓴다(원어는 괄호 속 이름에만)`);
  }
  if (opts.combat || ROLL.test(text)) out.push(...combatCheck(text));
  if (opts.combat) out.push(...oaCheck(text));
  for (const [re, why] of HARD) {
    const m = text.match(re);
    if (m) out.push(`「${m[0]}」 — ${why}`);
  }
  const prose = text.split("\n").filter((l) => !l.trim().startsWith(">")).join("\n");
  const gridSpeech = prose.match(/["“][^"”\n]*(?:\d+|[한두세네다섯여섯일곱여덟아홉열스물])\s?칸[^"”\n]*["”]/);
  if (gridSpeech) out.push(`대사에 격자 단위 '칸' — "${gridSpeech[0].slice(0, 30)}…" 인물은 걸음·미터·몇 걸음 거리로 말한다(칸은 현재 상황 목록에만)`);
  // 68회차 사용자 지시(즉시 반영 2026-12-17): 인물이 결정권을 말로 선언하지 않는다 — 넬라·엘로이즈가 '내가 고른다·그때 정하지요'를 되풀이.
  const decide = prose.match(/["“][^"”\n]*(?:(?:내가|제가|나는|저는)\s?(?:정한|정합|정할|정하겠|정해|고른|고릅|고를|고르겠|골라|결정)|그때\s?(?:내가\s?|제가\s?)?정하|정하지요|고를\s?일|내\s?선택|제\s?선택)[^"”\n]*["”]/);
  if (decide) out.push(`인물의 결정권 선언 — "${decide[0].slice(0, 40)}…" '내가 정한다·고른다·그때 정하지요'를 쓰지 않는다. 베릭스의 말과 처지를 받아 수락은 말·행동으로, 거절은 그 인물의 이유로, 망설임은 구체적 조건·감정으로(CLAUDE.md 동료 개성 절)`);
  // 68회차 강평(2026-12-18): '골'을 골짜기 마을의 줄임말로 쓰지 않는다 — 대사의 '우리 골'까지(사용자 지적: 금지 뒤에도 대사에서 계속 나옴)
  const gol = prose.match(/(?:^|[^가-힣])골(?=$|[\s,.!?…"”'’)]|(?:은|는|이|을|를|에|의|로|도|만|까지|에서|에선|에는|사람|짜기\s?사람)(?![가-힣]))/m);
  if (gol) out.push(`'골' 줄임말 — 「${gol[0].trim()}」: 골짜기 마을·마을·마을 사람으로 쓴다(68회차 강평, 대사 포함)`);
  const t = prose.match(TURN_NO);
  if (t) out.push(`대사·서술에 회차 번호 — "${t[0].slice(0, 40)}…" 사건·날짜로 바꾼다`);
  // 지식 분리 — GM 전용 용어(아직 장면에서 드러나지 않은 복선·수치). 풀리면 gm_notes/secret_terms.txt에서 지운다.
  try {
    const terms = fs.readFileSync(path.join(ROOT, "gm_notes", "secret_terms.txt"), "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
    for (const line of terms) {
      const [term, note] = line.split("|").map((x) => x.trim());
      if (term && prose.includes(term)) out.push(`GM 전용 용어 「${term}」 — 이 장면에서 누가 어떻게 알게 됐는가? ${note || ""} 아직 발견·진술로 풀리지 않았다면 NPC·서술이 먼저 꺼내지 않는다(풀렸으면 gm_notes/secret_terms.txt에서 지운다)`);
    }
  } catch {}
  // NPC 대사의 단정(반드시·틀림없이·분명히 …있다) — 근거 줄이 같은 답변에 하나도 없으면 다시 본다.
  if (!/지식근거/.test(text)) {
    const assert = prose.match(/["“][^"”\n]*(?:반드시|틀림없이|분명히|무조건)[^"”\n]*(?:있소|있어|있다|있습니다|있지|없소|없어)[^"”\n]*["”]/);
    if (assert) out.push(`NPC 대사의 단정 — "${assert[0].slice(0, 40)}…" 이 인물이 직접 본·들은 사실인가? 근거 줄이 없다. 단정 대신 '내가 본 것은 …'으로`);
  }
  const hits = SOFT.filter((w) => prose.includes(w));
  if (hits.length >= 3) out.push(`의심·압박 표현이 겹침(${hits.join("·")}) — 이 NPC가 이득을 봤는가? 증거가 실제로 있는가? 없으면 호의·호기심·정중한 걱정으로 고치고, 한 번 짚고 넘어간다`);
  return out;
}

function lastAssistantText(file) {
  const lines = fs.readFileSync(file, "utf8").split("\n").filter(Boolean);
  const entries = [];
  for (const l of lines) {
    try {
      entries.push(JSON.parse(l));
    } catch {}
  }
  let start = -1;
  entries.forEach((e, i) => {
    if (e.type !== "user" || e.isMeta) return;
    const c = e.message && e.message.content;
    const real = typeof c === "string" ? !c.startsWith("<") : Array.isArray(c) && c.some((b) => b.type === "text");
    if (real) start = i;
  });
  const texts = [];
  for (const e of entries.slice(start + 1)) {
    if (e.type !== "assistant" || !Array.isArray(e.message && e.message.content)) continue;
    for (const b of e.message.content) if (b.type === "text" && b.text) texts.push(b.text);
  }
  return texts.join("\n");
}

function stdin() {
  try {
    return JSON.parse(fs.readFileSync(0, "utf8") || "{}");
  } catch {
    return {};
  }
}

const cmd = process.argv[2];
if (cmd === "remind") {
  if (!recording()) process.exit(0);
  console.log(
    "[GM 점검 — 이번 답변을 쓰기 전에]\n" +
      "①금지어: 양반·주막·객주·나리·시진·'셈'·한자·대사 속 회차 번호·gp\n" +
      "①-2 [지식 분리 — NPC·서술 대사를 쓰기 전 세 가지] (가) 이 인물이 이 정보를 언제·어디서 얻었는가? 사건 한 줄로 못 대면 쓰지 않는다('일반 상식'은 근거가 아니다) (나) 이 대사가 시나리오의 GM 전용 사실(복선·수치·비밀)을 먼저 깔고 있지 않은가? 복선은 NPC 입이 아니라 발견 장면으로 (다) 플레이어가 방금 한 말·선택을 되받아 막거나, 말하지 않은 몫을 NPC가 가늠하고 있지 않은가? 베릭스의 서술 시점에도 같다 — 베릭스가 모르는 수치(적 수 등)를 쓰지 않는다\n" +
      "②이득 본·우호적인 NPC에게 증거 없는 의심·압박·협박을 시키지 않는다. 의심은 구체적 증거가 있을 때만, 한 번 짚고 넘어간다. 새 NPC는 파일에 stance(호의·중립·경계·적대)와 경계·적대의 근거(stanceWhy)를 적는다.\n" +
      "③베릭스의 말·행동·이동을 대신 쓰지 않는다(준비하라고 했으면 준비까지만).\n" +
      "④싸움이 예고되면 정찰 직후 round 0 전투판을 그리고, 베릭스 차례마다 main에 푸시한다.\n" +
      "⑤물건 값은 2024 PHB 표 기준 실버부터. ⑧탐지·길 안내·정찰 능력은 확정된 사실만 — 쓰는 순간 새 위험·장애물을 만들지 않는다(없으면 「위험 없음」, 의도에 맞는 안전한 길). ⑥계약·조건은 앞서 읽어 준 문장을 그대로 인용해 대조한다. ⑦포로·단역 목록을 장면마다 갱신한다." +
      "\n⑩서술은 도구 호출이 끝난 뒤 마지막 메시지에 쓴다(저장·굴림·검증 먼저). 인물의 시간 표현은 core·log의 실제 경과로 계산한다. 매혹·서제스천이 풀릴 때는 그 시점에 의심도·시계를 올린다." +
      "\n⑪이자벨은 35회차부터 베스퍼다 — 그 전의 일·사람(옛 인물의 얼굴 포함)은 모른다(isabel.json unknown). 옛 인물이 재등장하면 이자벨의 반응은 unknown부터 본다." +
      "\n⑫동료의 무기·장비를 서술에 넣기 전 캐릭터 파일의 equipped·attacks를 본다. 플레이어가 이미 정한 작전·조건은 다시 선택지로 묻지 않고 그대로 진행하며, 빈 곳만 묻는다. '쥐다'는 실제 손동작에만." +
      "\n⑯동료·NPC의 대사·행동을 쓰기 전 node tools/who.js <id>로 voice·code·drive·bond·장착을 통째로 읽는다 — grep으로 자르면 말투 설명이 끊긴다(60회차: 이드라를 아이 말투로, 바친 칼을 샥 허리에 씀). 말투 꼬리표만 흉내 내지 말고 그 인물의 나이·직업·관계에서 나오는 문장으로 쓴다." +
      "\n⑱보조 GM을 부를 자리인가 — 전투 준비·정찰(round 0 판), 동료가 판단·의견을 내는 사회 장면, 긴 대기. 부르면 받은 대사의 [지식근거]를 knows와 대조한다(templates/sub_gm_companions.md, 회차 첫 호출 뒤 SendMessage로 이어 부름)." +
      (SUBGM_TRIAL((() => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, "state", "core.json"), "utf8")).session; } catch { return 0; } })())
        ? "\n⑱-강제(68회차 강평) 전투 준비판(round 0)마다 보조 GM을 반드시 부른다 — 안 부르면 lint가 막는다. 동료마다 싸움의 방침을 받아 토큰 note에 적고 차례마다 따른다. 첫 장면은 강제가 아니다(동료가 판단할 자리면 부른다)."
        : "") +
      "\n㉑(67회차 강평) 플레이어가 '결과 본다'고 하면 그 행동의 결과(내성·명중)에서 끊고 차례의 나머지(보조 행동·이동)를 묻는다 — 라운드를 이어 가지 않는다." +
      "\n㉒(67회차 강평) 붙는 조건·제약이 있는 주문(광기의 왕관의 '움직이기 전 근접 공격' 등)은 굴리기 전에 한 줄로 알린다. 플레이어가 주문 이름 없이 효과로 말하면 슬롯을 쓰기 전에 어떤 주문인지 확인한다." +
      "\n㉓(67회차 강평) 새로 나온 NPC가 값·몫을 부르기 전 '이 인물이 무엇을 해 줬나'를 본다 — 한 일이 없으면 값을 먼저 부르지 않는다. 거절당한 일을 원한처럼 되풀이시키지 않는다." +
      "\n㉔(67회차 강평) 짧은 휴식이면 선택지에 '베릭스 생명 주사위 몇 개(남은 수)'를 번호 항목으로 넣는다 — 답이 없으면 안 쓴 것으로 둔다." +
      "\n㉖(68회차 사용자 지시) 인물은 결정권을 말로 선언하지 않는다 — '내가 정한다·고른다·그때 정하지요' 금지. 베릭스의 말과 처지를 받아 수락·거절·망설임을 그 인물의 이유로 쓴다. 성별로 주도권을 한쪽에 몰지 않는다." +
      "\n㉗(68회차 강평) 동료·NPC가 무언가를 발견하거나 '잠깐' 하고 멈춰 세우면 그 자리가 분기점이다 — 거기서 끊고 베릭스에게 묻는다. 본 줄거리의 결말 조건이 채워지면 남은 곁가지를 메타로 짧게 보이고 마무리부터 묻는다." +
      "\n㉘(68회차 강평) '골'을 마을·골짜기의 줄임말로 쓰지 않는다 — 대사의 '우리 골·이 골·골 사람'도. 골짜기 마을·마을·마을 사람으로." +
      "\n⑰동료·NPC를 목격자·참여자로 적기 전 지금 동행 명단(_index party·at)과 대조한다 — 위에 남은 사람을 '봤다'고 쓰지 않는다(60회차: 네리)." +
      (() => { try { const r = require("./roster.js").companions(); return r.length ? "\n⑰-명단 지금 동행(단역 포함): " + r.map((c) => c.name).join("·") + " — 이 사람들은 장면에 있다. 한동안 안 나온 사람을 빠뜨리지 말고, 갈라서면 at에서 '동행'을 지운다(68회차 강평: 카야)." : ""; } catch { return ""; } })() +
      "\n⑲(65회차 강평) NPC가 반응·조건·거래를 내놓기 전 world_canon.md의 문화·힘 관계와 대조한다 — 진 쪽에 억지 조건을 짜내지 않는다. 설계 문서의 숨긴 사실(날짜·수·값으로 감춘 정보)을 '현재 상황' 목록에도 먼저 적지 않는다." +
      "\n⑬장면에 '모두'를 부르면 at:상점 명단(_minor 포함)을 다시 훑는다 — grep -l '\"at\": \"상점\"' state/npcs/*.json 와 _minor.json." +
      (fs.existsSync(path.join(ROOT, "state", "battle.json"))
        ? "\n⑨전투 중 — CLAUDE.md '전투 서술 예문'대로: 라운드 제목만 두고, 행동마다 굵은 제목 없이 서술 문단(누가 누구에게·어떻게·보이는 결과, 두세 문장 이상) → 바로 아래 > 인용 블록에 '공격자 → 대상: 합계 vs AC — 명중(보정 설명)' / '피해: 주사위[값]+보정 = 합 → 대상 현재/최대'. 좌표는 서술에 넣지 않고 '현재 상황' 목록에만." +
          "\n㉕(67회차 강평) 동료 차례마다 node tools/assist.js turn <id> — 곁의 적이면 근접 무기, '⚑ 모인 적'이면 광역 주문을 먼저 따진다(나딘 불꽃 화살·리브 손쇠뇌로 다시 판단한 일)." +
          (regenWarn() ? "\n⚠ " + regenWarn() : "") +
          "\n⑳(65회차 강평) 여는 행동(베릭스의 선제 주문 등)은 베릭스의 1라운드 차례로 친다 — 그보다 높은 순번은 대기 지시가 없으면 1라운드에 그대로 행동한다. 환상력은 지정이 없어도 닿는 차례마다 피해를 준다." +
          "\n⑭적 차례 중 적이 베릭스 곁(1.5m)을 벗어나거나 반응 주문 조건이 생기면 거기서 멈추고 '기회 공격을 쓰시겠습니까?'를 묻는다(동료의 반응은 GM이 정한다)." +
          "\n⑮슬롯·영감의 말·물약 같은 자원을 쓰면 그 자리에서 battle.json 베릭스 토큰 메모와 verrix.json을 함께 고친다(HP만 battle.json, 끝날 때 옮김) — validate.js가 둘을 대조한다."
        : "")
  );
} else if (cmd === "lint") {
  const info = stdin();
  if (!recording() || info.stop_hook_active || !info.transcript_path) process.exit(0);
  let problems = [];
  try {
    problems = check(lastAssistantText(info.transcript_path), { combat: fs.existsSync(path.join(ROOT, "state", "battle.json")) });
  } catch {
    process.exit(0);
  }
  problems.push(...subgmCheck(info.transcript_path));
  try { problems.push(...presenceCheck(lastAssistantText(info.transcript_path))); } catch {}
  { const rw = fs.existsSync(path.join(ROOT, "state", "battle.json")) ? regenWarn() : ""; if (rw) problems.push(rw); }
  if (!problems.length) process.exit(0);
  console.log(
    JSON.stringify({
      decision: "block",
      reason:
        "방금 GM 답변에서 점검에 걸린 것: " +
        problems.map((p, i) => `${i + 1}) ${p}`).join(" / ") +
        ". 해당 문장만 고쳐 다시 출력하라. 사과는 한 줄로, 장면 진행은 그대로.",
    })
  );
} else if (cmd === "test") {
  const arg = process.argv.slice(3).join(" ");
  const r = check(arg === "-" ? fs.readFileSync(0, "utf8") : arg);
  console.log(r.length ? r.join("\n") : "통과");
} else {
  console.log("사용법: node tools/gm-guard.js remind | lint | test \"문장\"");
}
