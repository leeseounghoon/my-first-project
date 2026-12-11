// 사용법: node --env-file=.env fetch.mjs   (MONTHS=24 기본)
// 국토부 아파트 실거래가(매매·전월세) -> 운정 지역만 -> 좌표/가까운 역/차량 경로 -> data.json
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const { DATA_GO_KR_KEY, KAKAO_REST_KEY } = process.env;
if (!DATA_GO_KR_KEY || !KAKAO_REST_KEY) throw new Error("DATA_GO_KR_KEY / KAKAO_REST_KEY 필요");

const MONTHS = Number(process.env.MONTHS || 24);
const LAWD = "41480"; // 파주시
const STATION = { name: "운정중앙역", x: 126.72814460393, y: 37.716126583531 };
// shortcut: 운정 범위는 동 이름 목록, 범위가 다르면 여기만 고치면 됨
const DONGS = new Set("교하동 동패동 목동동 상지석동 하지석동 야당동 와동동 산남동 송촌동 다율동 당하동 연다산동 오도동 신촌동 문발동 서패동".split(" "));
const APIS = [ // [종류, 거래, 서비스명]
  ["아파트", "매매", "AptTrade"], ["아파트", "전월세", "AptRent"],
];

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function getJSON(url, headers) {
  for (let i = 0; i < 4; i++) {
    const r = await fetch(url, { headers });
    if (r.status === 429) { await sleep(1000 * (i + 1)); continue; }
    if (!r.ok) throw new Error(`${r.status} ${url.split("?")[0]}`);
    return r.json();
  }
  throw new Error("429 반복: " + url.split("?")[0]);
}
const kakao = (path, params) =>
  getJSON(`https://dapi.kakao.com/v2/local/${path}?` + new URLSearchParams(params), { Authorization: `KakaoAK ${KAKAO_REST_KEY}` });

// ---- 1. 실거래가 ----
const ymList = [...Array(MONTHS)].map((_, i) => {
  const d = new Date(); d.setMonth(d.getMonth() - i);
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}`;
});
const parseItems = xml => [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(m =>
  Object.fromEntries([...m[1].matchAll(/<(\w+)>([^<]*)<\/\1>/g)].map(f => [f[1], f[2].trim()])));
const num = s => Number((s || "0").replace(/,/g, ""));

async function fetchApi(svc, ym) {
  const rows = [];
  for (let page = 1; ; page++) {
    const url = `https://apis.data.go.kr/1613000/RTMSDataSvc${svc}/getRTMSDataSvc${svc}?` +
      new URLSearchParams({ serviceKey: DATA_GO_KR_KEY, LAWD_CD: LAWD, DEAL_YMD: ym, numOfRows: 1000, pageNo: page });
    const xml = await (await fetch(url)).text();
    if (!xml.includes("<resultCode>000</resultCode>")) {
      const why = xml.match(/<returnAuthMsg>([^<]*)|<resultMsg>([^<]*)/);
      throw new Error(why ? why[1] || why[2] : xml.slice(0, 100));
    }
    rows.push(...parseItems(xml));
    if (page * 1000 >= num(xml.match(/<totalCount>(\d+)/)?.[1])) return rows;
  }
}

const deals = [];
for (const [kind, deal, svc] of APIS) {
  let n = 0;
  try {
    for (const ym of ymList) {
      for (const r of await fetchApi(svc, ym)) {
        if (!DONGS.has(r.umdNm) || (r.cdealDay || "").trim()) continue; // 운정 밖/취소 거래 제외
        const rent = num(r.monthlyRent);
        deals.push({
          kind, deal: deal === "매매" ? "매매" : rent ? "월세" : "전세",
          name: r.aptNm || r.mhouseNm || r.offiNm || "", dong: r.umdNm, jibun: r.jibun,
          area: Number(r.excluUseAr), floor: num(r.floor), built: num(r.buildYear),
          date: `${r.dealYear}-${String(r.dealMonth).padStart(2, "0")}-${String(r.dealDay).padStart(2, "0")}`,
          price: deal === "매매" ? num(r.dealAmount) : num(r.deposit), rent,
        });
        n++;
      }
    }
    console.log(`${kind} ${deal}: ${n}건`);
  } catch (e) { console.warn(`건너뜀 ${kind} ${deal} (${svc}): ${e.message}`); }
}

