# 리디 마크다운 포인트 계산기

관심작품을 불러와 구매 예정 목록을 만들고, 이벤트 적립 조건에 맞춰 **언제 무엇을 사면 포인트가 최대인지** 계산하는 정적 페이지입니다. 데이터는 브라우저 localStorage에만 저장됩니다.

## 사용 흐름 (2개 화면)
1. **① 원하는 작품**
   - 관심작품 데이터(userInterestBook 응답 JSON) 파일을 고르거나 붙여넣기 → 마크다운 참여작·이벤트 대상작과 일치하는 작품만 추가(중복은 한 줄로 합침).
   - 참여작 검색으로 추가. 장르 칩(여러 개 선택)·출처·예정 목록 숨김 필터, 선택 작품 합계.
   - 선택 → `고민 / 확정 / 보관에 추가` 버튼.
2. **② 구매 예정 · 포인트 계산**
   - 왼쪽: 구매·확정·고민·보관 네 분류를 모두 표시(장르별 묶음·합계). 선택 합계, 분류 이동 버튼, 구매일 설정.
   - 오른쪽: 기준 날짜 이전은 `구매`(구매일)로 고정, 기준 날짜~종료일에 `확정`을 최적 배치.
     요약 → **더 받을 수 있는 포인트**(언제·어떤 조건·얼마 더 사면 몇 P, 조건에 맞는 작품 상위 5종, 누르면 확정에 추가) → 이벤트별 적립 예상 → 날짜별 구매 계획.

## 이벤트 데이터 (`data/events.json`)
```jsonc
{
  "period": { "start": "2026-12-18", "end": "2026-12-31" },
  "genreGroups": { "웹소설": ["로맨스", "판타지"] },   // target.genres 에 그룹명 사용 가능
  "events": [{
    "id": "today", "name": "오늘의 혜택", "confirmed": true,
    "rules": [{
      "label": "12/26",
      "start": "2026-12-26", "end": "2026-12-26",
      "aggregate": "day",                 // day: 하루 단위 합산 / period: 기간 전체 합산
      "target": { "genres": ["로맨스"], "excludeGenres": [], "bookIds": [], "markdownOnly": true },
      "tiers": [ { "min": 30000, "points": 3000 }, { "min": 50000, "rate": 10 } ],   // 달성한 최고 구간만 지급
      "maxPoints": null
    }]
  }]
}
```

## API 응답 파서
`js/parsers.js`의 범용 파서가 JSON 안의 작품 배열(title/b_id/price/category 등 키)을 자동 탐색합니다.
API 형식이 정해지면 `ADAPTERS`에 전용 파서를 추가합니다.

## 마크다운 참여작 전체 수집 (tools/collect-markdown.js)

1. 로그인한 브라우저에서 https://ridibooks.com/mega-markdown/2026 → **⚡참여작⚡** 탭을 엽니다.
2. F12 → Console에 `tools/collect-markdown.js` 내용을 통째로 붙여넣고 Enter
   (붙여넣기가 막히면 `allow pasting` 입력 후 다시).
3. 안내가 뜨면 참여작 안의 **다른 장르 탭을 한 번 클릭**합니다. 그 요청을 잡아 13개 탭 전체를 페이지별로 가져옵니다.
4. 끝나면 `markdown.json`이 다운로드됩니다. 이 파일을 `data/markdown.json`으로 올리면 계산기가 자동으로 읽습니다.

- 쿠키·인증 헤더는 스크립트가 읽거나 저장하지 않습니다. 페이지가 보내는 요청을 그대로 다시 보낼 뿐입니다.
- 이벤트 대상 목록(BL 포인트 뜨개, 벨캉스)은 `data/lists/<id>.json`에 있으며 자동으로 로드됩니다.
- 직접 저장한 API 응답 JSON은 `node tools/to-compact.js out.json [--list id] [--tab 이름] 파일...`로 같은 형식으로 변환할 수 있습니다.
