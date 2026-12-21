(function () {
  const P = window.RidiParsers, C = window.RidiCalc;
  const LS = 'ridiMd.v1', LS_PART = 'ridiMd.participants.v1';
  const CATS = [
    { k: 'buy', n: '구매' }, { k: 'confirm', n: '확정' }, { k: 'consider', n: '고민' }, { k: 'keep', n: '보관' }
  ];
  const catName = (k) => (CATS.find((c) => c.k === k) || {}).n || k;
  const SRC_NAMES = { cart: '카트', interest: '관심작품', wishlist: '위시리스트', markdown: '참여작', search: '참여작 검색', manual: '직접', purchase: '구매 내역' };

  // ---------- 상태 ----------
  let S = load();
  let PART = loadPart(); // id -> {title,author,genre,price}
  const LS_LISTS = 'ridiMd.eventLists.v1';
  let EL = (() => { try { return JSON.parse(localStorage.getItem(LS_LISTS) || '{}'); } catch (e) { return {}; } })(); // listId -> {key: title}
  const saveLists = () => { try { localStorage.setItem(LS_LISTS, JSON.stringify(EL)); } catch (e) { toast('대상 목록 저장 실패'); } };
  let EVENTS = null, RULES = [];
  const sel = { wish: new Set(), plan: new Set() };
  let searchCands = [];

  function load() {
    const d = { items: {}, plan: {}, baseDate: '', apiOverride: {}, eventsOverride: '', ui: { tab: 'wish', planCat: 'confirm' } };
    try { return Object.assign(d, JSON.parse(localStorage.getItem(LS) || '{}')); } catch (e) { return d; }
  }
  function loadPart() { try { return JSON.parse(localStorage.getItem(LS_PART) || '{}'); } catch (e) { return {}; } }
  function save() { localStorage.setItem(LS, JSON.stringify(S)); }
  // 이벤트별 대상 작품 목록에 들어 있는지
  function inListsOf(it) {
    const t = normT(it.title);
    return Object.keys(EL).filter((l) => (it.id && EL[l][it.id] != null) || Object.values(EL[l]).some((x) => normT(typeof x === 'string' ? x : x.title) === t));
  }
  const listName = (l) => ((EVENTS && EVENTS.lists) || []).find((x) => x.id === l)?.name || l;
  const addable = (it) => it.md === true || inListsOf(it).length > 0;
  function savePart() {
    try { localStorage.setItem(LS_PART, JSON.stringify(PART)); } catch (e) { toast('참여작 목록이 너무 커서 저장 실패 (이번 접속 동안만 유지)'); }
  }

  // ---------- 유틸 ----------
  const $ = (s) => document.querySelector(s);
  const h = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const won = (n) => (n == null || n === '' ? '-' : Number(n).toLocaleString('ko-KR') + '원');
  const fmtU = (r, n) => (r.unit === 'episodes' ? Number(n || 0).toLocaleString('ko-KR') + '화' : won(n));
  const tierMin = (r, m) => (r.unit === 'episodes' ? m + '화' : (m / 10000).toLocaleString() + '만');
  const pt = (n) => Number(n || 0).toLocaleString('ko-KR') + 'P';
  const normT = (s) => C.norm(s).replace(/[^\p{L}\p{N}]/gu, '');
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('on'), 2200); }
  function todayKST() { return new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10); }
  const itemsArr = () => Object.values(S.items);

  // ---------- 데이터 로드 ----------
  async function fetchJSON(url) { const r = await fetch(url, { cache: 'no-cache' }); if (!r.ok) throw new Error(url + ' ' + r.status); return r.json(); }
  async function init() {
    await loadEvents();
    await loadBaseData();
    normalizeItems(); save();
    bind();
    switchTab(S.ui.tab || 'wish');
    renderAll();
  }
  async function loadEvents() {
    if (!EVENTS) {
      try { EVENTS = await fetchJSON('data/events.json'); } catch (e) { EVENTS = { period: { start: todayKST(), end: todayKST() }, events: [] }; toast('events.json 로드 실패'); }
    }
    RULES = C.flattenRules(EVENTS);
    $('#eventInfo').textContent = `이벤트 기간 ${C.md(EVENTS.period.start)} ~ ${C.md(EVENTS.period.end)}` + (EVENTS.updated ? ` · 이벤트 정보 ${C.md(EVENTS.updated).replace(/\(.\)/, '')} 업데이트` : '');
  }

  // ---------- 작품 병합 ----------
  // 저장소 data/markdown.json(수집 스크립트 결과)에서 읽은 참여작. localStorage에는 넣지 않는다
  let PART_BASE = {}, PART_BASE_T = new Set(), PART_KEY = new Map();
  // 작품 키: 세트 표기·꺾쇠·권수 표기를 떼고 비교
  const workKey = (t) => normT(String(t || '').replace(/^\s*\[[^\]]*세트\]\s*/, '').replace(/[<>]/g, ' ').replace(/\(총\s*\d+\s*권\)/g, '').replace(/\s*세트\s*$/, '').replace(/^\s*개정판\s*\|\s*/, ''));
  async function loadBaseData() {
    // 이벤트에서 빠진 대상 목록은 이 브라우저 저장분에서도 지운다
    const keep = new Set((EVENTS.lists || []).map((l) => l.id));
    for (const k of Object.keys(EL)) if (!keep.has(k)) delete EL[k];
    saveLists();
    try {
      const j = await fetchJSON('data/markdown.json');
      for (const c of j.books || []) { const { id, ...rest } = P.fromCompact(c, true); PART_BASE[id] = rest; PART_BASE_T.add(normT(rest.title)); const k = workKey(rest.title); (PART_KEY.get(k) || PART_KEY.set(k, []).get(k)).push(id); }
    } catch (e) { /* 파일 없음 */ }
    for (const l of (EVENTS.lists || [])) {
      try {
        const j = await fetchJSON(`data/lists/${l.id}.json`);
        EL[l.id] = EL[l.id] || {};
        for (const c of j.books || []) { const { id, md, ...rest } = P.fromCompact(c, null); if (!(id in EL[l.id])) EL[l.id][id] = rest; }
      } catch (e) { /* 파일 없음 */ }
    }
  }
  const partCount = () => Object.keys(PART).length + Object.keys(PART_BASE).filter((k) => !PART[k]).length;
  function isParticipant(b) {
    if (b.id && (PART[b.id] || PART_BASE[b.id])) return true;
    const t = normT(b.title);
    if (PART_BASE_T.has(t)) return true;
    return Object.values(PART).some((p) => normT(p.title) === t);
  }
  // 할인 구간이 있는 작품은 기본을 '할인구간'으로 (사용자가 직접 고른 경우는 유지)
  // 구매 범위와 가격이 어긋난 저장분(할인구간인데 전체 가격) 바로잡기
  function normalizeItems() {
    itemsArr().forEach(defaultBuyMode);
    itemsArr().forEach((it) => { if (!it.bought && !it.priceEdited && it.options && it.options[it.buyMode]) applyMode(it); });
  }
  function defaultBuyMode(it) {
    const x = it.options && it.options.md;
    if (!x || it.buyModeSet || it.buyMode === 'md' || it.bought) return;
    it.buyMode = 'md'; applyMode(it);
  }
  // 구매 범위(전체/할인구간)와 이미 산 회차(owned)를 반영해 가격·회차 계산
  // 이미 산 회차는 앞쪽(할인 구간 안)부터라고 가정
  function applyMode(it) {
    if (it.bought) { it.price = it.bought.price; if (it.bought.episodes != null) it.episodes = it.bought.episodes; return; }
    const o = it.options, x = o && o[it.buyMode];
    if (!x) return;
    const md = o.md || x;
    const own = Math.min(Math.max(0, Math.floor(+it.owned || 0)), x.episodes);
    const perMd = md.episodes ? md.price / md.episodes : 0;
    const inMd = Math.min(own, md.episodes), rest = own - inMd;
    const perFull = o.all && o.md && o.all.episodes > o.md.episodes ? (o.all.price - o.md.price) / (o.all.episodes - o.md.episodes) : perMd;
    it.episodes = x.episodes - own;
    it.price = Math.max(0, Math.round(x.price - inMd * perMd - rest * perFull));
  }
  function upsert(b, source) {
    let id = b.id || 't:' + normT(b.title);
    if (!b.id) {
      const hit = itemsArr().find((x) => normT(x.title) === normT(b.title));
      if (hit) id = hit.id;
    }
    const cur = S.items[id];
    if (!cur) {
      S.items[id] = {
        id, title: b.title, author: b.author || '', genre: b.genre || '', price: b.price != null ? b.price : null,
        episodes: b.episodes != null ? b.episodes : null,
        subGenre: b.subGenre || '', unit: b.unit || '', mdLabel: b.mdLabel || '', options: b.options || null, buyMode: 'all',
        buyModeSet: false,
        md: b.md === true || isParticipant(b) ? true : b.md === false ? false : null,
        sources: [source], added: Date.now()
      };
      defaultBuyMode(S.items[id]);
      return 'new';
    }
    for (const k of ['author', 'genre']) if (!cur[k] && b[k]) cur[k] = b[k];
    for (const k of ['subGenre', 'unit', 'mdLabel', 'options']) if (!cur[k] && b[k]) cur[k] = b[k];
    if (b.price != null && !cur.priceEdited) cur.price = b.price;
    if (b.episodes != null && cur.episodes == null) cur.episodes = b.episodes;
    if (cur.options && cur.options[cur.buyMode] && !cur.priceEdited) applyMode(cur);
    if (b.md === true || isParticipant(b)) cur.md = true;
    defaultBuyMode(cur);
    if (!cur.sources.includes(source)) cur.sources.push(source);
    return 'upd';
  }

  // ---------- 불러오기 ----------
  // 관심작품 → 마크다운 참여작(또는 이벤트 대상작)과 맞춰 보기
  function matchWork(b) {
    if (b.id && PART_BASE[b.id]) return { id: b.id, ...PART_BASE[b.id], md: true };
    if (b.id && PART[b.id]) return { id: b.id, ...PART[b.id], md: true };
    const k = workKey(b.title);
    const ids = PART_KEY.get(k) || [];
    if (ids.length) {
      const a = normT(b.author);
      // 형식 추정: '~화' + 그림 작가 있음 → 웹툰, '~화' → 웹소설, 그 외 → e북/세트
      const raw = b.rawTitle || b.title;
      const want = /\d+\s*화|프롤로그|예고편/.test(raw) ? (/,/.test(b.author) ? 'toon' : 'novel') : 'vol';
      const kind = (g) => (/웹툰/.test(g) ? 'toon' : /웹소설/.test(g) ? 'novel' : 'vol');
      let cand = ids.filter((id) => kind(PART_BASE[id].genre) === want);
      if (!cand.length && want === 'toon') return null; // 웹툰을 원작 소설로 잘못 잇지 않는다
      if (!cand.length) cand = ids;
      const byAuthor = a && cand.find((id) => { const pa = normT(PART_BASE[id].author); return pa && (a.includes(pa) || pa.includes(a)); });
      const pickId = byAuthor || (cand.length === 1 ? cand[0] : null);
      if (pickId) return { id: pickId, ...PART_BASE[pickId], md: true };
      return { id: cand[0], ...PART_BASE[cand[0]], md: true, ambiguous: cand.length };
    }
    for (const l of Object.keys(EL)) {
      if (b.id && EL[l][b.id] && typeof EL[l][b.id] !== 'string') return { id: b.id, ...EL[l][b.id], md: null };
      for (const [id, p] of Object.entries(EL[l])) if (typeof p !== 'string' && workKey(p.title) === k) return { id: id.startsWith('t:') ? null : id, ...p, md: null };
    }
    return null;
  }
  function importInterest(text) {
    let books;
    try { books = P.parse(text, 'interest').books.filter((b) => b.interest); } catch (e) { books = []; }
    if (!books.length) {
      // 붙여넣은 응답 여러 개가 이어져 있는 경우
      const parts = text.trim().replace(/}\s*,?\s*{\s*"data"/g, '}\u0000{"data"').split('\u0000');
      if (parts.length > 1) books = parts.flatMap((t) => { try { return P.parse(t, 'interest').books.filter((b) => b.interest); } catch (e) { return []; } });
    }
    return books;
  }
  function doImport(texts) {
    const arr = Array.isArray(texts) ? texts : [$('#importText').value];
    const books = arr.flatMap(importInterest);
    if (!books.length) { $('#importMsg').innerHTML = '<span class="warn">관심작품 데이터를 찾지 못했습니다. (userInterestBook 응답 JSON)</span>'; return; }
    const seen = new Set(); let n = 0, u = 0, amb = 0; const miss = [];
    for (const b of books) {
      if (seen.has(b.id)) continue; seen.add(b.id);
      const m = matchWork(b);
      if (!m) { miss.push(b.title); continue; }
      if (m.ambiguous) amb++;
      const { ambiguous, ...w } = m;
      upsert(w, 'interest') === 'new' ? n++ : u++;
    }
    save();
    $('#importMsg').innerHTML = `<span class="ok">관심작품 ${seen.size}종 중 ${n + u}종 일치 · 신규 ${n} · 갱신 ${u}</span>` +
      (amb ? ` <span class="warn">동명 작품 ${amb}종은 첫 번째로 연결 (확인 필요)</span>` : '') +
      (miss.length ? `<details><summary class="muted">마크다운 대상 아님 ${miss.length}종</summary><div class="muted small">${miss.map(h).join(' · ')}</div></details>` : '');
    $('#importText').value = '';
    renderAll();
  }

  // ---------- 구매 내역 ----------
  const stripBuy = (t) => String(t).replace(/\s*\([^()]*완결[^()]*\)/g, '').replace(/\s+시즌\s*\d+(?=\s|$)/, '').replace(/\s+(외전\s*)?\d+\s*(화|권)(\s.*)?$/, '').replace(/\s+(프롤로그|에필로그|후기)(\s.*)?$/, '').trim();
  function parsePurchases(text) {
    const W = new Map();
    for (const raw of String(text).split(/\r?\n/)) {
      const l = raw.trim(); if (!l) continue;
      const m = l.match(/^(.*?)\s*\(([\d,]+)원\)\s*$/);
      const title = m ? m[1] : l, p = m ? +m[2].replace(/,/g, '') : 0;
      const k = stripBuy(title);
      if (!k) continue;
      const w = W.get(k) || { title: k, rawTitle: title, price: 0, n: 0 };
      w.price += p; w.n++; W.set(k, w);
    }
    return [...W.values()];
  }
  function findPurchaseItem(w) {
    const k = workKey(w.title);
    const ep = /\d+\s*화|프롤로그|에필로그/.test(w.rawTitle);
    const episodic = (g) => /웹툰|웹소설/.test(g || '');
    const kindOk = (g) => (ep ? episodic(g) : !episodic(g));
    const ex = itemsArr().find((it) => workKey(it.title) === k && !String(it.id).startsWith('adj:') && (kindOk(it.genre) || !it.genre));
    if (ex) return ex.id;
    let ids = PART_KEY.get(k) || [];
    const epi = ids.filter((id) => /웹툰|웹소설/.test(PART_BASE[id].genre));
    if (ep && epi.length) ids = epi; else if (!ep) ids = ids.filter((id) => !/웹툰|웹소설/.test(PART_BASE[id].genre)).concat(ids);
    if (ids.length) { upsert({ id: ids[0], ...PART_BASE[ids[0]], md: true }, 'purchase'); return ids[0]; }
    const m = matchWork({ title: w.title, rawTitle: w.rawTitle, author: '' });
    if (m) { const { ambiguous, ...x } = m; upsert(x, 'purchase'); return x.id || 't:' + normT(x.title); }
    // 외전·AU 등: 제목이 본편 제목으로 시작하면 본편에 합침 (가장 긴 제목 우선)
    let best = null;
    for (const it of itemsArr()) { const ik = workKey(it.title); if (ik.length >= 4 && k.startsWith(ik) && kindOk(it.genre) && (!best || ik.length > best[1])) best = [it.id, ik.length]; }
    if (best) return best[0];
    for (const [pk, pids] of PART_KEY) if (pk.length >= 4 && k.startsWith(pk) && (!best || pk.length > best[1])) { const id = pids.find((x) => kindOk(PART_BASE[x].genre)); if (id) best = [id, pk.length]; }
    if (best) { upsert({ id: best[0], ...PART_BASE[best[0]], md: true }, 'purchase'); return best[0]; }
    const id = 'buy:' + normT(w.title);
    if (!S.items[id]) S.items[id] = { id, title: w.title, author: '', genre: '', price: w.price, episodes: null, subGenre: '', unit: '', mdLabel: '', options: null, buyMode: 'all', md: null, sources: ['purchase'], added: Date.now() };
    return id;
  }
  function importPurchases(text) {
    const date = $('#buyImpDate').value || clampDate(todayKST());
    const works = parsePurchases(text);
    if (!works.length) { $('#buyImpMsg').innerHTML = '<span class="warn">구매 내역을 찾지 못했어요.</span>'; return; }
    let mdSum = 0, md = 0, other = 0;
    const byId = new Map();
    for (const w of works) {
      const id = findPurchaseItem(w);
      const isSet = /세트|\(총\s*\d+\s*권\)/.test(w.title) || !/\d+\s*(화|권)|프롤로그|에필로그/.test(w.rawTitle);
      const g = byId.get(id) || { price: 0, n: 0, isSet };
      g.price += w.price; g.n += w.n; byId.set(id, g);
    }
    for (const [id, w] of byId) {
      const it = S.items[id];
      const isSet = w.isSet;
      it.bought = { date, price: w.price, episodes: isSet ? (it.episodes != null && !it.options ? it.episodes : null) : w.n, lines: w.n };
      it.priceEdited = true; applyMode(it);
      if (!it.sources.includes('purchase')) it.sources.push('purchase');
      S.plan[id] = { cat: 'buy', date };
      if (it.md === true) { mdSum += w.price; md++; } else other++;
    }
    // 리디에서 확인한 마크다운 금액과 차이 보정
    const conf = P.toNum($('#buyImpMd').value);
    const adjId = 'adj:' + date;
    delete S.items[adjId]; delete S.plan[adjId];
    const allMd = sumPrice(planItems('buy').filter((x) => x.plan.date === date && x.md === true && !String(x.id).startsWith('adj:')));
    let adjTxt = '';
    if (conf && conf !== allMd) {
      S.items[adjId] = { id: adjId, title: `${C.md(date)} 확인 금액 보정`, author: '', genre: '(보정)', price: conf - allMd, episodes: 0, subGenre: '', unit: '', mdLabel: '', options: null, buyMode: 'all', md: true, sources: ['purchase'], added: Date.now(), bought: { date, price: conf - allMd, episodes: 0 } };
      S.plan[adjId] = { cat: 'buy', date };
      adjTxt = ` · 확인 금액과 차이 ${won(conf - allMd)} 보정`;
    }
    save();
    $('#buyImpMsg').innerHTML = `<span class="ok">${C.md(date)} 구매 ${byId.size}작품 반영 · 마크다운 ${md}작품 ${won(mdSum)}${other ? ` · 마크다운 아님 ${other}작품` : ''}${adjTxt}</span>`;
    $('#buyImpText').value = '';
    replan();
  }

  // ---------- 검색 ----------
  function localSearch(q) {
    const t = normT(q);
    if (!t) return [];
    const res = [];
    const seen = new Set();
    const hit = (p) => normT(p.title).includes(t) || normT(p.author).includes(t);
    for (const [id, p] of [...Object.entries(PART), ...Object.entries(PART_BASE)]) {
      if (seen.has(id)) continue;
      if (hit(p)) { res.push({ id: id.startsWith('t:') ? null : id, ...p, md: true }); seen.add(id); if (res.length >= 50) return res; }
    }
    // 이벤트 대상작 목록(벨캉스 등)도 검색
    for (const l of Object.keys(EL)) for (const [id, p] of Object.entries(EL[l])) {
      if (typeof p === 'string' || seen.has(id) || !hit(p)) continue;
      res.push({ id: id.startsWith('t:') ? null : id, ...p, md: null }); seen.add(id);
      if (res.length >= 50) return res;
    }
    return res;
  }
  function renderSearch() {
    const q = $('#searchQ').value.trim();
    const nPart = partCount();
    $('#searchHint').textContent = nPart
      ? `마크다운 참여작 ${nPart.toLocaleString()}종과 이벤트 대상작에서 찾아요.`
      : '마크다운 참여작 목록(data/markdown.json)을 불러오지 못했습니다.';
    const list = q ? localSearch(q).slice(0, 30) : [];
    $('#searchResults').innerHTML = list.length ? list.map((b, i) => {
      const inList = itemsArr().some((x) => (b.id && x.id === b.id) || normT(x.title) === normT(b.title));
      const lists = inListsOf(b);
      return `<div class="item"><div class="t1"><b>${h(b.title)}</b><span class="muted small">${h([b.author, b.genre, won(b.price)].filter(Boolean).join(' · '))}</span>
        ${b.md === true || isParticipant(b) ? mdTag(true) : ''}${lists.map((l) => `<span class="tag cat">${h(listName(l))}</span>`).join('')}${b.mdLabel ? `<span class="tag">${h(b.mdLabel)}</span>` : ''}</div>
        <button data-add="${i}" class="${inList ? '' : 'outline'}" ${inList ? 'disabled' : ''}>${inList ? '목록에 있음' : '추가'}</button></div>`;
    }).join('') : (q ? '<p class="muted small">참여작 목록에 일치하는 작품이 없습니다.</p>' : '');
    $('#searchResults')._list = list;
  }

  // ---------- ① 원하는 작품 목록 ----------
  // 회차 작품: 전체 구매 / 할인 구간만 구매
  function buyModeSel(it) {
    const o = it.options;
    if (!o || !o.md) return '';
    const opt = (k, x, lab) => `<option value="${k}" ${it.buyMode === k ? 'selected' : ''}>${lab} ${x.episodes}${h(it.unit || '화')} ${won(x.price)}</option>`;
    return `<select data-buymode="${h(it.id)}" aria-label="구매 범위">${opt('md', o.md, '할인구간')}${opt('all', o.all, '전체')}</select>` +
      `<label class="own">이미 산 <input type="number" min="0" max="${o[it.buyMode] ? o[it.buyMode].episodes : ''}" data-owned="${h(it.id)}" value="${it.owned || ''}" placeholder="0" aria-label="이미 구매한 회차 수">${h(it.unit || '화')} 제외</label>`;
  }
  // 구매 예정에서 할인구간/전체를 바꿀 수 있는 작품 (이미 산 작품은 제외)
  const canSwitch = (it) => !!(it.options && it.options.md && it.options.all && !it.bought);
  function setMode(it, m) {
    if (!canSwitch(it) || !it.options[m]) return false;
    it.buyMode = m; it.buyModeSet = true; it.priceEdited = false; applyMode(it); return true;
  }
  function mdTag(md) {
    return md === true ? '<span class="tag md">마크다운</span>' : '';
  }
  const genreOf = (it) => it.genre || '(장르 없음)';
  const sumPrice = (arr) => arr.reduce((a, x) => a + (Number(x.price) || 0), 0);
  function wishBase() {
    const q = normT($('#wishFilter').value);
    const src = $('#wishSourceFilter').value;
    const hidePl = $('#wishHidePlanned').checked;
    return itemsArr().filter((it) =>
      (!q || normT(it.title).includes(q) || normT(it.author).includes(q)) &&
      (!src || it.sources.includes(src)) && (!hidePl || !S.plan[it.id]));
  }
  function filteredWish() {
    const gs = S.ui.genres || [];
    return wishBase().filter((it) => !gs.length || gs.includes(genreOf(it)))
      .sort((a, b) => genreOf(a).localeCompare(genreOf(b)) || b.added - a.added);
  }
  function renderWish() {
    const srcs = [...new Set(itemsArr().flatMap((i) => i.sources))];
    const sf = $('#wishSourceFilter'), cur = sf.value;
    sf.innerHTML = '<option value="">모든 출처</option>' + srcs.map((s) => `<option value="${s}">${SRC_NAMES[s] || s}</option>`).join('');
    sf.value = srcs.includes(cur) ? cur : '';
    // 장르 칩 (여러 개 선택)
    const base = wishBase();
    const cnt = {};
    base.forEach((it) => (cnt[genreOf(it)] = (cnt[genreOf(it)] || 0) + 1));
    S.ui.genres = (S.ui.genres || []).filter((g) => cnt[g]);
    const gs = S.ui.genres;
    $('#genreChips').innerHTML = `<button data-genre="" class="${gs.length ? '' : 'on'}">전체 ${base.length}</button>` +
      Object.entries(cnt).sort((a, b) => b[1] - a[1]).map(([g, n]) => `<button data-genre="${h(g)}" class="${gs.includes(g) ? 'on' : ''}">${h(g)} ${n}</button>`).join('');

    const list = filteredWish();
    for (const id of [...sel.wish]) if (!S.items[id]) sel.wish.delete(id);
    $('#wishCount').textContent = `${list.length} / ${itemsArr().length}종`;
    const allOn = list.length && list.every((i) => sel.wish.has(i.id));
    $('#wishTable').innerHTML = `<thead><tr><th style="width:4%"><input type="checkbox" data-all="wish" aria-label="전체 선택" ${allOn ? 'checked' : ''}></th><th>제목</th><th>장르</th><th class="num">가격</th><th>마크다운</th><th>출처</th></tr></thead><tbody>` +
      (list.length ? list.map((it) => {
        const lists = inListsOf(it);
        const sub = [it.author, it.episodes != null ? `${Number(it.episodes).toLocaleString('ko-KR')}${it.unit || '화'}` : ''].filter(Boolean).join(' · ');
        return `<tr class="${sel.wish.has(it.id) ? 'sel' : ''}">
        <td><input type="checkbox" data-sel="wish" data-id="${h(it.id)}" aria-label="선택" ${sel.wish.has(it.id) ? 'checked' : ''}></td>
        <td><div>${h(it.title)}</div><div class="sub">${h(sub)}</div></td>
        <td>${h(it.genre)}${it.subGenre ? `<div class="sub">${h(it.subGenre)}</div>` : ''}</td>
        <td class="num">${won(it.price)}${it.bought ? `<div class="sub ok">구매 완료 ${C.md(it.bought.date)}</div>` : buyModeSel(it) ? `<div>${buyModeSel(it)}</div>` : ''}</td>
        <td>${mdTag(it.md)}${it.mdLabel ? `<span class="tag">${h(it.mdLabel)}</span>` : ''}${lists.map((l) => `<span class="tag cat">${h(listName(l))}</span>`).join('')}${S.plan[it.id] ? `<div class="sub planned">구매 예정 · ${catName(S.plan[it.id].cat)}</div>` : ''}</td>
        <td>${it.sources.map((s) => `<span class="tag">${SRC_NAMES[s] || s}</span>`).join('')}</td></tr>`;
      }).join('')
        : '<tr><td colspan="6" class="muted">작품이 없습니다. 관심작품을 불러오거나 참여작에서 검색해 추가하세요.</td></tr>') + '</tbody>';
    const selItems = [...sel.wish].map((id) => S.items[id]).filter(Boolean);
    $('#wishSelInfo').innerHTML = `<b class="accent">${selItems.length}개 선택</b> · ${won(sumPrice(selItems))}`;
    const dis = selItems.length ? '' : 'disabled';
    $('#wishAddBtns').innerHTML = `<button data-addcat="consider" class="outline" ${dis}>고민에 추가</button><button data-addcat="confirm" class="primary" ${dis}>확정에 추가</button><button data-addcat="keep" ${dis}>보관에 추가</button>`;
  }
  function addToPlan(cat) {
    const ids = [...sel.wish];
    let n = 0, m = 0, bad = 0;
    for (const id of ids) {
      if (!addable(S.items[id])) { bad++; continue; }
      if (!S.plan[id]) { S.plan[id] = { cat, date: '' }; n++; } else if (S.plan[id].cat !== cat) { S.plan[id].cat = cat; m++; }
    }
    sel.wish.clear(); save(); renderAll();
    toast(`${catName(cat)}에 ${n}종 추가` + (m ? ` · ${m}종 이동` : '') + (bad ? ` · 대상 아닌 ${bad}종 제외` : ''));
  }

  // ---------- ② 구매 예정 ----------
  function planItems(cat) {
    return Object.entries(S.plan).filter(([id, p]) => S.items[id] && (!cat || p.cat === cat)).map(([id, p]) => ({ ...S.items[id], inLists: inListsOf(S.items[id]), plan: p }));
  }
  const CAT_NOTE = { buy: '날짜 고정', confirm: '날짜 자동 배치', consider: '', keep: '계산 제외' };
  let planGroups = {};
  function renderPlan() {
    for (const id of [...sel.plan]) if (!S.plan[id]) sel.plan.delete(id);
    const all = planItems();
    $('#planTotal').textContent = `${all.length}종 · ${won(sumPrice(all))}`;
    const selItems = [...sel.plan].map((id) => S.items[id]).filter(Boolean);
    $('#planSelInfo').textContent = `${selItems.length}개 선택`;
    $('#planSelAmt').textContent = won(sumPrice(selItems));
    const dis = selItems.length ? '' : 'disabled';
    $('#planMoveBtns').innerHTML = CATS.map((c) => `<button data-move="${c.k}" ${dis}>${c.n}</button>`).join('');
    $('#btnRemovePlan').disabled = !selItems.length;
    const sw = selItems.filter(canSwitch);
    $('#planModeRow').hidden = !sw.length;
    $('#planModeInfo').textContent = sw.length ? `회차 작품 ${sw.length}종` : '';
    $('#btnSetDate').disabled = !selItems.length;
    if (!$('#planDate').value) $('#planDate').value = clampDate(todayKST());
    $('#planDate').min = EVENTS.period.start; $('#planDate').max = EVENTS.period.end;

    const assign = (lastCalc && lastCalc.assignById) || {};
    planGroups = {};
    $('#planBody').innerHTML = CATS.map((c) => {
      const arr = planItems(c.k);
      const groups = {};
      for (const it of arr) (groups[genreOf(it)] = groups[genreOf(it)] || []).push(it);
      const third = c.k === 'buy' ? '구매일' : c.k === 'confirm' ? '배치' : '';
      const allOn = arr.length && arr.every((i) => sel.plan.has(i.id));
      const closed = (S.ui.closedCats || []).includes(c.k);
      const selN = arr.filter((i) => sel.plan.has(i.id)).length;
      let html = `<details class="catblock" data-catbox="${c.k}" ${closed ? '' : 'open'}><summary class="ch"><h3>${c.n} <span class="muted" style="font-weight:400">${arr.length}종${CAT_NOTE[c.k] ? ' · ' + CAT_NOTE[c.k] : ''}${selN ? ` · <span class="accent">${selN}개 선택</span>` : ''}</span></h3><b>${won(sumPrice(arr))}</b></summary>
        <div class="tablewrap"><table class="t"><thead><tr><th style="width:7%"><input type="checkbox" data-allplan="${c.k}" aria-label="${c.n} 전체 선택" ${allOn ? 'checked' : ''} ${arr.length ? '' : 'disabled'}></th><th>제목</th><th class="num" style="width:22%">가격</th>${third ? `<th style="width:25%">${third}</th>` : ''}</tr></thead><tbody>`;
      if (!arr.length) html += `<tr><td colspan="4" class="muted">작품 없음</td></tr>`;
      for (const g of Object.keys(groups).sort((a, b) => sumPrice(groups[b]) - sumPrice(groups[a]))) {
        const list = groups[g].sort((a, b) => (a.plan.date || assign[a.id] || '').localeCompare(b.plan.date || assign[b.id] || '') || a.title.localeCompare(b.title));
        const key = c.k + '|' + g;
        planGroups[key] = list.map((i) => i.id);
        const gOn = list.every((i) => sel.plan.has(i.id));
        html += `<tr class="gh"><td><input type="checkbox" data-gsel="${h(key)}" aria-label="${h(g)} 선택" ${gOn ? 'checked' : ''}></td><th scope="row">${h(g)} · ${list.length}</th><td class="num">${won(sumPrice(list))}</td>${third ? '<td></td>' : ''}</tr>`;
        html += list.map((it) => `<tr class="${sel.plan.has(it.id) ? 'sel' : ''}">
          <td><input type="checkbox" data-sel="plan" data-id="${h(it.id)}" aria-label="선택" ${sel.plan.has(it.id) ? 'checked' : ''}></td>
          <td>${h(it.title)}${canSwitch(it) ? `<div class="sub pmode">${buyModeSel(it)}</div>` : it.episodes != null && it.options && it.options.md ? `<div class="sub">${it.buyMode === 'md' ? '할인구간' : '전체'} ${it.episodes}${h(it.unit || '화')}${it.owned ? ` (이미 산 ${it.owned}${h(it.unit || '화')} 제외)` : ''}</div>` : ''}</td><td class="num">${won(it.price)}</td>
          ${c.k === 'buy' ? `<td><input type="date" data-pdate="${h(it.id)}" value="${h(it.plan.date)}" min="${EVENTS.period.start}" max="${EVENTS.period.end}" aria-label="구매일">${it.plan.date ? '' : '<div class="sub warn">날짜 필요</div>'}</td>` : ''}
          ${c.k === 'confirm' ? `<td class="accent">${assign[it.id] ? '→ ' + C.md(assign[it.id]) : '-'}</td>` : ''}</tr>`).join('');
      }
      return html + '</tbody></table></div></details>';
    }).join('');
  }
  function clampDate(d) { return C.minD(C.maxD(d, EVENTS.period.start), EVENTS.period.end); }

  // ---------- 포인트 계산 ----------
  let lastCalc = null;
  function getBaseDate() {
    if (!S.baseDate) S.baseDate = clampDate(todayKST());
    return S.baseDate;
  }
  // 합산되는 날(예: 12/25 → 12/24)은 앞 날짜로 계산
  const mergeTo = (d) => ((EVENTS.mergeDays || {})[d] || d);
  const buyDays = (from, to) => C.dateRange(from, to).filter((d) => mergeTo(d) === d);
  // 달성 완료로 표시한 이벤트: 최고 구간으로 보고 더 채우지 않음
  const isDone = (r) => !!(S.done && S.done[r.id]);
  function evalAll(purchases, period, base) {
    return C.evaluate(RULES, purchases, period, base).map((e) => {
      if (!isDone(e.rule)) return e;
      const top = e.rule.tiers.length - 1, tp = e.rule.tiers[top];
      const buckets = e.buckets.map((b, i) => (i ? { ...b, points: 0, next: null } : { ...b, tierIdx: top, points: tp.points != null ? tp.points : b.points, next: null, done: true }));
      return { ...e, buckets, points: buckets.reduce((a, b) => a + b.points, 0) };
    });
  }
  const evPoints = (evals) => evals.reduce((a, e) => a + e.points, 0);
  const dayRuleDates = (conf) => new Set(RULES.filter((r) => (r.aggregate === 'day' || r.eventId === 'today' || r.slot) && (conf == null || !!r.confirmed === conf)).flatMap((r) => (r.slot ? C.dateRange(r.slot.start, r.slot.end) : C.dateRange(r.start, r.end))));
  // 그날 적용되는 오늘의 혜택 요약
  const todayRulesOn = (d) => RULES.filter((r) => (r.slot ? r.slot.start <= d && d <= r.slot.end : r.eventId === 'today' && r.start <= d && d <= r.end));
  function calc(timeMs) {
    const base = getBaseDate();
    const period = EVENTS.period;
    const warns = [];
    const fixed = [];
    for (const it of planItems('buy')) {
      if (!it.plan.date) { warns.push(`‘${it.title}’ 구매일 미설정 → 계산 제외`); continue; }
      fixed.push({ item: it, date: mergeTo(it.plan.date), fixed: true });
    }
    const flex = planItems('confirm');
    const days = buyDays(C.maxD(base, period.start), period.end);
    if (flex.length && !days.length) warns.push('기준 날짜가 이벤트 기간 이후라 확정 작품을 배치할 수 없습니다.');
    const unconf = [...new Set(RULES.filter((r) => !r.confirmed).map((r) => r.eventName))];
    if (unconf.length) warns.push(`추정치 포함: ${unconf.join(', ')} — 실제 공지와 다를 수 있어요`);
    const confD = [...dayRuleDates(true)].sort(), estD = [...dayRuleDates(false)].sort();
    const infoD = (EVENTS.infoDays || []).map((x) => x.date);
    const none = days.filter((d) => !confD.includes(d) && !estD.includes(d) && !infoD.includes(d));
    warns.push(`오늘의 혜택: ${confD.length ? confD.map(C.md).join(', ') + ' 확정' : '확정 없음'}${estD.length ? ` · ${estD.map((d) => C.md(d).replace(/\(.\)/, '')).join(', ')}는 작년 기준 추정` : ''}${none.length ? ` · ${none.map((d) => C.md(d).replace(/\(.\)/, '')).join(', ')}는 정보 없음` : ''}`);

    const res = C.optimize(RULES.filter((r) => !isDone(r)), fixed, flex, days, { timeMs: timeMs || 400 });
    const planned = flex.map((it, i) => ({ item: it, date: res.assign[i], fixed: false })).filter((p) => p.date);
    const all = [...fixed, ...planned];
    const evals = evalAll(all, period, base);
    const naive = days.length ? evPoints(evalAll([...fixed, ...flex.map((it) => ({ item: it, date: days[0] }))], period, base)) : 0;
    const assignById = {};
    planned.forEach((p) => (assignById[p.item.id] = p.date));
    lastCalc = { base, all, fixed, planned, evals, naive, warns, assignById, total: evPoints(evals) };
    renderCalc();
  }

  // 추천: 어느 날, 어떤 조건으로, 얼마를 더 사면 몇 포인트가 늘어나는지
  // 이벤트 대상 목록 중 마크다운 참여작 비율 (추천 계산용)
  const _ratio = {};
  function listMdRatio(l) {
    if (_ratio[l] != null) return _ratio[l];
    const arr = Object.entries(EL[l] || {}).filter(([, p]) => typeof p !== 'string');
    return (_ratio[l] = arr.length ? arr.filter(([id, p]) => isParticipant({ id, title: p.title })).length / arr.length : 0);
  }
  const goal = () => Math.max(0, Math.floor(+S.goal || 0));
  function recommendations() {
    const { base, all, evals, total } = lastCalc;
    const period = EVENTS.period;
    const days = buyDays(C.maxD(base, period.start), period.end);
    const out = [];
    for (const e of evals) {
      const r = e.rule;
      for (const b of e.buckets) {
        if (!b.next || !b.actionable) continue;
        // 목표 금액이 있으면 그보다 높은 전 장르 누적 구간은 추천하지 않음
        if (goal() && r.aggregate !== 'day' && !r.genres.size && !r.list && b.next.min > goal()) continue;
        const ds = r.aggregate === 'day' ? [b.key] : days.filter((d) => d >= r.start && d <= r.end);
        if (!ds.length) continue;
        const gap = b.next.gap;
        const fake = {
          id: '__rec', title: '', md: !r.list || listMdRatio(r.list) > 0.5, inLists: r.list ? [r.list] : [],
          genre: r.genres.size ? [...r.genres][0] : '',
          price: r.unit === 'episodes' ? 0 : gap, episodes: r.unit === 'episodes' ? gap : 0
        };
        let best = null;
        const gains = [];
        for (const d of ds) {
          const ev2 = evalAll([...all, { item: fake, date: d }], period, base);
          const gain = evPoints(ev2) - total;
          gains.push(gain);
          if (!best || gain > best.gain) best = { d, gain, ev2 };
        }
        if (!best || best.gain <= 0) continue;
        const sameAll = ds.length > 1 && gains.every((g) => g === best.gain);
        const parts = best.ev2.map((x, k) => ({ x, diff: x.points - evals[k].points })).filter((p) => p.diff > 0)
          .map((p) => `${p.x.rule.eventName}${p.x.rule.aggregate === 'day' ? '' : ' 누적'} ${tierMin(p.x.rule, tierReached(p.x))} 구간 +${pt(p.diff)}`);
        out.push({ r, gap, best, when: sameAll ? `${C.md(ds[0])}~${C.md(ds[ds.length - 1])}` : C.md(best.d), parts,
          eff: r.unit === 'episodes' ? null : best.gain / gap });
      }
    }
    // 같은 날·같은 조건 중복 제거
    const seen = new Set();
    // 효율(얻는 포인트 ÷ 더 살 금액) 순. 회차 조건은 화당 100원으로 환산해 비교
    const effOf = (x) => x.best.gain / (x.r.unit === 'episodes' ? x.gap * 100 : x.gap);
    return out.sort((a, b) => effOf(b) - effOf(a) || b.best.gain - a.best.gain)
      .filter((x) => { const k = x.when + '|' + x.r.targetText + '|' + x.gap; if (seen.has(k)) return false; seen.add(k); return true; })
      .slice(0, 5);
  }
  function tierReached(ev) {
    const idxs = ev.buckets.map((b) => b.tierIdx);
    const i = Math.max(...idxs);
    return i >= 0 ? ev.rule.tiers[i].min : 0;
  }
  function recWorks(r, gap) {
    const v = (x) => C.valOf(r, x);
    return itemsArr().filter((it) => S.plan[it.id] && S.plan[it.id].cat === 'consider')
      .map((it) => ({ ...it, inLists: inListsOf(it) }))
      .filter((it) => addable(it) && C.matchRule(r, it) && v(it) > 0)
      .sort((a, b) => { const A = v(a) >= gap, B = v(b) >= gap; return A !== B ? (A ? -1 : 1) : A ? v(a) - v(b) : v(b) - v(a); })
      .slice(0, 5);
  }
  const josa = (w) => { const c = String(w).charCodeAt(String(w).length - 1); return c >= 0xAC00 && c <= 0xD7A3 ? ((c - 0xAC00) % 28 ? '을' : '를') : '을(를)'; };
  const targetName = (r) => (r.list ? listName(r.list) : r.genres.size ? r.targetText : '전 장르');

  function renderCalc() {
    if (!lastCalc) return;
    const { base, all, fixed, planned, evals, naive, warns, total } = lastCalc;
    const period = EVENTS.period;
    $('#baseDate').value = base;
    $('#goalAmt').value = goal() || '';
    $('#baseDate').min = period.start; $('#baseDate').max = period.end;
    const prev = C.dateRange(period.start, base).slice(0, -1);
    $('#baseInfo').textContent = `${prev.length ? C.md(prev[prev.length - 1]) + '까지는 구매일로 고정 · ' : ''}${C.md(C.maxD(base, period.start))}부터 확정 ${planItems('confirm').length}종 자동 배치`;
    $('#calcWarn').innerHTML = warns.map(h).join('<br>');
    const fx = sumPrice(fixed.map((p) => p.item)), pl = sumPrice(planned.map((p) => p.item));
    const spend = fx + pl;
    $('#calcSummary').innerHTML = [
      ['구매 + 확정 금액', won(spend), `고정 ${fx.toLocaleString()} + 배치 ${pl.toLocaleString()}`, ''],
      ['예상 적립 포인트', pt(total), spend ? `적립률 ${(total / spend * 100).toFixed(1)}%` : '', 'accent'],
      ['배치 효과', (total - naive >= 0 ? '+' : '') + pt(total - naive), `확정작을 ${C.md(C.maxD(base, period.start))}에 몰아 살 때 대비`, 'ok'],
      ...(goal() ? [[`목표 ${won(goal())}`, spend >= goal() ? '달성' : won(goal() - spend), spend >= goal() ? `${won(spend - goal())} 초과` : '목표까지 더 살 금액', spend >= goal() ? 'ok' : 'warn']] : [])
    ].map(([k, v, s, c]) => `<div class="stat"><div class="k">${k}</div><div class="v ${c}">${v}</div><div class="k">${s}</div></div>`).join('');

    // 더 받을 수 있는 포인트
    const recs = recommendations();
    $('#calcRecs').innerHTML = recs.length ? recs.map((x, i) => {
      const works = recWorks(x.r, x.gap);
      return `<div class="rec ${i === 0 ? 'top' : ''}"><div class="rh">
        <span class="what"><b>${x.when}</b>에 <b>${h(targetName(x.r))}</b>${josa(targetName(x.r))} <b>${fmtU(x.r, x.gap)}</b> 이상 더 사면</span>
        <span class="gain">+${pt(x.best.gain)}</span>
        <span class="muted small">${h(x.parts.join(' · '))}${x.eff != null ? ` · 효율 ${(x.eff * 100).toFixed(1)}%` : ''}</span></div>
        <div class="works"><span class="muted small">${works.length ? `조건에 맞는 작품 ${works.length === 5 ? '상위 5종' : works.length + '종'}` : '고민 목록에 조건에 맞는 작품 없음'}</span>
        ${works.map((w) => `<button data-recadd="${h(w.id)}" title="확정에 추가">${h(w.title)} · ${C.valOf(x.r, w) && x.r.unit === 'episodes' ? w.episodes + '화' : won(w.price)}</button>`).join('')}</div></div>`;
    }).join('') : '<p class="muted">지금 계획에서 더 살 만한 구간이 없어요.</p>';

    // 이벤트별
    const evGroups = {};
    for (const e of evals) (evGroups[e.rule.eventId] = evGroups[e.rule.eventId] || []).push(e);
    let html = '';
    for (const ev of EVENTS.events || []) {
      const es = evGroups[ev.id] || [];
      const evPts = evPoints(es);
      const conf = ev.confirmed || (es.length && es.every((e) => e.rule.confirmed));
      const partConf = !conf && es.some((e) => e.rule.confirmed);
      const tiersTxt = (r) => r.tiers.map((t) => `${tierMin(r, t.min)} ${t.points != null ? pt(t.points) : t.rate + '%'}`).join(' / ');
      const one = es.length === 1 ? es[0].rule : null;
      html += `<div class="ev"><div class="eh"><h3>${h(ev.name)} <span class="tag ${conf ? 'cat' : 'q'}">${conf ? '확정' : partConf ? '일부 추정' : '추정'}</span>
        ${one ? `<span class="tiers">${one.start === one.end ? C.md(one.start) : C.md(one.start) + '~' + C.md(one.end)} · ${one.aggregate === 'day' ? '당일 합산' : one.unit === 'episodes' ? '유료 회차 누적' : '기간 누적'} · ${h(targetName(one))} · ${h(tiersTxt(one))}</span>` : `<span class="tiers">${es.length ? (es[0].rule.aggregate === 'day' ? '날짜별 · 당일 합산' : '') : ''}</span>`}</h3><b>${pt(evPts)}</b></div>`;
      if (ev.requires || (one && one.requires)) html += `<p class="req">참여 조건: ${h(ev.requires || one.requires)}</p>`;
      if (ev.note) html += `<details class="small"><summary>자세히</summary><div class="muted">${h(ev.note)}</div></details>`;
      if (!es.length) { html += '<p class="muted small">등록된 적립 조건이 없어요.</p></div>'; continue; }
      html += `<div class="tablewrap"><table class="t"><thead><tr><th style="width:20%">${one ? '기간' : '날짜 · 대상'}</th><th style="width:26%">대상 ${es[0].rule.unit === 'episodes' ? '유료 회차' : '구매액'}</th><th style="width:12%">구간</th><th class="num" style="width:12%">적립</th><th style="width:30%">다음 구간</th></tr></thead><tbody>`;
      for (const e of es) {
        const r = e.rule;
        const top = r.tiers[r.tiers.length - 1].min;
        const bs = r.aggregate === 'day' ? e.buckets.filter((b) => b.sum > 0 || b.actionable) : e.buckets;
        for (const b of bs) {
          const goal = b.next ? b.next.min : top;
          let nextTxt;
          if (b.done) nextTxt = '<span class="ok">달성 완료(직접 확인)</span>';
          else if (!b.next) nextTxt = '<span class="ok">최대 구간</span>';
          else if (!b.actionable) nextTxt = '<span class="muted">기간 지남</span>';
          else nextTxt = `${b.key === '*' ? (b.availFrom === r.end ? C.md(r.end) : `${C.md(b.availFrom)}~${C.md(r.end)}`) + ' ' : ''}${r.list ? h(targetName(r)) + ' ' : ''}<b>${fmtU(r, b.next.gap)}</b> 더 → <span class="ok">+${pt(b.next.add)}</span>`;
          html += `<tr class="${b.actionable ? '' : 'past'}"><td>${b.key === '*' ? `${C.md(r.start)} ~ ${C.md(r.end)}${!one ? ' ' + h(targetName(r)) : ''}` : `${C.md(b.key)} ${h(targetName(r))}`}${!one && !r.confirmed ? ' <span class="tag q">추정</span>' : ''}${!one ? `<div class="sub">${h(tiersTxt(r))}</div>` : ''}</td>
            <td>${fmtU(r, b.sum).replace(/[원화]$/, '')} / ${fmtU(r, goal)}<span class="bar"><i style="width:${Math.min(100, b.sum / goal * 100)}%"></i></span></td>
            <td>${b.tierIdx >= 0 ? `${b.tierIdx + 1}구간` : '-'}</td><td class="num"><b>${pt(b.points)}</b></td><td>${nextTxt}${e.buckets.length === 1 ? `<button class="donebtn ${isDone(r) ? 'on' : ''}" data-done="${h(r.id)}" title="리디에서 이 구간을 다 채운 걸 확인했으면 눌러 주세요">${isDone(r) ? '✓ 달성 완료' : '달성 완료 표시'}</button>` : ''}</td></tr>`;
        }
      }
      html += '</tbody></table></div></div>';
    }
    $('#calcEvents').innerHTML = html;

    // 날짜별 구매 계획
    const byDay = {};
    for (const p of all) (byDay[p.date] = byDay[p.date] || []).push(p);
    const dayPts = {};
    for (const e of evals) if (e.rule.aggregate === 'day') for (const b of e.buckets) dayPts[b.key] = (dayPts[b.key] || 0) + b.points;
    const dayInfo = (d) => todayRulesOn(d).map((r) => `<div class="sub">${r.slot ? h(r.eventName) + '(' + C.md(r.start).replace(/\(.\)/, '') + '~' + C.md(r.end).replace(/\(.\)/, '') + ' 누적)' : '오늘의 혜택' + (r.aggregate === 'day' ? '' : '(' + C.md(r.start).replace(/\(.\)/, '') + '~' + C.md(r.end).replace(/\(.\)/, '') + ' 합산)')} · ${h(targetName(r))} ${r.tiers.map((t) => tierMin(r, t.min) + ' ' + pt(t.points)).join(' / ')}${r.confirmed ? '' : ' <span class="tag q">추정</span>'}</div>`).join('');
    const infoText = (d) => ((EVENTS.infoDays || []).find((x) => x.date === d) || {}).text || '';
    const dates = [...new Set([...C.dateRange(period.start, period.end), ...Object.keys(byDay)])].sort();
    const hidden = [];
    const rows = dates.map((d) => {
      const ps = byDay[d] || [];
      const locked = d < base;
      if (mergeTo(d) !== d) return `<tr class="${locked ? 'locked' : ''}"><th scope="row">${C.md(d)}</th><td class="muted" colspan="3">${C.md(mergeTo(d))}에 합산</td></tr>`;
      if (locked && !ps.length) { hidden.push(C.md(d)); return ''; }
      const amt = sumPrice(ps.map((p) => p.item));
      if (!ps.length) return `<tr><th scope="row">${C.md(d)}</th><td><span class="muted">구매 없음${todayRulesOn(d).length || infoText(d) ? '' : ' · 오늘의 혜택 정보 없음'}</span>${infoText(d) ? `<div class="sub">${h(infoText(d))}</div>` : ''}${dayInfo(d)}</td><td class="num">-</td><td class="num">-</td></tr>`;
      const g = {};
      ps.forEach((p) => (g[genreOf(p.item)] = (g[genreOf(p.item)] || 0) + 1));
      const sumTxt = Object.entries(g).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${h(k)} ${n}`).join(' · ');
      const names = ps.map((p) => h(p.item.title)).join(', ');
      const works = ps.length > 4 ? `<details><summary><b>${sumTxt}</b> <span class="daynames">(${ps.length}종)</span></summary><div class="daynames">${names}</div></details>` : `<b>${sumTxt}</b> <span class="daynames">${names}</span>`;
      const p = dayPts[d] || 0;
      return `<tr class="${locked ? 'locked' : ''}"><th scope="row">${C.md(d)}${d < period.start || d > period.end ? ' <span class="tag q">기간 외</span>' : ''}</th><td>${works}${locked ? '' : dayInfo(d)}</td><td class="num">${won(amt)}</td><td class="num"><b class="${p && !locked ? 'accent' : ''}">${p ? pt(p) : '-'}</b></td></tr>`;
    }).join('');
    $('#calcDays').innerHTML = `<thead><tr><th style="width:13%">날짜</th><th>작품</th><th class="num" style="width:16%">금액</th><th class="num" style="width:16%">적립</th></tr></thead><tbody>${rows}</tbody>`;
    const periodPts = evPoints(evals.filter((e) => e.rule.aggregate !== 'day'));
    $('#calcDaysNote').textContent = [hidden.length ? `구매가 없는 고정 날짜(${hidden.join('·')})는 숨김` : '', periodPts ? `기간 누적 적립 ${pt(periodPts)}는 날짜별 적립에 포함하지 않음` : ''].filter(Boolean).join(' · ');
  }

  // ---------- 렌더/탭 ----------
  function renderAll() {
    renderSearch(); renderWish();
    lastCalc = null;
    if (S.ui.tab === 'plan') calc();
    renderPlan();
  }
  function switchTab(t) {
    if (t !== 'plan') t = 'wish';
    S.ui.tab = t; save();
    document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
    document.querySelectorAll('.tab').forEach((s) => s.classList.toggle('hidden', s.id !== 'tab-' + t));
    if (t === 'plan') { calc(); renderPlan(); } else renderWish();
    window.scrollTo(0, 0);
  }
  const replan = () => { save(); lastCalc = null; if (S.ui.tab === 'plan') calc(); renderPlan(); renderWish(); };

  // ---------- 이벤트 바인딩 ----------
  function bind() {
    $('#tabs').addEventListener('click', (e) => { const t = e.target.closest('button'); if (t) switchTab(t.dataset.tab); });
    $('#btnImport').onclick = () => doImport();
    $('#interestFile').onchange = async (e) => {
      const fs = [...e.target.files]; if (!fs.length) return;
      doImport(await Promise.all(fs.map((f) => f.text()))); e.target.value = '';
    };
    $('#searchQ').addEventListener('input', renderSearch);
    $('#searchResults').addEventListener('click', (e) => {
      const b = e.target.closest('[data-add]'); if (!b) return;
      const item = $('#searchResults')._list[+b.dataset.add];
      upsert(item, 'search'); save(); renderSearch(); renderWish(); toast(`‘${item.title}’ 추가`);
    });
    $('#wishHidePlanned').checked = S.ui.hidePlanned !== false;
    $('#wishHidePlanned').addEventListener('input', (e) => { S.ui.hidePlanned = e.target.checked; save(); renderWish(); });
    ['#wishFilter', '#wishSourceFilter'].forEach((s) => $(s).addEventListener('input', renderWish));
    $('#genreChips').addEventListener('click', (e) => {
      const b = e.target.closest('[data-genre]'); if (!b) return;
      const g = b.dataset.genre;
      if (!g) S.ui.genres = [];
      else S.ui.genres = S.ui.genres.includes(g) ? S.ui.genres.filter((x) => x !== g) : [...S.ui.genres, g];
      save(); renderWish();
    });

    document.addEventListener('change', (e) => {
      const t = e.target;
      if (t.dataset.sel) { const s = sel[t.dataset.sel]; t.checked ? s.add(t.dataset.id) : s.delete(t.dataset.id); t.dataset.sel === 'wish' ? renderWish() : renderPlan(); }
      else if (t.dataset.all === 'wish') { filteredWish().forEach((i) => (t.checked ? sel.wish.add(i.id) : sel.wish.delete(i.id))); renderWish(); }
      else if (t.dataset.allplan) { planItems(t.dataset.allplan).forEach((i) => (t.checked ? sel.plan.add(i.id) : sel.plan.delete(i.id))); renderPlan(); }
      else if (t.dataset.gsel != null) { (planGroups[t.dataset.gsel] || []).forEach((id) => (t.checked ? sel.plan.add(id) : sel.plan.delete(id))); renderPlan(); }
      else if (t.dataset.buymode) {
        const it = S.items[t.dataset.buymode], x = it.options[t.value];
        if (x) { it.buyMode = t.value; it.buyModeSet = true; it.priceEdited = false; applyMode(it); }
        replan();
      } else if (t.dataset.owned) {
        const it = S.items[t.dataset.owned];
        it.owned = Math.max(0, Math.floor(+t.value || 0)); applyMode(it);
        replan();
      } else if (t.dataset.pdate) { S.plan[t.dataset.pdate].date = t.value; replan(); }
    });
    $('#wishAddBtns').addEventListener('click', (e) => { const b = e.target.closest('[data-addcat]'); if (b) addToPlan(b.dataset.addcat); });
    $('#btnDelWish').onclick = () => {
      if (!sel.wish.size || !confirm(`${sel.wish.size}종을 삭제할까요? (구매 예정 목록에서도 빠집니다)`)) return;
      sel.wish.forEach((id) => { delete S.items[id]; delete S.plan[id]; }); sel.wish.clear(); save(); renderAll();
    };

    $('#planBody').addEventListener('toggle', (e) => {
      const d = e.target.closest('[data-catbox]'); if (!d) return;
      const k = d.dataset.catbox, set = new Set(S.ui.closedCats || []);
      d.open ? set.delete(k) : set.add(k);
      S.ui.closedCats = [...set]; save();
    }, true);
    $('#planModeRow').addEventListener('click', (e) => {
      const b = e.target.closest('[data-setmode]'); if (!b) return;
      let n = 0;
      sel.plan.forEach((id) => { if (S.items[id] && setMode(S.items[id], b.dataset.setmode)) n++; });
      toast(`${n}종 → ${b.dataset.setmode === 'md' ? '할인구간' : '전체'}`);
      replan();
    });
    $('#planMoveBtns').addEventListener('click', (e) => {
      const b = e.target.closest('[data-move]'); if (!b) return;
      const to = b.dataset.move;
      sel.plan.forEach((id) => (S.plan[id].cat = to));
      toast(`${sel.plan.size}종 → ${catName(to)}` + (to === 'buy' ? ' (구매일을 설정하세요)' : ''));
      sel.plan.clear(); replan();
    });
    $('#buyImpDate').value = clampDate(todayKST());
    $('#btnBuyImp').onclick = () => importPurchases($('#buyImpText').value);
    $('#btnCum').onclick = () => {
      const date = $('#cumDate').value || clampDate(todayKST()), amt = P.toNum($('#cumAmt').value);
      if (!amt) { $('#cumMsg').innerHTML = '<span class="warn">누적 참여금액을 넣어 주세요</span>'; return; }
      const adjId = 'adj:' + date;
      const prevAdj = S.items[adjId] ? S.items[adjId].price : 0;
      // 그날 기존 보정을 뺀, 기준일까지 구매(마크다운)의 합
      const upto = sumPrice(planItems('buy').filter((x) => x.plan.date && x.plan.date <= date && x.md === true && x.id !== adjId));
      const diff = amt - upto;
      delete S.items[adjId]; delete S.plan[adjId];
      if (diff) {
        S.items[adjId] = { id: adjId, title: `${C.md(date)} 확인 금액 보정`, author: '', genre: '(보정)', price: diff, episodes: 0, subGenre: '', unit: '', mdLabel: '', options: null, buyMode: 'all', md: true, sources: ['purchase'], added: Date.now(), bought: { date, price: diff, episodes: 0 } };
        S.plan[adjId] = { cat: 'buy', date };
      }
      $('#cumMsg').innerHTML = `<span class="ok">${C.md(date)}까지 구매 ${won(upto)} · 확인 ${won(amt)} → ${diff ? '보정 ' + (diff > 0 ? '+' : '') + won(diff) : '차이 없음'}${prevAdj ? ` (이전 보정 ${won(prevAdj)} 대체)` : ''}</span>`;
      replan();
    };
    $('#buyImpFile').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; importPurchases(await f.text()); e.target.value = ''; };
    $('#calcEvents').addEventListener('click', (e) => {
      const b = e.target.closest('[data-done]'); if (!b) return;
      S.done = S.done || {}; if (S.done[b.dataset.done]) delete S.done[b.dataset.done]; else S.done[b.dataset.done] = true;
      replan();
    });
    $('#btnSetDate').onclick = () => {
      const d = $('#planDate').value; if (!d || !sel.plan.size) return;
      sel.plan.forEach((id) => { S.plan[id].cat = 'buy'; S.plan[id].date = d; });
      toast(`${sel.plan.size}종 구매일 ${C.md(d)}`); sel.plan.clear(); replan();
    };
    $('#btnRemovePlan').onclick = () => { sel.plan.forEach((id) => delete S.plan[id]); sel.plan.clear(); replan(); };

    $('#baseDate').addEventListener('change', (e) => { S.baseDate = e.target.value; save(); calc(); renderPlan(); });
    $('#goalAmt').addEventListener('change', (e) => { S.goal = Math.max(0, Math.floor(+e.target.value || 0)); save(); calc(); });
    $('#btnCalc').onclick = () => { calc(1500); renderPlan(); toast('최적 배치 계산 완료'); };
    $('#calcRecs').addEventListener('click', (e) => {
      const b = e.target.closest('[data-recadd]'); if (!b) return;
      const id = b.dataset.recadd;
      S.plan[id] = { cat: 'confirm', date: (S.plan[id] && S.plan[id].date) || '' };
      toast(`‘${S.items[id].title}’ 확정에 추가`); replan();
    });

    $('#btnExport').onclick = () => {
      const data = { format: 'ridi-md-backup', v: 1, savedAt: new Date().toISOString(), state: S, participants: PART };
      const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `ridi-markdown-backup-${todayKST()}.json`;
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      toast(`백업 저장 · 작품 ${itemsArr().length}종, 구매 예정 ${Object.keys(S.plan).length}종`);
    };
    $('#fileImport').onchange = async (e) => {
      const f = e.target.files[0]; e.target.value = ''; if (!f) return;
      let d;
      try { d = JSON.parse(await f.text()); } catch (err) { toast('백업 파일을 읽지 못했어요 (JSON 아님)'); return; }
      const st = d && d.state;
      if (!st || typeof st !== 'object' || typeof st.items !== 'object' || typeof st.plan !== 'object') { toast('이 계산기의 백업 파일이 아니에요'); return; }
      const n = Object.keys(st.items).length, m = Object.keys(st.plan).length;
      if (!confirm(`백업을 불러오면 지금 데이터가 바뀝니다.\n작품 ${n}종 · 구매 예정 ${m}종${d.savedAt ? ' · ' + new Date(d.savedAt).toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short' }) + ' 저장' : ''}`)) return;
      const def = { items: {}, plan: {}, baseDate: '', done: {}, ui: { tab: S.ui.tab, planCat: 'confirm' } };
      S = Object.assign(def, st, { ui: Object.assign(def.ui, st.ui || {}, { tab: S.ui.tab }) });
      PART = d.participants && typeof d.participants === 'object' ? d.participants : {};
      sel.wish.clear(); sel.plan.clear();
      normalizeItems(); lastCalc = null;
      save(); savePart();
      $('#wishHidePlanned').checked = S.ui.hidePlanned !== false;
      renderAll(); toast(`불러옴 · 작품 ${n}종, 구매 예정 ${m}종`);
    };
    $('#btnReset').onclick = () => { if (confirm('모든 데이터를 지울까요?')) { localStorage.removeItem(LS); localStorage.removeItem(LS_PART); location.reload(); } };
  }

  init();
})();
