/*
 * 리디 메가 마크다운 참여작 전체 수집 스크립트
 *
 * 사용법 (PC 크롬/엣지)
 *  1. 리디에 로그인하고 https://ridibooks.com/mega-markdown/2026 의 ⚡참여작⚡ 탭을 연다
 *  2. F12 → Console 탭에 이 파일 내용을 전부 붙여넣고 Enter
 *     (처음이면 "allow pasting" 입력을 요구할 수 있음)
 *  3. 안내가 나오면 참여작 안의 다른 장르 탭(예: 웹툰)을 한 번 누른다
 *  4. 13개 탭을 끝까지 받아오면 markdown.json 파일이 자동으로 다운로드된다 (수 분 소요)
 *  5. 그 파일을 계산기 저장소의 data/markdown.json 으로 올리거나, 계산기 불러오기에 붙여넣는다
 *
 * 리디 페이지가 보내는 참여작 요청 하나를 그대로 복제해서 탭·페이지만 바꿔 보낸다.
 * 로그인 정보는 브라우저가 알아서 붙이며, 스크립트는 아무 데도 전송하지 않는다.
 */
(async () => {
  const TABS = {
    2772: '만화', 2773: '웹툰', 2782: 'BL 웹툰', 2783: 'BL 만화', 2780: 'BL 소설 e북', 2781: 'BL 웹소설',
    2778: '판타지 소설 e북', 2779: '판타지 웹소설', 2774: '로맨스 소설 e북', 2775: '로맨스 웹소설',
    2776: '로판 소설 e북', 2777: '로판 웹소설', 2784: '도서'
  };
  const DELAY_MS = 400;
  const log = (...a) => console.log('%c[마크다운 수집]', 'color:#1a6fc0;font-weight:bold', ...a);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const TARGET = /markdownBookTab/i;

  // ---------- 1. 페이지의 참여작 요청 가로채기 ----------
  const captured = await new Promise((resolve) => {
    const orig = window.fetch;
    window.fetch = async function (input, init) {
      try {
        const isReq = typeof Request !== 'undefined' && input instanceof Request;
        const url = isReq ? input.url : String(input);
        const body = init && typeof init.body === 'string' ? init.body : isReq ? await input.clone().text() : '';
        if (TARGET.test(body) || TARGET.test(url)) {
          const headers = {};
          new Headers((init && init.headers) || (isReq ? input.headers : {})).forEach((v, k) => (headers[k] = v));
          window.fetch = orig;
          resolve({ url, method: (init && init.method) || (isReq ? input.method : 'GET'), headers, body });
        }
      } catch (e) { /* 무시 */ }
      return orig.apply(this, arguments);
    };
    // XHR로 요청하는 경우
    const XO = XMLHttpRequest.prototype.open, XS = XMLHttpRequest.prototype.send, XH = XMLHttpRequest.prototype.setRequestHeader;
    XMLHttpRequest.prototype.open = function (m, u) { this.__c = { method: m, url: String(u), headers: {} }; return XO.apply(this, arguments); };
    XMLHttpRequest.prototype.setRequestHeader = function (k, v) { if (this.__c) this.__c.headers[k.toLowerCase()] = v; return XH.apply(this, arguments); };
    XMLHttpRequest.prototype.send = function (b) {
      const c = this.__c;
      if (c && (TARGET.test(c.url) || (typeof b === 'string' && TARGET.test(b)))) {
        XMLHttpRequest.prototype.open = XO; XMLHttpRequest.prototype.send = XS; XMLHttpRequest.prototype.setRequestHeader = XH;
        resolve({ ...c, body: typeof b === 'string' ? b : '' });
      }
      return XS.apply(this, arguments);
    };
    log('준비 완료. 참여작 안의 다른 장르 탭을 한 번 눌러 주세요. (안 되면 목록을 아래로 스크롤)');
  });
  log('요청 확인:', captured.method, captured.url);

  // ---------- 2. 변수 위치 찾기 ----------
  let bodyObj = null, urlObj = null, vars;
  if (captured.body) {
    bodyObj = JSON.parse(captured.body);
    const op = Array.isArray(bodyObj) ? bodyObj.find((x) => TARGET.test(JSON.stringify(x))) : bodyObj;
    vars = op.variables || (op.variables = {});
    if (Array.isArray(bodyObj)) bodyObj = op;
  } else {
    urlObj = new URL(captured.url, location.href);
    vars = JSON.parse(urlObj.searchParams.get('variables') || '{}');
  }
  function findKey(obj, test, path = []) {
    if (!obj || typeof obj !== 'object') return null;
    for (const k of Object.keys(obj)) {
      if (test(k, obj[k])) return [...path, k];
      const r = findKey(obj[k], test, [...path, k]);
      if (r) return r;
    }
    return null;
  }
  const getP = (o, p) => p.reduce((a, k) => a[k], o);
  const setP = (o, p, v) => { const last = p[p.length - 1]; getP(o, p.slice(0, -1))[last] = v; };
  const tabPath = findKey(vars, (k, v) => /tab/i.test(k) && TABS[Number(v)] != null);
  const pagePath = findKey(vars, (k, v) => /^page(Number|No|Index)?$/i.test(k) && typeof v === 'number');
  const offsetPath = findKey(vars, (k, v) => /offset|skip/i.test(k) && typeof v === 'number');
  const cursorPath = findKey(vars, (k) => /^(after|cursor)$/i.test(k));
  log('변수:', JSON.stringify(vars), '| 탭:', tabPath, '페이지:', pagePath || offsetPath || cursorPath);
  if (!tabPath) { console.error('탭 id 변수를 찾지 못했습니다. 위 "변수:" 줄을 복사해 알려 주세요.'); return; }
  if (!pagePath && !offsetPath && !cursorPath) log('페이지 변수가 없어 탭마다 한 번만 받습니다.');
  const pageBase = pagePath ? (getP(vars, pagePath) === 0 ? 0 : 1) : 0;

  async function send() {
    let url = captured.url, body;
    if (urlObj) { const u = new URL(urlObj); u.searchParams.set('variables', JSON.stringify(vars)); url = u.toString(); }
    else body = JSON.stringify(bodyObj);
    const h = { ...captured.headers };
    delete h['content-length'];
    for (let attempt = 0; attempt < 3; attempt++) {
      const r = await fetch(url, { method: captured.method, headers: h, body, credentials: 'include' });
      if (r.ok) return r.json();
      log('응답', r.status, '— 잠시 후 다시 시도');
      await sleep(2000 * (attempt + 1));
    }
    throw new Error('요청 실패');
  }
  const findVal = (o, key) => { const p = findKey(o, (k) => k === key); return p ? getP(o, p) : null; };

  // ---------- 3. 필요한 정보만 추리기 ----------
  function compact(entry, tabName) {
    const bk = entry.book || entry;
    const s = bk.series;
    const cats = bk.categories || [];
    const top = cats.find((c) => c.parentId === 0) || cats[cats.length - 1] || {};
    const sub = cats.filter((c) => c.parentId !== 0).sort((a, b) => (a.priority || 99) - (b.priority || 99))[0];
    const o = {
      i: String((s && s.id) || bk.id),
      t: (s && s.title) || (bk.title && bk.title.main) || bk.title,
      a: (bk.authors || []).filter((x) => !x.role || x.role === 'AUTHOR').map((x) => x.name).join(', '),
      g: top.name || '', s: sub ? sub.name : '', tab: tabName,
      l: (entry.markdownLabels || []).map((x) => x.name).join(', ')
    };
    if (s) {
      const free = (s.freeEpisodeCountInfo && s.freeEpisodeCountInfo.purchase) || 0;
      o.e = Math.max(0, (s.totalEpisodeCount || 0) - free);
      o.u = s.unit || '화';
      const pi = s.priceInfo || {}, all = pi.purchaseAll || {};
      o.p = all.sellingPrice != null ? all.sellingPrice : all.fullPrice;
      const per = pi.purchase && pi.purchase.maxPrice, rate = all.maxDiscountRate;
      if (o.p == null && pi.purchase) o.p = (per || pi.purchase.minPriceNonZero || 0) * o.e;
      if (per && rate && all.fullPrice > all.sellingPrice) {
        const off = (per * rate) / 100, n = Math.round((all.fullPrice - all.sellingPrice) / off);
        if (n > 0 && n < o.e) { o.me = n; o.mp = n * (per - off); }
      }
    } else {
      const set = bk.set, pp = (set && set.priceInfo && (set.priceInfo.purchaseAll || set.priceInfo.purchase)) || (bk.priceInfo && bk.priceInfo.purchase) || {};
      o.p = pp.sellingPrice != null ? pp.sellingPrice : pp.fullPrice;
      if (set && set.title) o.t = set.title;
      if (set && set.id) o.i = String(set.id);
    }
    return o;
  }

  // ---------- 4. 전 탭 · 전 페이지 수집 ----------
  const out = new Map();
  let reqCount = 0;
  for (const [tabId, tabName] of Object.entries(TABS)) {
    setP(vars, tabPath, typeof getP(vars, tabPath) === 'string' ? String(tabId) : Number(tabId));
    let page = pageBase, offset = 0, cursor = null, got = 0, total = null;
    if (cursorPath) setP(vars, cursorPath, null);
    for (let guard = 0; guard < 1000; guard++) {
      if (pagePath) setP(vars, pagePath, page);
      if (offsetPath) setP(vars, offsetPath, offset);
      if (cursorPath && cursor) setP(vars, cursorPath, cursor);
      const json = await send(); reqCount++;
      if (json.errors) console.warn('GraphQL 오류', json.errors);
      const sec = findVal(json, 'markdownBookTabBooks') || {};
      const books = sec.books || [];
      total = sec.totalCount != null ? sec.totalCount : total;
      for (const b of books) {
        const c = compact(b, tabName);
        if (!out.has(c.i)) out.set(c.i, c);
      }
      got += books.length;
      log(`${tabName}: ${got}${total != null ? ' / ' + total : ''}종 (전체 ${out.size}종)`);
      if (!books.length || (total != null && got >= total) || (!pagePath && !offsetPath && !cursorPath)) break;
      page++; offset += books.length;
      if (cursorPath) { cursor = findVal(sec, 'endCursor'); if (!cursor) break; }
      await sleep(DELAY_MS);
    }
  }

  // ---------- 5. 파일로 저장 ----------
  const result = { format: 'ridi-md-compact', v: 1, collectedAt: new Date().toISOString(), count: out.size, books: [...out.values()] };
  const blob = new Blob([JSON.stringify(result)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = 'markdown.json'; a.click();
  log(`완료: ${out.size}종, 요청 ${reqCount}회. markdown.json 다운로드됨.`);
})();
