(function () {
  const P = window.RidiParsers, C = window.RidiCalc;
  const LS = 'ridiMd.v1', LS_PART = 'ridiMd.participants.v1';
  const CATS = [
    { k: 'buy', n: '구매' }, { k: 'confirm', n: '확정' }, { k: 'consider', n: '고민' }, { k: 'keep', n: '보관' }
  ];
  const catName = (k) => (CATS.find((c) => c.k === k) || {}).n || k;
  const SRC_NAMES = { cart: '카트', interest: '관심작품', wishlist: '위시리스트', markdown: '참여작', search: '검색', manual: '직접' };

  // ---------- 상태 ----------
  let S = load();
  let PART = loadPart(); // id -> {title,author,genre,price}
  const LS_LISTS = 'ridiMd.eventLists.v1';
  let EL = (() => { try { return JSON.parse(localStorage.getItem(LS_LISTS) || '{}'); } catch (e) { return {}; } })(); // listId -> {key: title}
  const saveLists = () => { try { localStorage.setItem(LS_LISTS, JSON.stringify(EL)); } catch (e) { toast('대상 목록 저장 실패'); } };
  let EVENTS = null, API = null, RULES = [];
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
    try { API = await fetchJSON('data/api.json'); } catch (e) { API = { sources: {}, searchPage: 'https://ridibooks.com/search?q={q}' }; }
    await loadEvents();
    await loadBaseData();
    bind();
    switchTab(S.ui.tab || 'wish');
    renderAll();
  }
  async function loadEvents() {
    if (S.eventsOverride) {
      try { EVENTS = JSON.parse(S.eventsOverride); } catch (e) { toast('로컬 이벤트 JSON 오류 → 기본값 사용'); EVENTS = null; }
    }
    if (!EVENTS) {
      try { EVENTS = await fetchJSON('data/events.json'); } catch (e) { EVENTS = { period: { start: todayKST(), end: todayKST() }, events: [] }; toast('events.json 로드 실패'); }
    }
    RULES = C.flattenRules(EVENTS);
    $('#genreList').innerHTML = (EVENTS.genres || []).map((g) => `<option value="${h(g)}">`).join('');
    $('#eventInfo').textContent = `이벤트 기간 ${EVENTS.period.start} ~ ${EVENTS.period.end} · 이벤트 정보 업데이트 ${EVENTS.updated || '-'}`;
  }
  const srcUrl = (k) => (S.apiOverride[k] != null ? S.apiOverride[k] : ((API.sources || {})[k] || {}).url || '');
  const searchPageUrl = () => (S.apiOverride.searchPage != null ? S.apiOverride.searchPage : API.searchPage || '');

  // ---------- 작품 병합 ----------
  // 저장소 data/markdown.json(수집 스크립트 결과)에서 읽은 참여작. localStorage에는 넣지 않는다
  let PART_BASE = {}, PART_BASE_T = new Set();
  async function loadBaseData() {
    try {
      const j = await fetchJSON('data/markdown.json');
      for (const c of j.books || []) { const { id, ...rest } = P.fromCompact(c, true); PART_BASE[id] = rest; PART_BASE_T.add(normT(rest.title)); }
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
        md: b.md === true || isParticipant(b) ? true : b.md === false ? false : null,
        sources: [source], added: Date.now()
      };
      return 'new';
    }
    for (const k of ['author', 'genre']) if (!cur[k] && b[k]) cur[k] = b[k];
    if (b.price != null && !cur.priceEdited) cur.price = b.price;
    if (b.episodes != null && cur.episodes == null) cur.episodes = b.episodes;
    for (const k of ['subGenre', 'unit', 'mdLabel', 'options']) if (!cur[k] && b[k]) cur[k] = b[k];
    if (b.md === true || isParticipant(b)) cur.md = true;
    if (!cur.sources.includes(source)) cur.sources.push(source);
    return 'upd';
  }

  // ---------- 불러오기 ----------
  function renderImportButtons() {
    const keys = ['cart', 'interest', 'wishlist', 'markdown'];
    $('#importButtons').innerHTML = keys.map((k) => {
      const u = srcUrl(k);
      return `<button class="ghost" data-open="${k}" ${u ? '' : 'disabled title="설정에서 API 주소를 입력하세요"'}>${SRC_NAMES[k]} API 열기</button>`;
    }).join('');
    $('#importSource').innerHTML = ['cart', 'interest', 'wishlist', 'markdown', 'manual']
      .map((k) => `<option value="${k}">${k === 'markdown' ? '마크다운 참여작 목록' : SRC_NAMES[k]}</option>`).join('') +
      ((EVENTS && EVENTS.lists) || []).map((l) => `<option value="list:${h(l.id)}">${h(l.name)} 목록</option>`).join('');
  }
  function doImport() {
    const text = $('#importText').value;
    const src = $('#importSource').value;
    const { books, mode } = P.parse(text, src);
    if (!books.length) { $('#importMsg').innerHTML = '<span class="warn">작품을 찾지 못했습니다. 응답 형식을 알려주시면 전용 파서를 추가하겠습니다.</span>'; return; }
    if (src.startsWith('list:')) {
      const l = src.slice(5);
      EL[l] = EL[l] || {};
      for (const b of books) { const { id: _d, md: _m, ...rest } = b; EL[l][b.id || 't:' + normT(b.title)] = rest; }
      saveLists();
      const hit = itemsArr().filter((it) => inListsOf(it).includes(l)).length;
      $('#importMsg').innerHTML = `<span class="ok">${h(listName(l))} ${books.length}종 저장 (총 ${Object.keys(EL[l]).length}종). 원하는 작품 중 ${hit}종이 대상.</span>`;
      $('#importText').value = ''; renderAll(); return;
    }
    if (src === 'markdown') {
      for (const b of books) {
        const id = b.id || 't:' + normT(b.title);
        const { id: _drop, ...rest } = b;
        PART[id] = rest;
      }
      savePart();
      let marked = 0;
      for (const it of itemsArr()) if (it.md !== true && isParticipant(it)) { it.md = true; marked++; }
      save();
      $('#importMsg').innerHTML = `<span class="ok">참여작 ${books.length}종 저장 (총 ${Object.keys(PART).length}종). 기존 목록 중 ${marked}종 마크다운 표시.</span>`;
    } else {
      let n = 0, u = 0;
      for (const b of books) (upsert(b, src) === 'new' ? n++ : u++);
      save();
      const noPrice = books.filter((b) => b.price == null).length;
      $('#importMsg').innerHTML = `<span class="ok">${books.length}종 인식 (${mode}) · 신규 ${n} · 갱신 ${u}</span>` +
        (noPrice ? ` <span class="warn">가격 없음 ${noPrice}종</span>` : '');
    }
    $('#importText').value = '';
    renderAll();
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
    // 이벤트 대상작 목록(뜨개·벨캉스 등)도 검색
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
      ? `마크다운 참여작 ${nPart.toLocaleString()}종에서 검색합니다. 없으면 ‘리디에서 검색’ 결과를 불러오기 칸에 붙여넣으세요.`
      : '마크다운 참여작 목록을 먼저 불러오면 여기서 바로 검색·대상 여부 확인이 됩니다. (설정 > API 주소)';
    const list = q ? (searchCands.length ? searchCands : localSearch(q)) : searchCands;
    $('#searchResults').innerHTML = list.length ? list.map((b, i) => {
      const inList = itemsArr().some((x) => (b.id && x.id === b.id) || normT(x.title) === normT(b.title));
      return `<div class="item"><span class="t">${h(b.title)} <span class="muted small">${h(b.author || '')}</span></span>
        ${b.genre ? `<span class="tag">${h(b.genre)}</span>` : ''}
        ${b.md === true || isParticipant(b) ? mdTag(true) : inListsOf(b).length ? '' : mdTag(b.md)}${inListsOf(b).map((l) => `<span class="tag cat">${h(listName(l))}</span>`).join('')}
        <span class="small">${won(b.price)}</span>
        <button data-add="${i}" ${inList ? 'disabled' : ''}>${inList ? '추가됨' : '추가'}</button></div>`;
    }).join('') : (q ? '<p class="muted small">참여작 목록에 일치하는 작품이 없습니다.</p>' : '');
    $('#searchResults')._list = list;
  }
  async function ridiSearch() {
    const q = $('#searchQ').value.trim();
    if (!q) return;
    const api = srcUrl('search');
    if (api) {
      const url = api.replace('{q}', encodeURIComponent(q));
      try {
        const ctl = new AbortController(); setTimeout(() => ctl.abort(), 6000);
        const r = await fetch(url, { signal: ctl.signal, credentials: 'include' });
        const text = await r.text();
        const { books } = P.parse(text, 'search');
        searchCands = books; renderSearch();
        toast(`검색 결과 ${books.length}건`);
        return;
      } catch (e) {
        window.open(url, '_blank');
        $('#importSource').value = 'manual';
        toast('직접 호출이 막혀 새 탭으로 열었습니다. 결과를 복사해 붙여넣으세요.');
        return;
      }
    }
    const page = searchPageUrl();
    if (page) window.open(page.replace('{q}', encodeURIComponent(q)), '_blank');
  }

  // ---------- ① 원하는 작품 목록 ----------
  // 회차 작품: 전체 구매 / 할인 구간만 구매
  function buyModeSel(it) {
    const o = it.options;
    if (!o || !o.md) return '';
    const opt = (k, x, lab) => `<option value="${k}" ${it.buyMode === k ? 'selected' : ''}>${lab} ${x.episodes}${h(it.unit || '화')} ${won(x.price)}</option>`;
    return `<select class="small" data-buymode="${h(it.id)}" style="display:block;margin-top:3px">${opt('all', o.all, '전체')}${opt('md', o.md, '할인구간')}</select>`;
  }
  function mdTag(md) {
    return md === true ? '<span class="tag md">마크다운</span>' : md === false ? '<span class="tag no">대상아님</span>' : '<span class="tag q">확인필요</span>';
  }
  function filteredWish() {
    const q = normT($('#wishFilter').value);
    const src = $('#wishSourceFilter').value;
    const mdOnly = $('#wishMdOnly').checked, hidePl = $('#wishHidePlanned').checked;
    return itemsArr().filter((it) =>
      (!q || normT(it.title).includes(q) || normT(it.author).includes(q) || normT(it.genre).includes(q)) &&
      (!src || it.sources.includes(src)) && (!mdOnly || it.md === true) && (!hidePl || !S.plan[it.id])
    ).sort((a, b) => (a.md === b.md ? 0 : a.md === true ? -1 : b.md === true ? 1 : 0) || b.added - a.added);
  }
  function renderWish() {
    const srcs = [...new Set(itemsArr().flatMap((i) => i.sources))];
    const sf = $('#wishSourceFilter'), cur = sf.value;
    sf.innerHTML = '<option value="">모든 출처</option>' + srcs.map((s) => `<option value="${s}">${SRC_NAMES[s] || s}</option>`).join('');
    sf.value = srcs.includes(cur) ? cur : '';
    const list = filteredWish();
    for (const id of [...sel.wish]) if (!S.items[id]) sel.wish.delete(id);
    $('#wishCount').textContent = `${list.length} / ${itemsArr().length}종`;
    const allOn = list.length && list.every((i) => sel.wish.has(i.id));
    $('#wishTable').innerHTML = `<thead><tr><th><input type="checkbox" data-all="wish" ${allOn ? 'checked' : ''}></th><th>제목</th><th>장르</th><th class="num">가격</th><th class="num">유료 회차</th><th>마크다운</th><th>출처</th><th>예정</th></tr></thead><tbody>` +
      (list.length ? list.map((it) => `<tr class="${sel.wish.has(it.id) ? 'sel' : ''}">
        <td><input type="checkbox" data-sel="wish" data-id="${h(it.id)}" ${sel.wish.has(it.id) ? 'checked' : ''}></td>
        <td>${h(it.title)}<div class="muted small">${h(it.author)}</div></td>
        <td><input class="inl" list="genreList" data-edit="genre" data-id="${h(it.id)}" value="${h(it.genre)}">${it.subGenre ? `<div class="muted small">${h(it.subGenre)}</div>` : ''}</td>
        <td class="num"><input class="inl price" type="number" data-edit="price" data-id="${h(it.id)}" value="${it.price != null ? it.price : ''}">${buyModeSel(it)}</td>
        <td class="num"><input class="inl price" type="number" placeholder="화" data-edit="episodes" data-id="${h(it.id)}" value="${it.episodes != null ? it.episodes : ''}"></td>
        <td><a href="#" data-togglemd="${h(it.id)}">${mdTag(it.md)}</a>${it.mdLabel ? `<span class="tag">${h(it.mdLabel)}</span>` : ''}${inListsOf(it).map((l) => `<span class="tag cat">${h(listName(l))}</span>`).join('')}</td>
        <td>${it.sources.map((s) => `<span class="tag">${SRC_NAMES[s] || s}</span>`).join('')}</td>
        <td>${S.plan[it.id] ? `<span class="tag cat">${catName(S.plan[it.id].cat)}</span>` : ''}</td></tr>`).join('')
        : '<tr><td colspan="8" class="muted">작품이 없습니다. 위에서 불러오거나 검색해 추가하세요.</td></tr>') + '</tbody>';
    $('#wishSelInfo').textContent = `${sel.wish.size}개 선택`;
    $('#wishTargetCat').innerHTML = CATS.map((c) => `<option value="${c.k}" ${c.k === 'consider' ? 'selected' : ''}>→ ${c.n}</option>`).join('');
  }
  function addToPlan() {
    const cat = $('#wishTargetCat').value;
    const ids = [...sel.wish];
    const bad = ids.filter((id) => !addable(S.items[id]));
    let n = 0;
    for (const id of ids) {
      if (!addable(S.items[id])) continue;
      if (!S.plan[id]) { S.plan[id] = { cat, date: '' }; n++; }
    }
    sel.wish.clear(); save(); renderAll();
    toast(`${n}종 추가` + (bad.length ? ` · 마크다운·이벤트 대상이 아닌 ${bad.length}종은 제외` : ''));
  }

  // ---------- ② 구매 예정 ----------
  function planItems(cat) {
    return Object.entries(S.plan).filter(([id, p]) => S.items[id] && (!cat || p.cat === cat)).map(([id, p]) => ({ ...S.items[id], inLists: inListsOf(S.items[id]), plan: p }));
  }
  const sumPrice = (arr) => arr.reduce((a, x) => a + (Number(x.price) || 0), 0);
  function renderPlan() {
    for (const id of [...sel.plan]) if (!S.plan[id]) sel.plan.delete(id);
    const cur = S.ui.planCat || 'confirm';
    $('#planCats').innerHTML = CATS.map((c) => {
      const arr = planItems(c.k);
      return `<button data-cat="${c.k}" class="${c.k === cur ? 'on' : ''}"><div>${c.n} <span class="n">${arr.length}종</span></div><div class="amt">${won(sumPrice(arr))}</div></button>`;
    }).join('');
    const arr = planItems(cur);
    const groups = {};
    for (const it of arr) (groups[it.genre || '(장르 없음)'] = groups[it.genre || '(장르 없음)'] || []).push(it);
    const allOn = arr.length && arr.every((i) => sel.plan.has(i.id));
    let html = `<div class="tablewrap"><table><thead><tr><th><input type="checkbox" data-all="plan" ${allOn ? 'checked' : ''}></th><th>제목</th><th>장르</th><th class="num">가격</th>${cur === 'buy' ? '<th>구매일</th>' : ''}</tr></thead><tbody>`;
    const keys = Object.keys(groups).sort();
    if (!keys.length) html += `<tr><td colspan="5" class="muted">‘${catName(cur)}’ 분류에 작품이 없습니다.</td></tr>`;
    for (const g of keys) {
      const list = groups[g].sort((a, b) => (a.plan.date || '').localeCompare(b.plan.date || '') || a.title.localeCompare(b.title));
      const gOn = list.every((i) => sel.plan.has(i.id));
      html += `<tr class="genre-h"><td><input type="checkbox" data-gsel="${h(g)}" ${gOn ? 'checked' : ''}></td><td colspan="2">${h(g)} <span class="muted small">${list.length}종</span></td><td class="num">${won(sumPrice(list))}</td>${cur === 'buy' ? '<td></td>' : ''}</tr>`;
      html += list.map((it) => `<tr class="${sel.plan.has(it.id) ? 'sel' : ''}">
        <td><input type="checkbox" data-sel="plan" data-id="${h(it.id)}" ${sel.plan.has(it.id) ? 'checked' : ''}></td>
        <td>${h(it.title)}</td><td>${h(it.genre)}</td><td class="num">${won(it.price)}</td>
        ${cur === 'buy' ? `<td><input type="date" data-pdate="${h(it.id)}" value="${h(it.plan.date)}" min="${EVENTS.period.start}" max="${EVENTS.period.end}">${it.plan.date ? '' : ' <span class="warn small">날짜 필요</span>'}</td>` : ''}</tr>`).join('');
    }
    html += '</tbody></table></div>';
    $('#planBody').innerHTML = html;
    $('#planBody')._groups = groups;
    $('#planSelInfo').textContent = `${sel.plan.size}개 선택`;
    $('#planMoveTo').innerHTML = CATS.map((c) => `<option value="${c.k}">→ ${c.n}</option>`).join('');
    if (!$('#planDate').value) $('#planDate').value = clampDate(todayKST());
  }
  function clampDate(d) { return C.minD(C.maxD(d, EVENTS.period.start), EVENTS.period.end); }

  // ---------- ③ 계산 ----------
  let lastCalc = null;
  function getBaseDate() {
    if (!S.baseDate) S.baseDate = C.minD(C.maxD(todayKST(), EVENTS.period.start), EVENTS.period.end);
    return S.baseDate;
  }
  function calc() {
    const base = getBaseDate();
    const period = EVENTS.period;
    const warns = [];
    const fixed = [];
    for (const it of planItems('buy')) {
      if (!it.plan.date) { warns.push(`‘${it.title}’ 구매일 미설정 → 계산 제외`); continue; }
      if (it.price == null) warns.push(`‘${it.title}’ 가격 없음`);
      fixed.push({ item: it, date: it.plan.date, fixed: true });
    }
    const flex = planItems('confirm');
    flex.filter((i) => i.price == null).forEach((i) => warns.push(`‘${i.title}’ 가격 없음`));
    const days = C.dateRange(C.maxD(base, period.start), period.end);
    if (flex.length && !days.length) warns.push('기준 날짜가 이벤트 기간 이후라 확정 작품을 배치할 수 없습니다.');
    if (!RULES.length) warns.push('적용 가능한 이벤트 규칙이 없습니다. (설정 탭 확인)');
    const unconf = RULES.filter((r) => !r.confirmed).map((r) => r.eventName);
    if (unconf.length) warns.push(`추정치 포함: ${[...new Set(unconf)].join(', ')} — 실제 공지와 다를 수 있음`);

    const t0 = performance.now();
    const res = C.optimize(RULES, fixed, flex, days, { timeMs: 700 });
    const planned = flex.map((it, i) => ({ item: it, date: res.assign[i], fixed: false })).filter((p) => p.date);
    const all = [...fixed, ...planned];
    const evals = C.evaluate(RULES, all, period, base);
    // 비교: 확정 작품을 모두 기준일에 산 경우
    const naive = days.length ? C.evaluate(RULES, [...fixed, ...flex.map((it) => ({ item: it, date: days[0] }))], period, base).reduce((a, e) => a + e.points, 0) : 0;
    lastCalc = { base, all, evals, naive, ms: performance.now() - t0, warns };
    renderCalc();
  }
  function renderCalc() {
    if (!lastCalc) { calc(); return; }
    const { base, all, evals, naive, warns } = lastCalc;
    $('#baseDate').value = base;
    $('#calcWarn').innerHTML = warns.map(h).join('<br>');
    const spend = sumPrice(all.map((p) => p.item));
    const total = evals.reduce((a, e) => a + e.points, 0);
    $('#calcSummary').innerHTML = [
      ['총 구매 금액', won(spend), `${all.length}종`],
      ['예상 적립 포인트', pt(total), spend ? `적립률 ${(total / spend * 100).toFixed(1)}%` : ''],
      ['배치 효과', (total - naive >= 0 ? '+' : '') + pt(total - naive), `확정작을 ${C.md(C.maxD(base, EVENTS.period.start))}에 몰아 살 때 대비`]
    ].map(([k, v, s]) => `<div class="stat"><div class="k">${k}</div><div class="v">${v}</div><div class="k">${s}</div></div>`).join('');

    // 날짜별
    const consider = planItems('consider');
    const byDay = {};
    for (const p of all) (byDay[p.date] = byDay[p.date] || []).push(p);
    const dayBuckets = {};
    for (const e of evals) if (e.rule.aggregate === 'day') for (const b of e.buckets) (dayBuckets[b.key] = dayBuckets[b.key] || []).push({ e, b });
    const days = C.dateRange(EVENTS.period.start, EVENTS.period.end);
    const extra = Object.keys(byDay).filter((d) => !days.includes(d)).sort();
    $('#calcDays').innerHTML = [...extra, ...days].map((d) => {
      const ps = (byDay[d] || []).sort((a, b) => a.item.genre.localeCompare(b.item.genre));
      const locked = d < base;
      const dbs = dayBuckets[d] || [];
      const pts = dbs.reduce((a, x) => a + x.b.points, 0);
      const hints = dbs.filter((x) => x.b.next && !locked).map((x) => `<div class="bk"><span>${h(x.e.rule.eventName)} · ${h(x.e.rule.targetText)}: ${fmtU(x.e.rule, x.b.next.gap)} 더 사면</span><span class="ok">+${pt(x.b.next.add)}</span></div>`);
      const earned = dbs.filter((x) => x.b.points).map((x) => `<div class="bk"><span>${h(x.e.rule.eventName)} · ${h(x.e.rule.targetText)} (${fmtU(x.e.rule, x.b.sum)})</span><b>${pt(x.b.points)}</b></div>`);
      const empty = !ps.length && !earned.length && !hints.length;
      return `<div class="day ${locked ? 'locked' : ''} ${empty ? 'empty' : ''}">
        <div class="dh"><b>${C.md(d)} ${locked ? '<span class="tag">고정</span>' : ''}${days.includes(d) ? '' : '<span class="tag q">기간 외</span>'}</b>
          <span>${ps.length ? `${ps.length}종 · ${won(sumPrice(ps.map((p) => p.item)))}` : '<span class="muted">구매 없음</span>'}${pts ? ` · <b>${pt(pts)}</b>` : ''}</span></div>
        <div class="db">${ps.map((p) => `<div class="bk"><span>${p.fixed ? '' : '🛒 '}${h(p.item.title)} <span class="tag">${h(p.item.genre)}</span></span><span>${won(p.item.price)}</span></div>`).join('')}
          ${earned.join('')}${hints.join('')}</div></div>`;
    }).join('');

    // 이벤트별
    const evGroups = {};
    for (const e of evals) (evGroups[e.rule.eventId] = evGroups[e.rule.eventId] || []).push(e);
    let html = '';
    for (const ev of EVENTS.events || []) {
      const es = evGroups[ev.id] || [];
      const evPts = es.reduce((a, e) => a + e.points, 0);
      html += `<div class="ev"><h3>${h(ev.name)} ${ev.confirmed || (es.length && es.every((e) => e.rule.confirmed)) ? '' : '<span class="tag q">추정/미확정</span>'} <span style="float:right">${pt(evPts)}</span></h3>${ev.note ? `<div class="note">${h(ev.note)}</div>` : ''}${ev.requires ? `<div class="note warn">참여 조건: ${h(ev.requires)}</div>` : ''}`;
      if (!es.length) { html += '<p class="muted small">등록된 적립 조건이 없습니다.</p></div>'; continue; }
      html += '<div class="tablewrap"><table><thead><tr><th>조건</th><th>날짜</th><th class="num">대상 구매액</th><th>구간</th><th class="num">적립</th><th>다음 구간</th></tr></thead><tbody>';
      for (const e of es) {
        const r = e.rule;
        const tiersTxt = r.tiers.map((t) => `${tierMin(r, t.min)}↑ ${t.points != null ? pt(t.points) : t.rate + '%'}`).join(' / ');
        const bs = r.aggregate === 'day' ? e.buckets.filter((b) => b.sum > 0 || b.actionable) : e.buckets;
        bs.forEach((b, i) => {
          const top = r.tiers[r.tiers.length - 1].min;
          let nextTxt;
          if (!b.next) nextTxt = '<span class="ok">최대 구간 달성</span>';
          else if (!b.actionable) nextTxt = '<span class="muted">기간 지남</span>';
          else {
            const v = (x) => C.valOf(r, x);
            const cands = consider.filter((c) => C.matchRule(r, c) && v(c) > 0)
              .sort((a, b2) => { const A = v(a) >= b.next.gap, B = v(b2) >= b.next.gap; return A !== B ? (A ? -1 : 1) : A ? v(a) - v(b2) : v(b2) - v(a); })
              .slice(0, 3);
            nextTxt = `${b.key === '*' ? C.md(b.availFrom) + '~' : C.md(b.key)}에 <b>${fmtU(r, b.next.gap)}</b> 더 → <span class="ok">+${pt(b.next.add)}</span>` +
              (cands.length ? `<div class="sugg">고민 목록 후보: ${cands.map((c) => `${h(c.title)}(${won(c.price)})`).join(', ')}</div>` : '');
          }
          html += `<tr class="${b.actionable ? '' : 'past'}">
            ${i === 0 ? `<td rowspan="${bs.length}">${h(r.label || '')} <b>${h(r.targetText)}</b><div class="muted small">${h(tiersTxt)}</div></td>` : ''}
            <td>${b.label}</td><td class="num">${fmtU(r, b.sum)}<div class="bar"><i style="width:${Math.min(100, b.sum / top * 100)}%"></i></div></td>
            <td>${b.tierIdx >= 0 ? `${b.tierIdx + 1}구간` : '-'}</td><td class="num"><b>${pt(b.points)}</b></td><td>${nextTxt}</td></tr>`;
        });
      }
      html += '</tbody></table></div></div>';
    }
    $('#calcEvents').innerHTML = html;
  }

  // ---------- 설정 ----------
  function renderSettings() {
    $('#eventsView').innerHTML = (EVENTS.events || []).map((ev) => `<div class="ev"><h3>${h(ev.name)} ${ev.confirmed ? '<span class="tag cat">확정</span>' : '<span class="tag q">추정/미확정</span>'}</h3>
      ${ev.note ? `<div class="note">${h(ev.note)}</div>` : ''}
      ${(ev.rules || []).length ? '<ul class="small">' + ev.rules.map((r) => `<li>${h(r.label || '')} ${r.start}${r.end && r.end !== r.start ? '~' + r.end : ''} · ${r.aggregate === 'day' ? '일별 합산' : '기간 합산'} · ${h((r.target && r.target.genres && r.target.genres.length) ? r.target.genres.join('·') : '전체 참여작')} · ${(r.tiers || []).map((t) => `${won(t.min)}↑ ${t.points != null ? pt(t.points) : t.rate + '%'}`).join(' / ')}</li>`).join('') + '</ul>' : '<p class="muted small">조건 없음</p>'}</div>`).join('');
    $('#eventsOverride').value = S.eventsOverride || '';
    const rows = Object.entries(API.sources || {}).map(([k, v]) => `<div class="apirow"><label>${h(v.label || k)}</label><input data-api="${k}" value="${h(srcUrl(k))}" placeholder="https://..."></div>`);
    rows.push(`<div class="apirow"><label>검색 페이지</label><input data-api="searchPage" value="${h(searchPageUrl())}"></div>`);
    $('#apiForm').innerHTML = rows.join('');
    $('#partCount').textContent = `마크다운 참여작 ${partCount().toLocaleString()}종 (저장소 ${Object.keys(PART_BASE).length.toLocaleString()} + 이 브라우저 ${Object.keys(PART).length.toLocaleString()})`;
  }

  // ---------- 렌더/탭 ----------
  function renderAll() {
    renderImportButtons(); renderSearch(); renderWish(); renderPlan(); renderSettings();
    lastCalc = null;
    if (S.ui.tab === 'calc') calc();
  }
  function switchTab(t) {
    S.ui.tab = t; save();
    document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
    document.querySelectorAll('.tab').forEach((s) => s.classList.toggle('hidden', s.id !== 'tab-' + t));
    if (t === 'calc') calc();
  }

  // ---------- 이벤트 바인딩 ----------
  function bind() {
    $('#tabs').addEventListener('click', (e) => { const t = e.target.closest('button'); if (t) switchTab(t.dataset.tab); });
    $('#importButtons').addEventListener('click', (e) => {
      const b = e.target.closest('[data-open]'); if (!b) return;
      window.open(srcUrl(b.dataset.open), '_blank');
      $('#importSource').value = b.dataset.open;
    });
    $('#btnImport').onclick = doImport;
    $('#btnClipboard').onclick = async () => {
      try { $('#importText').value = await navigator.clipboard.readText(); doImport(); } catch (e) { toast('클립보드 접근이 거부되었습니다. 직접 붙여넣어 주세요.'); }
    };
    $('#searchQ').addEventListener('input', () => { searchCands = []; renderSearch(); });
    $('#searchQ').addEventListener('keydown', (e) => { if (e.key === 'Enter') ridiSearch(); });
    $('#btnSearchRidi').onclick = ridiSearch;
    $('#searchResults').addEventListener('click', (e) => {
      const b = e.target.closest('[data-add]'); if (!b) return;
      const item = $('#searchResults')._list[+b.dataset.add];
      upsert(item, PART[item.id] ? 'markdown' : 'search'); save(); renderAll();
    });
    $('#btnManual').onclick = () => {
      const title = $('#mTitle').value.trim(); if (!title) return;
      upsert({ title, genre: $('#mGenre').value.trim(), price: P.toNum($('#mPrice').value), md: $('#mMd').checked ? true : null }, 'manual');
      $('#mTitle').value = ''; $('#mPrice').value = ''; save(); renderAll();
    };
    ['#wishFilter', '#wishSourceFilter', '#wishMdOnly', '#wishHidePlanned'].forEach((s) => $(s).addEventListener('input', renderWish));

    // 선택 체크박스 (공통)
    document.addEventListener('change', (e) => {
      const t = e.target;
      if (t.dataset.sel) { const s = sel[t.dataset.sel]; t.checked ? s.add(t.dataset.id) : s.delete(t.dataset.id); t.dataset.sel === 'wish' ? renderWish() : renderPlan(); }
      else if (t.dataset.all === 'wish') { filteredWish().forEach((i) => (t.checked ? sel.wish.add(i.id) : sel.wish.delete(i.id))); renderWish(); }
      else if (t.dataset.all === 'plan') { planItems(S.ui.planCat).forEach((i) => (t.checked ? sel.plan.add(i.id) : sel.plan.delete(i.id))); renderPlan(); }
      else if (t.dataset.gsel != null) { ($('#planBody')._groups[t.dataset.gsel] || []).forEach((i) => (t.checked ? sel.plan.add(i.id) : sel.plan.delete(i.id))); renderPlan(); }
      else if (t.dataset.edit) {
        const it = S.items[t.dataset.id];
        if (t.dataset.edit === 'price') { it.price = P.toNum(t.value); it.priceEdited = true; } else if (t.dataset.edit === 'episodes') it.episodes = P.toNum(t.value); else it.genre = t.value.trim();
        save(); lastCalc = null; renderPlan();
      } else if (t.dataset.buymode) {
        const it = S.items[t.dataset.buymode], x = it.options[t.value];
        if (x) { it.buyMode = t.value; it.price = x.price; it.episodes = x.episodes; it.priceEdited = false; }
        save(); lastCalc = null; renderWish(); renderPlan();
      } else if (t.dataset.pdate) { S.plan[t.dataset.pdate].date = t.value; save(); lastCalc = null; renderPlan(); }
    });
    $('#wishTable').addEventListener('click', (e) => {
      const a = e.target.closest('[data-togglemd]'); if (!a) return;
      e.preventDefault();
      const it = S.items[a.dataset.togglemd];
      it.md = it.md === true ? false : it.md === false ? null : true;
      if (it.md !== true && S.plan[it.id]) toast('이미 구매 예정 목록에 있는 작품입니다.');
      save(); renderWish();
    });
    $('#btnAddPlan').onclick = addToPlan;
    const setMd = (v) => { sel.wish.forEach((id) => (S.items[id].md = v)); save(); renderWish(); };
    $('#btnMarkMd').onclick = () => setMd(true);
    $('#btnUnmarkMd').onclick = () => setMd(false);
    $('#btnDelWish').onclick = () => {
      if (!sel.wish.size || !confirm(`${sel.wish.size}종을 삭제할까요? (구매 예정 목록에서도 빠집니다)`)) return;
      sel.wish.forEach((id) => { delete S.items[id]; delete S.plan[id]; }); sel.wish.clear(); save(); renderAll();
    };

    $('#planCats').addEventListener('click', (e) => { const b = e.target.closest('[data-cat]'); if (!b) return; S.ui.planCat = b.dataset.cat; sel.plan.clear(); save(); renderPlan(); });
    $('#btnMove').onclick = () => {
      const to = $('#planMoveTo').value;
      sel.plan.forEach((id) => (S.plan[id].cat = to));
      toast(`${sel.plan.size}종 → ${catName(to)}` + (to === 'buy' ? ' (구매일을 설정하세요)' : ''));
      sel.plan.clear(); save(); renderAll();
    };
    $('#btnSetDate').onclick = () => {
      const d = $('#planDate').value; if (!d || !sel.plan.size) return;
      sel.plan.forEach((id) => { S.plan[id].cat = 'buy'; S.plan[id].date = d; });
      toast(`${sel.plan.size}종 구매일 ${d}`); sel.plan.clear(); save(); renderAll();
    };
    $('#btnRemovePlan').onclick = () => { sel.plan.forEach((id) => delete S.plan[id]); sel.plan.clear(); save(); renderAll(); };

    $('#baseDate').addEventListener('change', (e) => { S.baseDate = e.target.value; save(); calc(); });
    $('#btnCalc').onclick = calc;

    $('#btnSaveEvents').onclick = async () => {
      const v = $('#eventsOverride').value.trim();
      if (v) { try { JSON.parse(v); } catch (e) { toast('JSON 형식 오류'); return; } }
      S.eventsOverride = v; EVENTS = null; save(); await loadEvents(); renderAll(); toast('저장됨');
    };
    $('#btnSaveApi').onclick = () => {
      document.querySelectorAll('[data-api]').forEach((i) => {
        const k = i.dataset.api, def = k === 'searchPage' ? API.searchPage : ((API.sources || {})[k] || {}).url || '';
        if (i.value.trim() === def) delete S.apiOverride[k]; else S.apiOverride[k] = i.value.trim();
      });
      save(); renderAll(); toast('저장됨');
    };
    $('#btnClearPart').onclick = () => { if (confirm('참여작 목록을 비울까요?')) { PART = {}; savePart(); renderAll(); } };
    $('#btnExport').onclick = () => {
      const blob = new Blob([JSON.stringify({ state: S, participants: PART }, null, 1)], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `ridi-markdown-backup-${todayKST()}.json`; a.click();
    };
    $('#fileImport').onchange = async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try { const d = JSON.parse(await f.text()); S = Object.assign(load(), d.state || {}); PART = d.participants || {}; save(); savePart(); EVENTS = null; await loadEvents(); renderAll(); toast('불러옴'); }
      catch (err) { toast('백업 파일 오류'); }
    };
    $('#btnReset').onclick = () => { if (confirm('모든 데이터를 지울까요?')) { localStorage.removeItem(LS); localStorage.removeItem(LS_PART); location.reload(); } };
  }

  init();
})();