// ---- 2. 위치 정보 (주소별 캐시) ----
const cacheFile = "geo-cache.json";
const cache = existsSync(cacheFile) ? JSON.parse(readFileSync(cacheFile, "utf8")) : {};
const hav = (y1, x1, y2, x2) => { // 직선거리(m)
  const r = d => d * Math.PI / 180, a = Math.sin(r(y2 - y1) / 2) ** 2 + Math.cos(r(y1)) * Math.cos(r(y2)) * Math.sin(r(x2 - x1) / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(a));
};

async function locate(d) {
  const q = `경기 파주시 ${d.dong} ${d.jibun}`;
  let doc = (await kakao("search/address.json", { query: q })).documents[0];
  if (!doc) doc = (await kakao("search/keyword.json", { query: `${d.dong} ${d.name}` })).documents[0];
  if (!doc) return null;
  const x = Number(doc.x), y = Number(doc.y);
  const st = (await kakao("search/category.json", { category_group_code: "SW8", x, y, radius: 5000, sort: "distance", size: 1 })).documents[0];
  const route = (await getJSON("https://apis-navi.kakaomobility.com/v1/directions?" + new URLSearchParams({
    origin: `${x},${y}`, destination: `${STATION.x},${STATION.y}`, summary: true }), { Authorization: `KakaoAK ${KAKAO_REST_KEY}` })).routes[0];
  const ok = route.result_code === 0;
  return {
    lat: y, lng: x,
    station: st?.place_name ?? null, stationM: st ? Number(st.distance) : null,
    straightM: Math.round(hav(y, x, STATION.y, STATION.x)),
    roadM: ok ? route.summary.distance : null, carMin: ok ? Math.round(route.summary.duration / 60) : null,
  };
}

const keyOf = d => `${d.dong} ${d.jibun}`;
const todo = [...new Set(deals.map(keyOf))].filter(k => !(k in cache));
console.log(`위치 조회 ${todo.length}곳 (캐시 ${Object.keys(cache).length}곳)`);
const byKey = Object.fromEntries(deals.map(d => [keyOf(d), d]));
let idx = 0;
await Promise.all([...Array(5)].map(async () => {
  while (idx < todo.length) {
    const k = todo[idx++];
    try { cache[k] = await locate(byKey[k]); } catch (e) { console.warn(`위치 실패 ${k}: ${e.message}`); }
  }
}));
writeFileSync(cacheFile, JSON.stringify(cache));

// ---- 3. 결과 ----
const items = deals.flatMap(d => {
  const g = cache[keyOf(d)];
  if (!g) return [];
  // shortcut: 도보는 도로거리/분당 80m 추정(카카오에 도보 길찾기 없음), 정확해야 하면 보행 API 추가
  const walkMin = Math.round((g.roadM ?? g.straightM * 1.3) / 80);
  return [{ ...d, pyeong: Math.round(d.area / 3.3058 * 10) / 10, ...g, walkMin }];
}).sort((a, b) => (a.roadM ?? a.straightM) - (b.roadM ?? b.straightM));

// 표·지도는 최근 RECENT개월만, 추이는 단지별 월 평균 평당 매매가(만원)로 따로 저장
const RECENT = 2;
const cut = new Date(); cut.setMonth(cut.getMonth() - RECENT);
const cutoff = cut.toISOString().slice(0, 10);
const recent = items.filter(d => d.date >= cutoff);
const sum = {};
for (const d of items) {
  if (d.deal !== "매매") continue;
  const m = ((sum[keyOf(d)] ??= {})[d.date.slice(0, 7)] ??= [0, 0]);
  m[0] += d.price / d.pyeong; m[1]++;
}
const trend = Object.fromEntries(Object.entries(sum).map(([k, v]) =>
  [k, Object.entries(v).sort().map(([ym, [t, n]]) => [ym, Math.round(t / n), n])]));
writeFileSync("data.json", JSON.stringify({ updated: new Date().toISOString(), station: STATION.name, items: recent }));
writeFileSync("trend.json", JSON.stringify(trend));
console.log(`data.json: ${recent.length}건(최근 ${RECENT}개월), trend.json: ${Object.keys(trend).length}개 단지 (좌표 못 찾아 제외 ${deals.length - items.length}건)`);
