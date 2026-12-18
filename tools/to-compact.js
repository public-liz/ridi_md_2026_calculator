// 리디 GraphQL 응답(JSON 파일들)을 계산기용 압축 형식으로 변환
// 사용: node tools/to-compact.js <출력.json> [--list 목록id] [--tab 탭이름] <응답1.json> [응답2.json ...]
const fs = require('fs');
global.window = {};
require('../js/parsers.js');
const args = process.argv.slice(2);
const outFile = args.shift();
let list = null, tab = '';
const files = [];
while (args.length) {
  const a = args.shift();
  if (a === '--list') list = args.shift();
  else if (a === '--tab') tab = args.shift();
  else files.push(a);
}
const map = new Map();
for (const f of files) {
  for (const b of window.RidiParsers.parse(fs.readFileSync(f, 'utf8')).books) {
    if (map.has(b.id)) continue;
    const c = { i: b.id, t: b.title, a: b.author, g: b.genre, s: b.subGenre, tab: b.tab || tab, l: b.mdLabel, p: b.price };
    if (b.episodes != null) { c.e = b.episodes; c.u = b.unit; }
    if (b.options && b.options.md) { c.me = b.options.md.episodes; c.mp = b.options.md.price; }
    map.set(b.id, c);
  }
}
const out = { format: 'ridi-md-compact', v: 1, ...(list ? { list } : {}), collectedAt: new Date().toISOString(), count: map.size, books: [...map.values()] };
fs.writeFileSync(outFile, JSON.stringify(out));
console.log(outFile, map.size);
