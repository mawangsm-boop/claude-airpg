#!/usr/bin/env node
/* 연대기 지도용 주사위 통계 — logs/rolls.log 를 읽어 state/chronicle.json 의 rolls 를 다시 채운다.
   쓰기: node tools/chronicle.js        (굴림 기록은 43회차부터, 굴린 사람은 기록에 없다) */
const fs=require("fs"),path=require("path");
const root=path.join(__dirname,"..");
const file=path.join(root,"state/chronicle.json");
const out={};
let skipped=0;
for(const line of fs.readFileSync(path.join(root,"logs/rolls.log"),"utf8").split("\n")){
  const c=line.split("\t"); if(c.length<3) continue;
  const s=(c[1].match(/^S(\d+)$/)||[])[1]; if(!s) continue;
  const o=out[s]||(out[s]={n:0,d20:0,n20:0,n1:0}); o.n++;
  const m=c.slice(2).join(" ").match(/^\s*(?:(adv|dis):)?1d20((?:[+-]\d+(?:d\d+)?)*)\s*→\s*(.*?)\s*=\s*(-?\d+)/);
  if(!m){ if(/1d20/.test(line)) skipped++; continue; }
  const dice=((m[3].match(/\[([^\]]*)\]/)||[])[1]||"").match(/\d+/g);
  if(!dice){ skipped++; continue; }
  const v=dice.map(Number), nat=m[1]==="dis"?Math.min(...v):Math.max(...v), r={e:(m[1]?m[1]+":":"")+"1d20"+(m[2]||""),nat,t:+m[4]};
  o.d20++; if(nat===20) o.n20++; if(nat===1) o.n1++;
  if(!o.best||r.t>o.best.t) o.best=r;
  if(!o.worst||r.t<o.worst.t) o.worst=r;
}
const src=fs.readFileSync(file,"utf8");
const rows=Object.keys(out).sort((a,b)=>a-b).map(k=>`  "${k}":${JSON.stringify(out[k])}`).join(",\n");
const next=src.replace(/"rolls":\{[\s\S]*\}\s*\n\}\}\s*$/,()=>`"rolls":{\n${rows}\n }\n}}\n`);
JSON.parse(next);
if(!/"rolls":\{\n/.test(next)) throw new Error("rolls 자리를 찾지 못했다");
fs.writeFileSync(file,next);
console.log(`굴림 통계: ${Object.keys(out).length}회차, 읽지 못한 d20 줄 ${skipped}`);
