#!/usr/bin/env node
/* 대화 압축 뒤 다시 읽기(67회차, 2026-12-14 사용자 지시).
 * 압축되면 인물의 말투·전술·자원과 전투 규칙이 요약에서 빠져, 동료 차례를 판 위의 숫자만 보고 굴리게 된다
 * (67회차: 나딘이 모인 적에게 불꽃 화살만, 리브가 쌍둥이 인장 자단검 대신 손쇠뇌만).
 * 세션 시작 훅이 source=compact일 때 이 파일을 돌린다. 손으로도: node tools/recall.js */
const { execSync } = require("child_process");
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
const run = (c) => { try { return execSync(c, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); } catch (e) { return (e.stdout || "") + (e.stderr || ""); } };
const out = [];
out.push("[압축 뒤 다시 읽기 — 진행 전에 아래를 다시 본 것으로 삼는다]");
const as = run("node tools/assist.js");
const m = as.match(/동행:\s*([^\s(]+(?:,\s*[^\s(]+)*)/);
const ids = m ? m[1].split(/,\s*/).filter(Boolean) : [];
if (ids.length) { out.push("\n=== 동행 인물 파일(who.js) ==="); out.push(run("node tools/who.js " + ids.join(" "))); }
out.push("\n=== 동행 자원·먼저 꺼낼 것(assist.js) — at이 낡았으면 --with/--without ===");
out.push(as);
if (fs.existsSync(path.join(ROOT, "state/battle.json"))) {
  out.push("\n=== 전투 중 ===");
  out.push(run("node tools/battle.js board"));
  out.push(`동료 차례를 굴리기 전에(압축 뒤 빠지던 것):
 ① 광역 주문 — 적 셋 이상이 반경 안에 모이고 아군이 없으면 화염구·천둥파 등을 먼저 본다(battle.js sphere 중심 m)
 ② 쌍둥이 인장 — 이자벨(여명서린 레이피어)·리브(황혼의 자단검)가 같은 대상을 치면 뒤에 친 쪽 +1d6. 인장 무기로만(손쇠뇌·평범한 단검 X)
 ③ 리브는 붙을 수 있으면 자단검이 먼저(code.does). 이자벨은 1대1 은신 공격(Rakish Audacity)
 ④ 베릭스가 "결과 본다"면 그 행동의 결과에서 멈추고 차례 나머지(보조 행동·이동·매혹의 마법)를 묻는다
 ⑤ 적 차례 중 베릭스 곁을 떠나는 적 → 멈추고 기회 공격을 묻는다
 ⑥ 플레이어가 아직 이름을 모르는 인물은 secret_terms.txt — 서술에 이름을 쓰지 않는다`);
}
const core = JSON.parse(fs.readFileSync(path.join(ROOT, "state/core.json"), "utf8"));
const sc = path.join(ROOT, `gm_notes/S${core.session}_scenario.md`);
if (fs.existsSync(sc)) out.push(`\n설계 문서: gm_notes/S${core.session}_scenario.md — 지금 장면의 절을 다시 연다(GM 전용). 숨긴 이름: gm_notes/secret_terms.txt`);
out.push("진행 안내 한 줄도 한국어로. 화면 코드(index.html)를 고쳤으면 turn.js가 함께 커밋한다 — 배포는 페이지 판번호로 확인.");
console.log(out.join("\n"));
