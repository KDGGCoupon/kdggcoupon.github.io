"use strict";
const $ = (s) => document.querySelector(s);


// 品項關鍵字（比對餐點內容+名稱；蛋塔/蛋撻兩種寫法都算）
const ITEMS = [
  ["蛋撻", /蛋[撻塔]/], ["咔啦脆雞", /咔啦脆雞/], ["炸雞", /炸雞|脆雞/], ["青花椒炸雞", /青花椒/],
  ["雞塊", /雞塊/], ["薯餅", /薯餅/], ["小薯", /脆薯\(小\)|小薯/], ["中薯", /脆薯\(中\)|中薯/],
  ["大薯", /脆薯\(大\)|大薯/], ["漢堡", /堡/], ["卡啦雞腿堡", /卡啦雞腿堡|咔啦雞腿堡/],
  ["花生熔岩雞腿堡", /花生熔岩/], ["青花椒雞腿堡", /青花椒.*堡/], ["脆雞堡", /脆雞堡/],
  ["紐奧良烤雞腿堡", /紐奧良/], ["紙包雞", /紙包雞/], ["無骨雞腿霸", /無骨雞腿霸/], ["魚圈圈", /魚圈圈/], ["脆雞飯", /脆雞飯/], ["雞翅", /雞翅/],
  ["雞米花", /雞米花/], ["地瓜球", /地瓜球|QQ球/], ["小濃湯", /濃湯/],
  ["雞汁風味飯", /雞汁.*飯|風味飯/],
  // 小飲/中飲只認飲料品名後的尺寸，脆薯(小)、脆雞堡(小)、玉米濃湯(小)不算（16804 誤篩修正）
  ["小飲", /(?:茶|可樂|七喜|汽水|果汁|咖啡|拿鐵|美式|雪碧|芬達|豆漿)\(小\)|小杯[^+]*?(?:茶|可樂|七喜|汽水|果汁|咖啡)/],
  ["中飲", /(?:茶|可樂|七喜|汽水|果汁|咖啡|拿鐵|美式|雪碧|芬達|豆漿)\(中\)|中杯[^+]*?(?:茶|可樂|七喜|汽水|果汁|咖啡)/],
  // 飲品任選：套餐內原本可選飲品（5選1、5選2、6選1），不等於飲料可換/升級（2027-01-02 規格）
  ["🥤 飲品任選", /\(\d選\d\)|飲品\d選\d|飲品任選/],
];
const DRINK_CHOICE_RE = /\(\d選\d\)|飲品\d選\d|飲品任選/;
// 飲料可換：僅已核實免費/加價替換（data/beverage-options.json swapVerified），
// 目前無已核實券，不以任選推定（v127，規格 v1.1 §8 P0）
let BEVERAGE_SWAP_VERIFIED = {};
const swapInfo = (c) => BEVERAGE_SWAP_VERIFIED[c.code] || null;
function matchBeverageSwap(c, mode) {
  const info = swapInfo(c);
  if (!info) return false;
  if (mode === "free") return info.beverage_option_type === "swap_free";
  if (mode === "paid") return info.beverage_option_type === "swap_paid";
  return info.beverage_option_type === "swap_free" || info.beverage_option_type === "swap_paid";
}
const SWAP_LABEL = { any: "飲料可換", free: "飲料可換・免費更換", paid: "飲料可換・加價更換" };
const EXCLUDES = ["蛋撻", "小薯", "雞塊", "炸雞", "小飲", "中飲", "地瓜球", "小濃湯"];
const PRICES = [["全部價格", null], ["NT$0-100", [0, 100]], ["NT$101-200", [101, 200]], ["NT$201 以上", [201, 1e9]]];
const money = (n) => "NT$" + n; // 金額一律新台幣 NT$（v140 P0）
const PERIODS = [["全部時段", null], ["早餐", "breakfast"], ["正餐（午餐・晚餐）", "regular"]];
const CHANNELS = [["全部通路", null], ["自取", "pickup"], ["外送", "delivery"]];
const SORTS = [["精選推薦", "featured"], ["金額低→高", "price"], ["折扣%排行", "discountPct"], ["即將到期", "expiry"], ["最新上架", "newest"]];
const PAGE = 60;
const TODAY_TPE = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" });
// 手動置頂的特殊活動；到期自動消失
const MANUAL = [];

const DAYS = [["全部", null], ["平日可用", "weekday"], ["假日可用", "holiday"]];
const state = { q: "", items: new Set(), excludes: new Set(), price: null,
                period: null, channel: null, day: null, sort: "featured", dedupe: true, shown: PAGE, quick: null,
                beverageSwap: null }; // null | "any" | "free" | "paid"
let ALL = [];
// 原價顯示閘門（2027-01-02 修正單）：只有來源已核實（verified）才顯示原價/現省/折扣；
// 同內容多種原價 = conflict、無原價 = unverified，一律不顯示衍生省錢資訊。
// 資料檔已標 originalPriceStatus；舊資料缺欄位時前端再依同內容群組動態判定衝突。
function displayOriginalPrice(c) {
  if (!c || c.price == null || !(c.originalPrice > c.price)) return null;
  if (c.originalPriceStatus && c.originalPriceStatus !== "verified") return null;
  return c.originalPrice;
}
function markOriginalPriceConflicts(list) {
  const groups = new Map();
  for (const c of list) {
    if (!c.originalPrice) continue;
    if (!groups.has(c.items)) groups.set(c.items, new Set());
    groups.get(c.items).add(c.originalPrice);
  }
  for (const c of list) {
    if (c.originalPrice && groups.get(c.items)?.size > 1) {
      c.originalPriceStatus = "conflict";
      c.discount = null;
    } else if (!c.originalPriceStatus) {
      c.originalPriceStatus = c.originalPrice ? "verified" : "unverified";
    }
  }
  return list;
}

const hay = (c) => (c.name + " " + c.items).replace(/蛋塔/g, "蛋撻").replace(/卡啦/g, "咔啦");
const BOGO_RE = /買\s*(1|10)\s*(?:杯|份|盒|顆|塊|個)?[^+]*?送\s*\1\s*(?:杯|份|盒|顆|塊|個)/;
function matchSearch(c, qRaw) {
  const q = qRaw.replace(/蛋塔/g, "蛋撻").replace(/卡啦/g, "咔啦").toLowerCase();
  if (/^(買一送一|買1送1|買一送1|bogo|1\+1)$/.test(q)) return BOGO_RE.test(hay(c)) || /買一送一/.test(hay(c));
  if (/^(飲品任選|飲料任選)$/.test(q)) return DRINK_CHOICE_RE.test(hay(c));
  if (/^(免費更換)$/.test(q)) return matchBeverageSwap(c, "free");
  if (/^(加價更換|加價升級)$/.test(q)) return matchBeverageSwap(c, "paid");
  if (/^(飲料換購|換購|可換飲料|飲料可換|換飲料)$/.test(q)) return matchBeverageSwap(c, "any");
  return hay(c).toLowerCase().includes(q) || c.code.includes(q);
}
const itemRe = Object.fromEntries(ITEMS);


// 品項缺餐點（只有代碼/活動名稱，如 16474、27340）：無佐證不猜，標待確認（v140 P0）
function itemsUnconfirmed(c) {
  if (c.itemsStatus === "unconfirmed") return true;
  const it = (c.items || "").trim();
  return !it || it === c.code + "-" + (c.name || "") || it === (c.name || "");
}
function cleanItems(c) {
  if (itemsUnconfirmed(c)) return "品項內容待確認（公開資料未列餐點內容，以官網結帳為準）";
  let items = (c.items || "").replace(/\?啦/g, "咔啦").trim();
  items = items.replace(/^\d{5}-[^\s]+\s+(?=\S)/, ""); // 去「代碼-活動名」前綴，留實際餐點
  items = items.replace(/^(?:外送服務費\d+元|全天候供應)[)）]\s*/, "");
  items = items.replace(/^\((\d+)選(\d+)\)[:：]\s*/, "飲品$1選$2（共$2杯）：");
  items = items.replace(/^(\d+)選(\d+)[)）][:：]\s*/, "飲品$1選$2（共$2杯）：").replace(/^[ ="]+/, "").replace(/"$/, "");
  items = items.replace(/(\d+)杯(原味蛋撻|蛋撻)/g, "$1顆$2");
  items = items.replace(/\{([^{}]*)\}/g, "($1)").replace(/\(\)/g, "").replace(/\{\s*$/, "");
  // 券面「省N」與原價-售價不一致時以差額為準（16623：434-266=168，非省140）
  if (c.originalPriceStatus && c.originalPriceStatus !== "verified")
    items = items.replace(/\(\$?省[\d,]+\)/g, "");
  else if (c.originalPrice && c.price && c.originalPrice > c.price)
    items = items.replace(/\(\$?省[\d,]+\)/g, `(省 NT$${c.originalPrice - c.price})`);
  while ((items.match(/\(/g) || []).length > (items.match(/\)/g) || []).length) items += ")";
  // 16775 官網券面寫「6選1」卻列7項、訂餐明細無飲品組（2027-01-01 查官網），
  // 無法確認實際可選項，保留原文並標待核實，不自行刪項或改數字。
  if (c.code === "16775" && items.includes("6選1") && !items.includes("待核實"))
    items += "（飲品選項數量待核實，以官網結帳為準）";
  return items;
}

function dedupeKey(c) {
  const norm = (t) => (t || "").replace(/[\s　]/g, "").replace(/蛋塔/g, "蛋撻")
    .split("+").map((part) => part.split("或").sort().join("或")).sort().join("+");
  return norm(c.items) + "|" + c.price + "|" + (c.channels || []).join(",");
}
function deduped(list) {
  const groups = new Map();
  for (const c of list) {
    const k = dedupeKey(c);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(c);
  }
  return [...groups.values()].map((g) => {
    const best = [...g].sort((a, b) => String(b.endDate || "").localeCompare(String(a.endDate || "")))[0];
    best._altCodes = g.filter((c) => c.code !== best.code).map((c) => c.code);
    return best;
  });
}


// 快速組合：由餐點文字解析炸雞塊數與蛋撻顆數（資料每日更新自動適用）
const COUNT_DEFS = [
  ["青花椒脆雞", /青花椒(?:香麻|咔啦)?脆雞|青花香麻脆雞/g],
  ["咔啦脆雞", /咔啦脆雞|咔啦爆脆雞|\?啦脆雞/g],
  ["桶雞", /(?<!脆)雞\(桶\)/g],
  ["蛋撻", /(?:原味|北海道特濃牛奶)?蛋撻/g],
  ["咔啦雞腿堡", /咔啦雞腿堡/g],
];
function parseCounts(items) {
  let s = (" " + (items || "")).split("*")[0].replace(/蛋塔/g, "蛋撻").replace(/卡啦/g, "咔啦");
  const counts = {}, used = [];
  for (const [name, re] of COUNT_DEFS) {
    re.lastIndex = 0; let m;
    while ((m = re.exec(s))) {
      const a = m.index, b = a + m[0].length;
      if (used.some(([x, y]) => a < y && b > x)) continue;
      used.push([a, b]);
      const pre = s.slice(Math.max(0, a - 9), a), post = s.slice(b, b + 12);
      const pm = pre.match(/(\d+)\s*(塊|個|顆|份|盒|條|杯)?\s*$/);
      let qty = pm ? parseInt(pm[1]) : 1, mm;
      if ((mm = post.match(/^(?:禮盒)?\((\d+)入\)/))) qty *= parseInt(mm[1]);
      else if (name === "蛋撻" && /^禮盒/.test(post)) qty *= 6;
      else if ((mm = post.match(/^x(\d+)/))) qty = (pm ? qty : 1) * parseInt(mm[1]);
      counts[name] = (counts[name] || 0) + qty;
    }
  }
  return counts;
}
function annotateCounts(c) {
  const counts = parseCounts(c.items);
  c._chicken = (counts["青花椒脆雞"] || 0) + (counts["咔啦脆雞"] || 0) + (counts["桶雞"] || 0);
  c._tart = counts["蛋撻"] || 0;
  c._burger = counts["咔啦雞腿堡"] || 0;
  return c;
}
// 我的口袋名單：收藏存手機 localStorage，上限20
const POCKET_KEY="kdgg_pocket";
function pocketList(){try{const a=JSON.parse(localStorage.getItem(POCKET_KEY)||"[]");return Array.isArray(a)?a.slice(0,20):[];}catch{return[];}}
function pocketSave(a){try{localStorage.setItem(POCKET_KEY,JSON.stringify(a.slice(0,20)));}catch{}}
function pocketHas(code){return pocketList().includes(code);}
function pocketToggle(code){let a=pocketList();if(a.includes(code))a=a.filter(x=>x!==code);else{a.unshift(code);a=a.slice(0,20);}pocketSave(a);return a;}
const QUICK = [
  { id: "pocket", label: "⭐ 我的口袋名單", pocket: true },
  { id: "king", label: "👑 CP之王・站長推薦", king: true },
  { id: "b1t1", label: "🍔 1堡1塔", chicken: null, tart: 1, burger: 1 },
  { id: "c1t1", label: "🍗 1雞1塔", chicken: 1, tart: 1 },
  { id: "c2t1", label: "🍗 2雞1塔", chicken: 2, tart: 1 },
  { id: "c2t2", label: "🍗 2雞2塔", chicken: 2, tart: 2 },
  { id: "c6", label: "🍗 6雞", chicken: 6, tart: null },
  { id: "t6", label: "🥧 6塔", chicken: null, tart: 6 },
  { id: "c6t6", label: "🍗 6雞6塔", chicken: 6, tart: 6 },
];

// CP之王：飲料估10、濃湯估15、多件組合價、去重；點心盒與2份飯不進排行
const CP_VAL = {"咔啦雞腿堡":95,"雙層咔啦雞腿堡":145,"花生熔岩咔啦雞腿堡":127,"青花椒咔啦雞腿堡":105,"原味脆雞堡":56,"花生脆雞堡":65,
"咔啦脆雞":62,"咔啦脆雞(桶)":62,"青花椒香麻脆雞":62,"青花椒咔啦脆雞":62,"青花椒香麻脆雞(桶)":62,"雞(桶)":62,
"爆脆無骨雞腿霸":62,"爆脆無骨雞腿霸(不辣)":62,"無骨雞腿霸":62,"末日無骨雞腿霸":62,"南洋酸甜醬":16,"南洋酸甜醬(大)":16,"綠醬":16,"香草紙包雞":131,"原味蛋撻":42.8,"原味蛋撻禮盒":257,"原味蛋撻禮盒(6入)":257,
"原味蛋撻(6入)":257,"原味蛋撻(12入)":257,"薯餅":40,"香酥脆薯(小)":41,"香酥脆薯(中)":52,"香酥脆薯(大)":69,"薯條(大))":69,
"上校雞塊":12.25,"上校雞塊分享盒(20塊)":210,"雙色轉轉QQ球":5.9,"玉米濃湯(小)":15,"玉米濃湯(大)":20,"雞汁風味飯":50,
"冰無糖綠茶(小)":10,"冰無糖綠茶(中)":12,"冰無糖紅茶(小)":10,"冰無糖紅茶(中)":12,"百事可樂(小)":10,"百事可樂(中)":12,
"無糖綠茶(小)":10,"無糖綠茶(中)":12,"1.25L可樂乙瓶":10,"瓶1.25L可樂":10,"魚圈圈":59,"鱈魚圈圈":59,"紅藜燕麥脆雞粥":48,"黃金超蝦塊":19.7};
function cpParse(items){
  const out={};
  const s=items.replace(/【[^:：]*[:：]/g,"").replace(/】/g,"");
  for(let part of s.split("+")){
    part=part.trim(); if(!part) continue;
    if(part.startsWith("1.25L")){out["1.25L可樂乙瓶"]=(out["1.25L可樂乙瓶"]||0)+1;continue;}
    let m=part.match(/^(.+?)x(\d+)$/);
    if(m){out[m[1].trim()]=(out[m[1].trim()]||0)+ +m[2];continue;}
    m=part.match(/^(\d+(?:\.\d+)?)\s*(?:塊|顆|個|份|杯|盒|條|支)?\s*(.+)$/);
    const qty=m?parseFloat(m[1]):1, name=(m?m[2]:part).trim();
    out[name]=(out[name]||0)+qty;
  }
  return out;
}
function cpRank(){
  const curated={
    "個人推薦餐":["27331","15730","16927","16835","50475"],
    "團體推薦餐":["16863","50497","50565","16873","16575"],
    "點心類推薦餐":["16597","27330","16221","27410","16222"]
  };
  const NUM=["一","二","三","四","五","六","七","八","九","十"];
  const map=new Map();
  let catIdx=0;
  for(const [cat,codes] of Object.entries(curated)){
    let i=0;
    for(const code of codes){
      const c=ALL.find(x=>x.code===code);
      if(!c) continue;
      i++;
      const p=cpParse(c.items.replace(/【點心盒E:2顆原味蛋撻】/g,"2顆原味蛋撻").replace(/"\(外送服務費39元\)外送\/外帶 ?/g,"").replace(/"/g,"").replace(/\(3盒\)/g,""));
      const v=Object.entries(p).reduce((a,[k,q])=>a+(CP_VAL[k]||0)*q,0)||c.price;
      map.set(code,{c,cp:v/c.price,v,p,label:cat+(NUM[i-1]||i)+"號",ord:catIdx*100+i});
    }
    catIdx++;
  }
  return map;
}
let CP_MAP=null;
// 分攤估算管理（2027-01-02 修正單）：CP_VAL 是站內划算度估值，不是官方單品售價
// （例：咔啦脆雞估值62、原味蛋撻42.8，與官網單點價不一致），目前無可核對的
// 參考單品價來源連結，故 reference_source/checked_at 留空、估算數字預設不顯示。
// 補齊可追溯來源與查核日後，才會顯示並附「分攤估算・非單品售價」標籤。
const CP_ESTIMATE_META = {
  is_estimate: true,
  basis: "套餐價 ×（該品項參考估值合計 ÷ 全套餐參考估值合計）÷ 數量，四捨五入",
  reference_source: null,
  checked_at: null,
};
function cpEstimates(r){
  // 任一品項沒有估值就整組不產生估算，避免分母缺項把總價誤攤到單一品項
  if(Object.keys(r.p).some(k=>!(k in CP_VAL))) return [];
  const out=[];
  const alloc=(val,qty)=>{const n=Math.round(r.c.price*(val/r.v)/qty); return isFinite(n)?n:null;};
  for(const [k,q] of Object.entries(r.p)){
    let label=null, unit=null, qty=q;
    if(/雞腿堡/.test(k)){label="🍔 漢堡"; unit="個";}
    else if(/咔啦脆雞|雞\(桶\)|無骨雞腿霸/.test(k)){label="🍗 炸雞"; unit="塊";}
    else if(/原味蛋撻/.test(k)){label="🥧 蛋撻"; unit="顆"; qty=q*(/禮盒|\(12入\)|\(6入\)/.test(k)?6:1);}
    if(!label) continue;
    const estimate_value=alloc(CP_VAL[k]*q,qty);
    if(estimate_value==null) continue;
    out.push({label, estimate_value, unit, ...CP_ESTIMATE_META});
  }
  return [...new Map(out.map(x=>[x.label+x.estimate_value+x.unit,x])).values()];
}
function cpUnit(r){
  const shown=cpEstimates(r).filter(x=>x.is_estimate && x.basis && x.reference_source && x.checked_at);
  if(!shown.length) return "";
  const parts=shown.map(x=>`${x.label}約 NT$${x.estimate_value}/${x.unit}`);
  return parts.join(" ・ ")+"（分攤估算・非單品售價；依據："+shown[0].basis+"；來源："+shown[0].reference_source+"；查核 "+shown[0].checked_at+"）";
}
const priceRatio = (c) => { const o=displayOriginalPrice(c); return o ? c.price / o : null; };
function matchQuick(c, q) {
  if (q.pocket) return pocketHas(c.code);
  if (c.featured) return false; // 手動置頂活動不計入快速組合
  if (false) return pocketHas(c.code);
  if (q.king) { if(!CP_MAP) CP_MAP=cpRank(); return CP_MAP.has(c.code); }
  return (q.chicken === null || c._chicken === q.chicken) && (q.tart === null || c._tart === q.tart) && (q.burger == null || c._burger === q.burger);
}

function filtered() {
  if (sharedPocket) {
    // 朋友分享的口袋名單：照分享順序顯示仍在架的券，不套自己的收藏
    const list = sharedPocket.map((code) => ALL.find((c) => c.code === code)).filter(Boolean);
    return { list, before: list.length };
  }
  let list = ALL;
  if (state.q) {
    list = list.filter((c) => matchSearch(c, state.q));
  }
  for (const name of state.items) list = list.filter((c) => itemRe[name].test(hay(c)));
  for (const name of state.excludes) list = list.filter((c) => !itemRe[name].test(hay(c)));
  if (state.beverageSwap) list = list.filter((c) => matchBeverageSwap(c, state.beverageSwap));
  if (state.price) list = list.filter((c) => c.price != null && c.price >= state.price[0] && c.price <= state.price[1]);
  if (state.period) list = list.filter((c) => c.mealPeriods.includes(state.period));
  if (state.channel) list = list.filter((c) => c.channels.includes(state.channel));
  if (state.day === "holiday") list = list.filter((c) => !/平日限定|平日專屬|週一至週五/.test(hay(c)));
  if (state.day === "weekday") list = list.filter((c) => !/假日限定|假日專屬|週末限定/.test(hay(c)));
  const quickDef = QUICK.find((x) => x.id === state.quick);
  if (quickDef) list = list.filter((c) => matchQuick(c, quickDef));
  const before = list.length;
  if (state.dedupe) list = deduped(list);
  // 折扣%排行：特價 ÷ 原價，比例越低（折扣越大）越前面；無原價放最後
  const ratio = (c) => priceRatio(c) ?? Infinity;
  if(!CP_MAP) CP_MAP=cpRank();
  const sortKey = (quickDef && quickDef.king) ? "discountPct" : state.sort;
  const featuredScore = (c) => (c.featured ? 100 : 0) + (CP_MAP && CP_MAP.has(c.code) ? 60 : 0)
    + ((c._burger === 1 || c._chicken === 1) ? 30 : 0) + ((c._chicken === 2 || c._burger >= 2) ? 22 : 0)
    + (c._chicken > 0 ? 14 : 0) + (c._tart > 0 ? 10 : 0);
  const by = {
    featured: (a, b) => featuredScore(b) - featuredScore(a) || (a.price ?? 1e9) - (b.price ?? 1e9),
    price: (a, b) => (a.price ?? 1e9) - (b.price ?? 1e9),
    discountPct: (a, b) => (ratio(a) - ratio(b)) || ((a.price ?? 1e9) - (b.price ?? 1e9)) || String(a.code).localeCompare(String(b.code)),
    expiry: (a, b) => (a.endDate || "9999") < (b.endDate || "9999") ? -1 : 1,
    newest: (a, b) => (b.startDate || "") < (a.startDate || "") ? -1 : 1,
  }[sortKey];
  // 折扣%排行要純依比例排，置頂卡也照比例位置；其他排序維持置頂優先
  const sorted = (quickDef && quickDef.pocket) ? [...list].sort((a,b)=>pocketList().indexOf(a.code)-pocketList().indexOf(b.code))
    : (quickDef && quickDef.king)
    ? [...list].sort((a, b) => CP_MAP.get(a.code).ord - CP_MAP.get(b.code).ord)
    : sortKey === "discountPct"
    ? [...list].sort(by)
    : [...list].sort((a, b) => (b.featured ? 1 : 0) - (a.featured ? 1 : 0) || by(a, b));
  return { list: sorted, before };
}

function chip(label, active, onClick, count, cls) {
  const b = document.createElement("button");
  b.className = "chip" + (active ? " active" : "") + (cls ? " " + cls : "");
  b.innerHTML = label + (count != null ? `<small>${count}</small>` : "");
  b.onclick = () => { sharedPocket = null; landingInvalid = false; onClick(); state.shown = PAGE; render(); };
  return b;
}

const SITE_KEY = "kdgg";
// 分享落地：?q=代碼/關鍵字、?f=篩選、?pocket=代碼,代碼（朋友的口袋名單，不覆蓋自己的收藏）
let sharedPocket = null;      // 分享連結帶來的代碼陣列；null = 非口袋分享落地
let landingInvalid = false;   // 分享連結格式失效（?f= 解不開／?pocket= 無有效代碼）
let landingFromShare = false; // 本次開啟帶 q/f/pocket 參數，載入後直接捲到結果
function shareUrl(params, content) {
  const u = new URL(location.origin + location.pathname);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  u.searchParams.set("utm_source", "share");
  u.searchParams.set("utm_medium", "community");
  u.searchParams.set("utm_campaign",
    "2027jan_kdgg_" + String(content || "general").toLowerCase().replace(/[^a-z0-9_]/g, "_"));
  u.hash = "resultRow";
  return u.toString();
}
function trackShare(contentType, extra) {
  if (typeof gtag === "function")
    gtag("event", "share_click",
      { site: SITE_KEY, content_type: contentType, page_path: location.pathname, ...(extra || {}) });
}
// 複製失敗時顯示可手動複製的網址（長按／全選），不只丟一句失敗
function showManualCopy(url) {
  document.querySelectorAll(".manual-copy-modal").forEach((el) => el.remove());
  const box = document.createElement("div"); box.className = "report-modal manual-copy-modal";
  box.innerHTML = `<div class="report-card" role="dialog" aria-modal="true" aria-label="手動複製分享網址">
    <h3>複製失敗，請手動複製</h3>
    <p>長按或全選下面網址複製，再貼給朋友：</p>
    <textarea class="manual-copy-text" readonly rows="4"></textarea>
    <button type="button" class="report-close">關閉</button></div>`;
  box.querySelector(".manual-copy-text").value = url;
  document.body.append(box);
  const close = () => { document.removeEventListener("keydown", onKey); box.remove(); };
  const onKey = (e) => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", onKey);
  box.querySelector(".report-close").onclick = close;
  box.onclick = (e) => { if (e.target === box) close(); };
  const ta = box.querySelector(".manual-copy-text");
  ta.focus(); ta.select();
}
async function copyShare(text, urlForManual) {
  const ok = await copyText(text);
  if (!ok) showManualCopy(urlForManual || text);
  return ok;
}
function snapshotState() {
  return { q: state.q, items: [...state.items], excludes: [...state.excludes], price: state.price,
    period: state.period, channel: state.channel, day: state.day, sort: state.sort,
    quick: state.quick, dedupe: state.dedupe, beverageSwap: state.beverageSwap };
}
function applySnapshot(s, fromUrl) {
  if (!s || typeof s !== "object") return;
  // 網址帶來的篩選先白名單清洗，格式被改壞也不會讓頁面掛掉
  state.q = typeof s.q === "string" ? s.q.slice(0, 60) : "";
  state.items = new Set((Array.isArray(s.items) ? s.items : []).filter((n) => itemRe[n]));
  state.excludes = new Set((Array.isArray(s.excludes) ? s.excludes : []).filter((n) => itemRe[n]));
  state.price = (Array.isArray(s.price) && s.price.length === 2
    && s.price.every((n) => typeof n === "number" && isFinite(n))) ? s.price : null;
  state.period = ["breakfast", "regular"].includes(s.period) ? s.period : null;
  state.channel = ["pickup", "delivery"].includes(s.channel) ? s.channel : null;
  state.day = ["weekday", "holiday"].includes(s.day) ? s.day : null;
  state.sort = SORTS.some(([, v]) => v === s.sort) ? s.sort : "featured";
  state.quick = QUICK.some((x) => x.id === s.quick) ? s.quick : null;
  if (fromUrl && state.quick === "pocket") state.quick = null; // 別人的口袋不能套到自己身上
  state.beverageSwap = ["any", "free", "paid"].includes(s.beverageSwap) ? s.beverageSwap : null;
  state.dedupe = s.dedupe !== false;
  const t = $("#dedupeToggle"); if (t) t.checked = state.dedupe;
}
function hasActiveFilter(s) {
  return Boolean(s.q || s.items.length || s.excludes.length || s.price || s.period || s.channel || s.day || s.quick || s.beverageSwap);
}
function autoFilterName(s) {
  const parts = [];
  const q = QUICK.find((x) => x.id === s.quick);
  if (q) parts.push(q.label.replace(/^[^\u4e00-\u9fffA-Za-z0-9]+/, ""));
  parts.push(...s.items);
  if (s.beverageSwap) parts.push(SWAP_LABEL[s.beverageSwap] || "飲料可換");
  if (s.price) parts.push("NT$" + s.price[0] + "-" + (s.price[1] > 900 ? "以上" : s.price[1]));
  if (s.channel) parts.push(s.channel === "delivery" ? "外送" : "自取");
  if (s.day) parts.push(s.day === "holiday" ? "假日" : "平日");
  if (s.q) parts.push(s.q);
  return (parts.join("・") || "常用篩選").slice(0, 18);
}
// 常用篩選：存條件（上限5組）、自動命名、網址參數分享、記住上次
const SAVED_KEY = SITE_KEY + "_saved_presets_v1";
const LAST_KEY = SITE_KEY + "_last_filters_v1";
function scrollToResults() {
  requestAnimationFrame(() => {
    const el = $("#resultRow");
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
  });
}
function savedList() {
  try { const a = JSON.parse(localStorage.getItem(SAVED_KEY) || "[]"); return Array.isArray(a) ? a.slice(0, 5) : []; }
  catch { return []; }
}
function encodeFilter(snap) {
  return btoa(unescape(encodeURIComponent(JSON.stringify(snap)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function decodeFilter(v) {
  try { return JSON.parse(decodeURIComponent(escape(atob(v.replace(/-/g, "+").replace(/_/g, "/"))))); }
  catch { return null; }
}
function filterShareUrl(snap) {
  // 分享用：乾淨網址＋UTM，不帶原本網址上的其他參數
  return shareUrl({ f: encodeFilter(snap) },
    "filter_" + (snap && snap.quick && snap.quick !== "pocket" ? snap.quick : "general"));
}
function filterInternalUrl(snap) {
  const u = new URL(location.origin + location.pathname);
  u.searchParams.set("f", encodeFilter(snap));
  return u.toString();
}
// v130：分享預覽須反映所有有效條件，零筆明確陳述（不用「可能沒有」）
function filterConditionLabels(snap) {
  if (!snap) return [];
  const parts = [];
  if (snap.beverageSwap) parts.push(snap.beverageSwap === "free" ? "飲料可換（免費更換）"
    : snap.beverageSwap === "paid" ? "飲料可換（加價更換）" : "飲料可換");
  for (const x of snap.items || []) parts.push(String(x).replace(/^[^\u4e00-\u9fffA-Za-z0-9]+/, ""));
  for (const x of snap.excludes || []) parts.push("不要" + String(x).replace(/^[^\u4e00-\u9fffA-Za-z0-9]+/, ""));
  const qk = QUICK.find((x) => x.id === snap.quick && x.id !== "pocket");
  if (qk) parts.push(qk.label.replace(/^[^\u4e00-\u9fffA-Za-z0-9]+/, ""));
  if (snap.channel) parts.push(snap.channel === "delivery" ? "外送" : "自取");
  if (snap.period) parts.push(snap.period === "breakfast" ? "早餐" : "正餐");
  if (snap.day) parts.push(snap.day === "holiday" ? "假日可用" : "平日可用");
  if (Array.isArray(snap.price)) parts.push(snap.price[1] > 900 ? `NT$${snap.price[0]}以上` : `NT$${snap.price[0]}-${snap.price[1]}`);
  if (snap.q) parts.push(`「${snap.q}」`);
  return [...new Set(parts.filter(Boolean))];
}
function filterShareTitle(snap, n) {
  const parts = filterConditionLabels(snap);
  const head = parts.length ? `肯德基${parts.join("＋")}優惠券` : "肯德基優惠券篩選結果";
  return `${head}${n ? `共 ${n} 張` : ""}｜KDGG 肯德雞雞`;
}
function filterShareDesc(snap, n) {
  const parts = filterConditionLabels(snap);
  const label = parts.join("＋");
  const choiceNote = parts.some((x) => x.includes("飲品任選")) || snap?.beverageSwap
    ? "飲品任選不等於飲料可換。" : "";
  if (n === 0)
    return parts.length > 1
      ? `目前沒有同時符合「${label}」且已核實的券。${choiceNote}`
      : `目前沒有符合「${label}」條件且已核實的券。${choiceNote}`;
  return `符合「${label}」條件的肯德基優惠券共 ${n} 張；${choiceNote}以官網結帳為準。`;
}
function updateSharePreviewMeta() {
  const snap = snapshotState();
  if (!hasActiveFilter(snap)) return;
  const n = filtered().list.length;
  const title = filterShareTitle(snap, n);
  document.title = title;
  for (const sel of ['meta[property="og:title"]', 'meta[name="twitter:title"]']) {
    const m = document.querySelector(sel); if (m) m.setAttribute("content", title);
  }
  const desc = filterShareDesc(snap, n);
  for (const sel of ['meta[property="og:description"]', 'meta[name="twitter:description"]', 'meta[name="description"]']) {
    const m = document.querySelector(sel); if (m) m.setAttribute("content", desc);
  }
}
function pocketShareUrl(codes) {
  return shareUrl({ pocket: codes.join(",") }, "pocket");
}
function renderSavedFilters(box) {
  const saveBtn = document.createElement("button");
  saveBtn.type = "button"; saveBtn.className = "qbtn save-filter-btn";
  saveBtn.innerHTML = '<span class="q-label">💾 存篩選</span><small>上限5組</small>';
  saveBtn.setAttribute("aria-label", "存目前篩選為常用條件，上限 5 組");
  saveBtn.onclick = () => {
    const snap = snapshotState();
    if (!hasActiveFilter(snap)) { saveBtn.innerHTML = '<span class="q-label">先選條件</span><small>再點存篩選</small>'; return; }
    const list = savedList().filter((x) => JSON.stringify(x.filters || x.snap) !== JSON.stringify(snap));
    if (list.length >= 5 && !confirm("常用篩選已滿 5 組，要刪除最舊一組並存這組嗎？")) return;
    list.unshift({ id: "preset_" + Date.now(), name: autoFilterName(snap), filters: snap, createdAt: Date.now() });
    try { localStorage.setItem(SAVED_KEY, JSON.stringify(list.slice(0, 5))); } catch {}
    render();
  };
  box.append(saveBtn);
  for (const item of savedList()) {
    const cell = document.createElement("div"); cell.className = "saved-cell";
    const b = document.createElement("button");
    b.type = "button"; b.className = "qbtn saved-qbtn";
    b.innerHTML = '<span class="q-label">⭐ ' + item.name.replace(/</g, "&lt;") + '</span><small>常用篩選</small>';
    b.onclick = () => {
      sharedPocket = null; landingInvalid = false;
      applySnapshot(item.filters || item.snap);
      history.replaceState(null, "", filterInternalUrl(item.filters || item.snap));
      state.shown = PAGE; render(); scrollToResults();
    };
    const actions = document.createElement("div"); actions.className = "saved-actions";
    const share = document.createElement("button"); share.type = "button"; share.textContent = "分享";
    share.onclick = async () => {
      const snap = item.filters || item.snap;
      const isPocket = snap && snap.quick === "pocket";
      const url = isPocket ? pocketShareUrl(pocketList()) : filterShareUrl(snap);
      trackShare(isPocket ? "pocket" : "filter");
      if (navigator.share) {
        try { await navigator.share({ title: filterShareTitle(snap, filtered().list.length), url }); return; }
        catch (e) { if (e && e.name === "AbortError") return; }
      }
      share.textContent = (await copyShare(url, url)) ? "已複製連結" : "請手動複製";
      setTimeout(() => { share.textContent = "分享"; }, 2000);
    };
    const del = document.createElement("button"); del.type = "button"; del.textContent = "刪除";
    del.onclick = () => {
      const list = savedList().filter((x) => JSON.stringify(x.filters || x.snap) !== JSON.stringify(item.filters || item.snap));
      try { localStorage.setItem(SAVED_KEY, JSON.stringify(list)); } catch {}
      render();
    };
    const rename = document.createElement("button"); rename.type = "button"; rename.textContent = "改名";
    rename.onclick = () => {
      const name = prompt("常用篩選名稱", item.name);
      if (!name || !name.trim()) return;
      const list = savedList().map((x) => x.id === item.id ? { ...x, name: name.trim().slice(0, 24) } : x);
      try { localStorage.setItem(SAVED_KEY, JSON.stringify(list)); } catch {}
      render();
    };
    actions.style.gridTemplateColumns = "repeat(3,minmax(0,1fr))";
    actions.append(share, rename, del); cell.append(b, actions); box.append(cell);
  }
  const sec = box.closest("section");
  if (sec && !sec.querySelector(".filter-count-note")) {
    const note = document.createElement("p"); note.className = "filter-count-note";
    note.textContent = "篩選旁數字為全站張數；常用篩選存的是條件，代碼更新後會自動找最新結果。";
    sec.append(note);
  }
}
function restoreInitialFilter() {
  const params = new URLSearchParams(location.search);
  const fromUrl = params.get("f");
  const qParam = params.get("q");
  const pocketParam = params.get("pocket");
  landingFromShare = fromUrl != null || qParam != null || pocketParam != null;
  if (pocketParam != null) {
    const codes = [...new Set(pocketParam.split(",")
      .map((c) => c.trim()).filter((c) => /^[A-Za-z0-9]{3,10}$/.test(c)))].slice(0, 20);
    if (codes.length) sharedPocket = codes; else landingInvalid = true;
  } else if (fromUrl != null) {
    const snap = decodeFilter(fromUrl);
    if (snap && typeof snap === "object") applySnapshot(snap, true);
    else landingInvalid = true;
    if (qParam != null) state.q = qParam.trim().slice(0, 60);
  } else if (qParam != null) {
    state.q = qParam.trim().slice(0, 60);
  } else {
    try {
      const snap = JSON.parse(localStorage.getItem(LAST_KEY) || "null");
      // v134 P0：口袋模式不默默持久化，重開不再自動鎖在口袋名單（其他條件照舊還原）
      if (snap && snap.quick === "pocket") snap.quick = null;
      applySnapshot(snap);
    } catch {}
  }
  const input = $("#searchInput"); if (input) input.value = state.q || "";
  const clear = $("#searchClear"); if (clear) clear.hidden = !state.q;
}
function persistLastFilter() {
  // 分享落地（朋友的口袋／失效連結）不要覆蓋自己記住的上次篩選
  if (!sharedPocket && !landingInvalid) {
    const snap = snapshotState();
    if (snap.quick === "pocket") snap.quick = null; // v134 P0：不記住口袋模式
    try { localStorage.setItem(LAST_KEY, JSON.stringify(snap)); } catch {}
  }
  const clear = $("#searchClear"); if (clear) clear.hidden = !state.q;
}
function relaxFilters() {
  state.quick = null; state.day = null; state.beverageSwap = null;
  if (state.excludes) state.excludes.clear();
  if (state.price !== undefined) state.price = null;
  if (state.sel) for (const id of ["exclude", "price", "drink"]) if (state.sel[id]) state.sel[id].clear();
  state.shown = PAGE; render(); scrollToResults();
}
function wireCommonControls() {
  const input = $("#searchInput"), clear = $("#searchClear");
  if (clear && input) clear.onclick = () => {
    input.value = ""; state.q = ""; state.shown = PAGE; render(); input.focus();
  };
  const bar = $("#searchResultBar");
  if (bar && !$("#shareResults")) {
    const sb = document.createElement("button");
    sb.type = "button"; sb.id = "shareResults"; sb.textContent = "🔗 分享結果";
    sb.setAttribute("aria-label", "分享目前搜尋或篩選結果連結");
    sb.onclick = () => shareCurrentResults(sb);
    bar.append(sb);
  }
  const jump = document.querySelector(".jump-coupons");
  if (jump) {
    const update = () => {
      const dedupe = document.querySelector(".dedupe-row");
      const result = $("#resultRow");
      const nearDedupe = dedupe && dedupe.getBoundingClientRect().bottom > 0
        && dedupe.getBoundingClientRect().top < window.innerHeight;
      const nearResult = result && result.getBoundingClientRect().top < window.innerHeight * 0.65;
      jump.classList.toggle("hide", Boolean(nearDedupe || nearResult
        || document.body.classList.contains("empty-results")));
    };
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update); update();
  }
  if (window.innerWidth >= 768)
    document.querySelectorAll("details.collapsible").forEach((d, i) => { if (i < 2) d.open = true; });
}

function renderQuick() {
  const box = $("#quickBtns"); if (!box) return;
  box.innerHTML = "";
  // ⭐ 我的口袋名單：搜尋框上方自己一排（最上面）
  let pocketRow = $("#pocketRow");
  if (!pocketRow) {
    pocketRow = document.createElement("div");
    pocketRow.id = "pocketRow"; pocketRow.className = "pocket-row";
    const sb = document.querySelector(".searchbar");
    if (sb && sb.parentNode) sb.parentNode.insertBefore(pocketRow, sb);
    else { const sec = box.closest("section") || box; sec.parentNode.insertBefore(pocketRow, sec); }
  }
  pocketRow.innerHTML = "";
  for (const q of QUICK) {
    const n = countOf(ALL.filter((c) => matchQuick(c, q)));
    const b = document.createElement("button");
    b.type = "button";
    b.className = "qbtn" + (q.pocket ? " pocket-qbtn" : "") + (q.king ? " king-qbtn" : "") + (state.quick === q.id ? " active" : "");
    if (q.pocket && n === 0) {
      b.innerHTML = '<span class="q-label">⭐ 口袋名單</span><small>0張・點☆收藏</small>';
      b.setAttribute("aria-label", "我的口袋名單，目前 0 張，點券卡右上角的星星就能收藏");
    } else if (q.pocket) {
      b.innerHTML = `<span class="q-label">${q.label}</span><small>${n}張・收藏的券</small>`;
      b.removeAttribute("aria-label");
    } else {
      b.innerHTML = `<span class="q-label">${q.label}</span><small>${n}張</small>`;
      if (q.king) b.setAttribute("aria-label", "CP之王・站長推薦，個人、團體、點心類推薦餐，共 " + n + " 張");
      else b.removeAttribute("aria-label");
    }
    b.onclick = () => {
      sharedPocket = null; landingInvalid = false;
      state.quick = state.quick === q.id ? null : q.id;
      state.shown = PAGE;
      if (typeof gtag === "function")
        gtag("event", "quick_combo_click", { combo: q.label, site: location.hostname });
      render(); scrollToResults();
    };
    if (q.pocket) pocketRow.classList.toggle("compact", n === 0);
    (q.pocket ? pocketRow : box).append(b);
  }
  // R6：快速組合標題旁「🛵 外送 (N)」捷徑，一鍵只看可外送（再點取消）；不佔快速組合格子
  const sec = box.closest("section");
  const h2 = sec ? sec.querySelector("h2") : null;
  if (h2) {
    let head = sec.querySelector(".quick-head");
    if (!head) {
      head = document.createElement("div"); head.className = "quick-head";
      h2.parentNode.insertBefore(head, h2); head.append(h2);
    }
    let db = document.getElementById("deliveryShortcut");
    if (!db) { db = document.createElement("button"); db.type = "button"; db.id = "deliveryShortcut"; head.append(db); }
    const dn = countOf(ALL.filter((c) => (c.channels || []).includes("delivery")));
    db.className = "delivery-shortcut" + (state.channel === "delivery" ? " active" : "");
    db.textContent = `🛵 外送 (${dn})`;
    db.setAttribute("aria-pressed", String(state.channel === "delivery"));
    db.setAttribute("aria-label", `只看可外送的優惠券，共 ${dn} 張，再點一次取消`);
    db.onclick = () => {
      sharedPocket = null; landingInvalid = false;
      state.channel = state.channel === "delivery" ? null : "delivery";
      state.shown = PAGE;
      if (typeof gtag === "function")
        gtag("event", "delivery_shortcut_click", { on: state.channel === "delivery", site: location.hostname });
      render(); scrollToResults();
    };
  }
  // 存篩選補滿快速組合第 8 格（4×2）；已存的常用篩選排在格子下方
  renderSavedFilters(box);
}

const countOf = (list) => state.dedupe ? deduped(list).length : list.length;
let META_DATE = "";
// v134 P0：口袋模式下品項數字是全站張數，標題註明＋一鍵用相同條件查全站
function renderPocketItemNote(ic) {
  const pocket = state.quick === "pocket";
  const details = ic.closest("details");
  const summary = details ? details.querySelector("summary") : null;
  if (summary) {
    let note = summary.querySelector(".pocket-item-note");
    if (!note) {
      note = document.createElement("span"); note.className = "pocket-item-note";
      summary.append(note);
    }
    note.hidden = !pocket;
    note.textContent = pocket ? "（口袋模式中・數字為全站張數）" : "";
  }
  let bar = document.getElementById("pocketItemBar");
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "pocketItemBar"; bar.className = "pocket-item-bar";
    ic.parentNode.insertBefore(bar, ic);
  }
  bar.hidden = !pocket;
  bar.innerHTML = "";
  if (!pocket) return;
  const savedQuick = state.quick; state.quick = null;
  const allN = filtered().list.length;
  state.quick = savedQuick;
  const text = document.createElement("span");
  text.textContent = "⭐ 口袋模式中：下方數字是全站張數，點品項會再跟口袋名單一起篩。";
  const btn = document.createElement("button");
  btn.type = "button"; btn.className = "pocket-exit-btn";
  btn.textContent = `用相同條件查全站（${allN} 張）`;
  btn.onclick = () => { state.quick = null; state.shown = PAGE; render(); scrollToResults(); };
  bar.append(text, btn);
}
function renderChips() {
  renderQuick();
  const ic = $("#itemChips"); ic.innerHTML = "";
  renderPocketItemNote(ic);
  for (const [name, re] of ITEMS) {
    const n = countOf(ALL.filter((c) => re.test(hay(c))));
    if (!n) continue;
    ic.append(chip(name, state.items.has(name),
      () => state.items.has(name) ? state.items.delete(name) : state.items.add(name), n));
  }
  // 飲料可換主篩選（獨立於飲品任選，v133 R12 P1-2）：已核實 0 張時整組隱藏
  // （不顯示警告框、也不顯示 0 張膠囊），≥1 張才自動顯示，放品項區最後。
  // 免費/加價子條件只在有已核實資料時出現，不放零結果空選項（規格 §3.2/§8）
  const swapN = countOf(ALL.filter((c) => matchBeverageSwap(c, "any")));
  if (swapN) {
    const swapChip = chip("🔄 飲料可換", Boolean(state.beverageSwap),
      () => { state.beverageSwap = state.beverageSwap ? null : "any";
        if (state.beverageSwap && typeof gtag === "function")
          gtag("event", "beverage_swap_filter_apply", { site: SITE_KEY, swap_type: "any" }); }, swapN);
    swapChip.classList.add("swap-chip");
    swapChip.setAttribute("aria-label",
      `飲料可換，只列已核實可免費或加價更換飲料的券，共 ${swapN} 張；飲品任選不算`);
    ic.append(swapChip);
  }
  for (const mode of ["free", "paid"]) {
    const n = countOf(ALL.filter((c) => matchBeverageSwap(c, mode)));
    if (!n) continue;
    ic.append(chip(mode === "free" ? "免費更換" : "加價更換", state.beverageSwap === mode,
      () => { state.beverageSwap = state.beverageSwap === mode ? "any" : mode;
        if (typeof gtag === "function")
          gtag("event", "beverage_swap_filter_apply", { site: SITE_KEY, swap_type: mode }); }, n));
  }
  const ec = $("#excludeChips"); ec.innerHTML = "";
  for (const name of EXCLUDES) {
    ec.append(chip("排除" + name, state.excludes.has(name),
      () => state.excludes.has(name) ? state.excludes.delete(name) : state.excludes.add(name), null, "exclude"));
  }
  const pc = $("#priceChips"); pc.innerHTML = "";
  for (const [label, val] of PRICES)
    pc.append(chip(label, state.price === val, () => state.price = val));
  const per = $("#periodChips"); per.innerHTML = "";
  for (const [label, val] of PERIODS) {
    const n = val ? countOf(ALL.filter((c) => c.mealPeriods.includes(val))) : null;
    per.append(chip(label, state.period === val, () => state.period = val, n));
  }
  const ch = $("#channelChips"); ch.innerHTML = "";
  for (const [label, val] of CHANNELS) {
    const n = val ? countOf(ALL.filter((c) => c.channels.includes(val))) : null;
    ch.append(chip(label, state.channel === val, () => state.channel = val, n));
  }
  const dc = $("#dayChips"); if (dc) { dc.innerHTML = "";
    for (const [label, val] of DAYS) {
      const n = val === "holiday" ? countOf(ALL.filter((c) => !/平日限定|平日專屬|週一至週五/.test(hay(c))))
        : val === "weekday" ? countOf(ALL.filter((c) => !/假日限定|假日專屬|週末限定/.test(hay(c)))) : null;
      dc.append(chip(label, state.day === val, () => state.day = val, n));
    } }
  const sc = $("#sortChips"); sc.innerHTML = "";
  for (const [label, val] of SORTS)
    sc.append(chip(label, state.sort === val, () => state.sort = val));
  const badge = (id, n) => { const el = $(id); if (!el) return; el.hidden = !n; el.textContent = n ? String(n) : ""; el.setAttribute("aria-label", n ? `已選 ${n} 項` : ""); };
  badge("#timeBadge", (state.day ? 1 : 0) + (state.period ? 1 : 0) + (state.channel ? 1 : 0));
  badge("#itemBadge", state.items.size + (state.beverageSwap ? 1 : 0));
  badge("#excludeBadge", state.excludes.size);
  badge("#priceBadge", state.price ? 1 : 0);
  badge("#sortBadge", state.sort !== "featured" ? 1 : 0);
}

async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; }
  catch {
    const ta = document.createElement("textarea");
    ta.value = t; ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.append(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch {}
    ta.remove();
    return ok;
  }
}

function isStoreOnly(c) {
  return String(c.code).startsWith("2") || /門市限定|限門市|現場/.test(hay(c));
}
function restrictionTags(c) {
  const t = hay(c); const tags = [];
  if (/會員/.test(t)) tags.push("會員限定");
  if (/APP|App|app/.test(t)) tags.push("APP限定");
  if (String(c.code).startsWith("2")) tags.push("限門市現場");
  else if (/門市限定|限門市|現場/.test(t)) tags.push("門市／現場限定");
  if (/平日/.test(t)) tags.push("平日限定");
  if (/假日|週末/.test(t)) tags.push("假日／週末限定");
  return [...new Set(tags)];
}
// R6：口袋名單分享（精簡摘要一鍵複製，連結打開直接看這幾張券）
function pocketShareText(codes) {
  codes = codes || pocketList();
  const lines = [`⭐ 我的口袋名單（KDGG 肯德雞雞）共 ${codes.length} 張`];
  for (const code of codes) {
    const c = ALL.find((x) => x.code === code);
    if (!c) { lines.push(`• ${code}（已過期）`); continue; }
    const price = c.price != null ? money(c.price) : "價格依所選商品而定";
    let name = (c.name || "").replace(/\s+/g, " ").trim();
    if (name.startsWith(code)) name = name.slice(code.length).trim();
    if (name.length > 26) name = name.slice(0, 26) + "…";
    const _o = displayOriginalPrice(c); const save = _o ? `現省 ${money(_o - c.price)}・` : "";
    lines.push(`• ${save}${price}・代碼 ${code}${name ? " " + name : ""}${c.endDate ? "（至 " + c.endDate + "）" : ""}`);
  }
  lines.push(pocketShareUrl(codes));
  return lines.join("\n");
}
// 分享目前搜尋／篩選結果：只有關鍵字用 ?q=，有篩選條件用 ?f=，口袋用 ?pocket=
async function shareCurrentResults(btn) {
  const n = filtered().list.length;
  let url, text, type;
  if (sharedPocket || state.quick === "pocket") {
    const codes = sharedPocket
      ? sharedPocket.filter((code) => ALL.some((c) => c.code === code)) : pocketList();
    url = pocketShareUrl(codes); text = pocketShareText(codes); type = "pocket";
  } else if (state.q && !state.items.size && !state.excludes.size && !state.price
      && !state.period && !state.channel && !state.day && !state.quick && !state.beverageSwap && state.sort === "featured") {
    url = shareUrl({ q: state.q }, "search");
    text = `肯德基優惠券搜尋「${state.q}」共 ${n} 張（KDGG 肯德雞雞）\n${url}`; type = "search";
  } else {
    const snap = snapshotState();
    url = filterShareUrl(snap);
    text = `${filterShareTitle(snap, n)}\n${url}`; type = snap.beverageSwap ? "beverage_swap" : "filter";
  }
  trackShare(type, { count: n });
  const orig = btn.dataset.label || btn.textContent;
  if (navigator.share) {
    try { await navigator.share({ title: text.split("\n")[0], text, url });
      btn.textContent = "已分享 ✓"; setTimeout(() => { btn.textContent = orig; }, 2000); return;
    } catch (e) { if (e && e.name === "AbortError") return; }
  }
  const ok = await copyShare(text, url);
  btn.textContent = ok ? "已複製分享連結 ✓" : "請手動複製網址";
  setTimeout(() => { btn.textContent = orig; }, 2000);
}
function renderPocketShareBar() {
  let bar = document.getElementById("pocketShareBar");
  if (!bar) {
    bar = document.createElement("div"); bar.id = "pocketShareBar"; bar.className = "pocket-share-bar";
    const row = $("#resultRow");
    if (row && row.parentNode) row.parentNode.insertBefore(bar, row);
  }
  if (!bar) return;
  bar.hidden = state.quick !== "pocket";
  if (bar.hidden) return;
  const n = pocketList().length;
  bar.innerHTML = "";
  // v134 P0：醒目口袋模式橫幅＋一鍵退出，避免下滑後以為網站卡住
  const banner = document.createElement("div");
  banner.className = "pocket-mode-banner"; banner.setAttribute("role", "status");
  const label = document.createElement("span");
  label.textContent = `目前只看：⭐ 我的口袋名單（${n} 張）`;
  const exit = document.createElement("button");
  exit.type = "button"; exit.className = "pocket-exit-btn";
  exit.textContent = "改看全部優惠券";
  exit.onclick = () => { state.quick = null; state.shown = PAGE; render(); };
  banner.append(label, exit);
  bar.append(banner);
  const b = document.createElement("button"); b.type = "button"; b.className = "pocket-share-btn";
  b.textContent = n ? `📤 分享口袋名單（${n} 張）` : "📤 分享口袋名單（先收藏幾張券）";
  b.disabled = !n;
  b.onclick = async () => {
    const codes = pocketList();
    const ok = await copyShare(pocketShareText(codes), pocketShareUrl(codes));
    trackShare("pocket", { count: n });
    if (typeof gtag === "function") gtag("event", "pocket_share_click", { site: location.hostname, count: n });
    b.textContent = ok ? "✅ 已複製，貼給朋友吧" : "請手動複製網址";
    setTimeout(() => { b.textContent = `📤 分享口袋名單（${pocketList().length} 張）`; }, 2000);
  };
  const hint = document.createElement("small"); hint.textContent = "一鍵複製代碼＋價格摘要";
  bar.append(b, hint);
}

function card(c) {
  const el = document.createElement("article");
  el.className = "card" + (c.featured ? " featured" : "");
  const periodTag = c.mealPeriods.length > 1 ? "全天候"
    : c.mealPeriods[0] === "breakfast" ? "早餐" : "正餐";
  const channelTag = c.channels.length > 1 ? "自取・外送"
    : c.channels[0] === "delivery" ? "外送" : "自取";
  const cpR = (state.quick === "king" && CP_MAP && CP_MAP.has(c.code)) ? CP_MAP.get(c.code) : null;
  const cpU = cpR ? cpUnit(cpR) : "";
  const orig = displayOriginalPrice(c);
  el.innerHTML = `
    <div class="price-row price-first">
      ${c.price != null ? `<span class="price">${money(c.price)}</span>` : `<span class="price-varies">價格依所選商品而定</span>`}
      ${orig ? `<span class="orig">原價 ${money(orig)}</span>` : ""}
      ${orig ? `<span class="discount">現省 ${money(orig - c.price)}・約省 ${Math.round((1 - c.price / orig) * 100)}%</span>` : ""}
      <button class="pocket-btn" type="button" aria-label="加入我的口袋名單">☆</button>
    </div>
    ${c.endDate ? `<div class="dates-row">📅 至 ${c.endDate}${c.endDate === TODAY_TPE ? `<span class="today-badge">🔥 今日到期</span>` : ""}</div>` : `<div class="dates-row muted">📅 效期未提供（以官網為準）</div>`}
    <div class="card-name"></div>
    <p class="items"></p>
    ${cpR?`<div class="cp-unit">👑 ${cpR.label}${cpU?" ・ "+cpU:""}</div>`:""}
    <div class="tags"><span class="tag">${periodTag}</span><span class="tag">${channelTag}</span>${DRINK_CHOICE_RE.test(c.items||"")?`<span class="tag">🥤 飲品任選</span>`:""}${swapInfo(c)?`<span class="tag">🔄 ${swapInfo(c).beverage_option_type==="swap_free"?"飲料免費更換":"飲料加價更換"}</span>`:""}${restrictionTags(c).map((t) => `<span class="tag warn">${t}</span>`).join("")}</div>
    ${swapInfo(c)?`<p class="items swap-detail"></p>`:""}
    <p class="card-meta"></p>
    <div class="code-row"><button class="code" type="button" title="點一下複製代碼">${c.code}</button></div>
    ${c._altCodes && c._altCodes.length ? `<div class="alt-codes">同內容備用代碼：${c._altCodes.map((code) => `<button type="button" data-alt-code="${code}">${code}</button>`).join("")}</div>` : ""}
    <button class="order-btn${isStoreOnly(c) ? " store" : ""}">${isStoreOnly(c) ? "複製代碼・門市出示" : "複製代碼，前往肯德基官網點餐（分潤連結）↗"}</button>
    <div class="card-actions">
      <button class="share-btn" type="button">🔗 分享這張券</button>
      <button class="report-btn" type="button">優惠碼不能用？點此回報</button>
    </div>`;
  el.querySelector(".card-name").textContent = c.name || c.code; el.querySelector(".card-name").title = c.name || c.code;
  el.querySelector(".items").textContent = c.items;
  // 限制條件/逐碼來源/資料日期（v140 P0；資料日期非逐碼查證日）：只寫有依據的限制，無來源明示未確認
  const metaEl = el.querySelector(".card-meta");
  const restr = (Array.isArray(c.restrictions) && c.restrictions.length) ? c.restrictions : restrictionTags(c);
  metaEl.textContent = "限制條件：" + (restr.length ? restr.join("、") + "；其餘會員／支付／名額／門市條件公開資料未確認" : "公開資料未確認（會員／支付／名額／門市以官網結帳為準）")
    + "｜來源：肯德基官網系統資料・資料日期 " + (c.checkedAt || META_ISO || "未提供")
    + "；官方逐碼券面未公開查核，以官網結帳為準 ";
  const srcA = document.createElement("a");
  srcA.href = c.sourceUrl || "https://www.kfcclub.com.tw/coupon";
  srcA.target = "_blank"; srcA.rel = "noopener"; srcA.textContent = "肯德基官方優惠券頁 ↗";
  metaEl.append(srcA);
  const swapEl = el.querySelector(".swap-detail");
  if (swapEl && swapInfo(c)) {
    const i = swapInfo(c);
    const fee = i.beverage_option_type === "swap_free" ? "免費更換"
      : `加價 ${i.beverage_surcharge != null ? money(i.beverage_surcharge) : "以官網為準"}`;
    swapEl.textContent = `🔄 飲料可換：${i.beverage_original || "原飲料"} → ${(i.beverage_replacements || []).join("、")}（${fee}）`
      + `${i.limits ? "・" + i.limits : ""}・查證 ${i.beverage_checked_at || ""}，以官網結帳為準`;
    if (i.beverage_source_url) {
      const a = document.createElement("a");
      a.href = i.beverage_source_url; a.target = "_blank"; a.rel = "noopener";
      a.textContent = "來源";
      a.onclick = () => { if (typeof gtag === "function")
        gtag("event", "beverage_swap_detail_open", { site: SITE_KEY, code: c.code }); };
      swapEl.append(" ", a);
    }
  }
  const pocketBtn = el.querySelector(".pocket-btn");
  const syncPocket = () => { const on = pocketHas(c.code); pocketBtn.textContent = on ? "★" : "☆"; pocketBtn.classList.toggle("on", on); pocketBtn.setAttribute("aria-label", on ? "從我的口袋名單移除" : "加入我的口袋名單"); };
  syncPocket();
  pocketBtn.onclick = () => { pocketToggle(c.code); if (state.quick === "pocket") render(); else { syncPocket(); renderQuick(); } };
  const codeEl = el.querySelector(".code");
  const copyCodeOnly = async () => {
    const ok = await copyText(c.code);
    codeEl.textContent = ok ? "已複製 " + c.code : c.code;
    setTimeout(() => { codeEl.textContent = c.code; }, 1400);
  };
  codeEl.onclick = copyCodeOnly;
  codeEl.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); copyCodeOnly(); } };
  el.querySelectorAll("[data-alt-code]").forEach((b) => b.onclick = async () => {
    b.textContent = (await copyText(b.dataset.altCode)) ? "已複製 " + b.dataset.altCode : b.dataset.altCode;
  });
  el.querySelector(".report-btn").onclick = () => openReport("KDGG", c);
  const shareBtn = el.querySelector(".share-btn");
  shareBtn.onclick = async () => {
    const priceText = c.price != null ? money(c.price) : "價格依所選商品而定";
    const _orig = displayOriginalPrice(c);
    const saveText = _orig ? `現省 ${money(_orig - c.price)}（原價 ${money(_orig)}）・` : "";
    const url = shareUrl({ q: c.code }, "coupon_" + c.code);
    const expiryText = c.endDate ? `效期至 ${c.endDate}` : "效期未提供（以官網為準）";
    const text = [`${saveText}${priceText}・代碼 ${c.code}・${expiryText}`, c.name || c.code, url].join("\n");
    const ok = await copyShare(text, url);
    trackShare("coupon", { code: c.code });
    if (typeof gtag === "function")
      gtag("event", "share_coupon_click", { code: c.code, site: location.hostname });
    shareBtn.textContent = ok ? "已複製分享文字 ✓" : "請手動複製網址";
    shareBtn.classList.toggle("done", ok);
    setTimeout(() => { shareBtn.textContent = "🔗 分享這張券"; shareBtn.classList.remove("done"); }, 1800);
  };
  const orderBtn = el.querySelector(".order-btn");
  orderBtn.onclick = async () => {
    const storeOnly = isStoreOnly(c);
    const ok = await copyText(c.code);
    if (ok) {
      orderBtn.innerHTML = storeOnly
        ? "代碼已複製，到門市出示 ✓<small>已複製 " + c.code + "，這張限門市現場使用</small>"
        : "代碼已複製，貼上即可 ✓<small>已複製 " + c.code + "，在官網優惠券頁貼上輸入</small>";
      orderBtn.classList.add("done");
    }
    if (!storeOnly) window.open("/go/kfc", "_blank", "noopener");
  };
  return el;
}


function openReport(site,c){
  const key="report_cooldown_"+site+"_"+c.code;
  const last=+localStorage.getItem(key)||0;
  if(Date.now()-last<86400000){alert("這張券今天已回報過，謝謝你，站長會檢查。");return;}
  const reasons=["不能用","價格錯","過期","其他"];
  const box=document.createElement("div");box.className="report-modal";
  box.innerHTML=`<div class="report-card" role="dialog" aria-modal="true" aria-label="回報優惠碼問題"><h3>回報 ${c.code}</h3><p>選一個原因送出，不用登入、不用填個資。</p><div class="report-reasons">${reasons.map(r=>`<button type="button" data-r="${r}">${r}</button>`).join("")}</div><input type="text" class="report-hp" tabindex="-1" autocomplete="off" aria-hidden="true"><button type="button" class="report-close">取消</button><p class="report-status"></p></div>`;
  document.body.append(box);
  const closeReport=()=>{document.removeEventListener("keydown",onReportKey);box.remove();};
  const onReportKey=e=>{if(e.key==="Escape")closeReport();};
  document.addEventListener("keydown",onReportKey);
  box.querySelector(".report-close").onclick=closeReport;
  box.querySelector(".report-close").focus();
  box.onclick=e=>{if(e.target===box)closeReport();};
  box.querySelectorAll("[data-r]").forEach(b=>b.onclick=async()=>{
    if(box.querySelector(".report-hp").value)return;
    const status=box.querySelector(".report-status");status.textContent="送出中…";
    box.querySelectorAll("button").forEach(x=>x.disabled=true);
    try{
      const res=await fetch("https://formsubmit.co/ajax/huang-muse-9741@muse.ai",{method:"POST",headers:{"Content-Type":"application/json",Accept:"application/json"},body:JSON.stringify({_subject:`【${site}回報】代碼 ${c.code} ${b.dataset.r}`,site,code:c.code,reason:b.dataset.r,name:c.name||"",price:c.price??"",endDate:c.endDate||"",page:location.href,_captcha:"false",_template:"table"})});
      const data=await res.json().catch(()=>({}));
      if(!res.ok||String(data.success)==="false")throw new Error(data.message||res.status);
      localStorage.setItem(key,String(Date.now()));
      status.textContent="已送出，謝謝回報，站長會檢查。";
      setTimeout(closeReport,1600);
    }catch(err){
      status.textContent="送出失敗，請稍後再試，或記下代碼 "+c.code+" 告訴站長。";
      box.querySelectorAll("button").forEach(x=>x.disabled=false);
    }
  });
}


function activeFilterLabels() {
  const out = [];
  for (const name of state.items) out.push({ label: "想吃：" + name, clear: () => state.items.delete(name) });
  for (const name of state.excludes) out.push({ label: "不要：" + name, clear: () => state.excludes.delete(name) });
  if (state.price) out.push({ label: "價格 NT$" + state.price[0] + (state.price[1] > 900 ? " 以上" : "-" + state.price[1]), clear: () => state.price = null });
  if (state.period) out.push({ label: state.period === "breakfast" ? "早餐" : "正餐", clear: () => state.period = null });
  if (state.channel) out.push({ label: state.channel === "delivery" ? "外送" : "自取", clear: () => state.channel = null });
  if (state.day) out.push({ label: state.day === "holiday" ? "假日可用" : "平日可用", clear: () => state.day = null });
  if (state.beverageSwap) out.push({ label: SWAP_LABEL[state.beverageSwap], clear: () => state.beverageSwap = null });
  if (state.quick) { const q = QUICK.find((x) => x.id === state.quick); out.push({ label: q ? q.label.replace(/^[^\u4e00-\u9fffA-Za-z0-9]+/, "") : "快速組合", clear: () => state.quick = null }); }
  return out;
}
function clearSearchOnly() {
  state.q = ""; state.shown = PAGE;
  const input = $("#searchInput"); if (input) input.value = "";
  render();
}
function clearAllFilters() {
  sharedPocket = null; landingInvalid = false;
  Object.assign(state, { q: "", price: null, period: null, channel: null, day: null, sort: "featured", quick: null, beverageSwap: null, shown: PAGE });
  history.replaceState(null, "", location.pathname);
  state.items.clear(); state.excludes.clear();
  const input = $("#searchInput"); if (input) input.value = "";
  render();
}
// 分享落地提示：失效連結／代碼已下架／朋友的口袋名單，都給回首頁入口
function couponGone() {
  return Boolean(ALL.length && state.q && /^[A-Za-z0-9]{4,8}$/.test(state.q) && /\d/.test(state.q)
    && !ALL.some((c) => c.code.toLowerCase() === state.q.toLowerCase())
    && !ALL.some((c) => matchSearch(c, state.q)));
}
function renderLandingBanner() {
  let banner = document.getElementById("landingBanner");
  if (!banner) {
    banner = document.createElement("div");
    banner.id = "landingBanner"; banner.className = "landing-banner"; banner.setAttribute("role", "status");
    const row = $("#resultRow");
    if (row && row.parentNode) row.parentNode.insertBefore(banner, row);
  }
  if (!banner) return;
  banner.innerHTML = "";
  const addBtn = (label, onClick, primary) => {
    const b = document.createElement("button"); b.type = "button";
    b.className = "landing-btn" + (primary ? " primary" : ""); b.textContent = label; b.onclick = onClick;
    banner.append(b); return b;
  };
  const msg = document.createElement("p");
  if (landingInvalid) {
    msg.textContent = "這個分享連結已失效，或內容已下架。先看目前全部優惠券吧。";
    banner.append(msg);
    addBtn("回首頁看全部優惠券", clearAllFilters, true);
  } else if (sharedPocket && ALL.length) {
    const found = sharedPocket.filter((code) => ALL.some((c) => c.code === code));
    const missing = sharedPocket.length - found.length;
    msg.textContent = found.length
      ? `⭐ 朋友分享的口袋名單：共 ${found.length} 張${missing ? `（另有 ${missing} 張已過期或下架，不在最新清單中）` : ""}`
      : "朋友分享的優惠券都已過期或下架，不在最新清單中。先看目前全部優惠券吧。";
    banner.append(msg);
    if (found.length) {
      const add = addBtn("⭐ 加入我的口袋名單", () => {
        pocketSave([...new Set([...found, ...pocketList()])].slice(0, 20));
        add.textContent = "已加入我的口袋名單 ✓"; add.disabled = true;
        renderQuick();
      }, true);
    }
    addBtn("回首頁看全部優惠券", clearAllFilters, !found.length);
  } else if (couponGone()) {
    msg.textContent = `代碼 ${state.q} 已下架或已過期，不在最新清單中。`;
    banner.append(msg);
    addBtn("回首頁看全部優惠券", clearAllFilters, true);
  } else {
    banner.hidden = true; return;
  }
  banner.hidden = false;
}
let META_ISO = "";
function updateDataDateAlert() {
  const el = $("#dataDateAlert"); if (!el) return;
  if (!META_ISO || META_ISO === TODAY_TPE) { el.hidden = true; el.textContent = ""; return; }
  const [, m, d] = META_ISO.split("-").map(Number);
  el.textContent = `⚠️ 資料更新於 ${m}/${d}，不是今天的資料；優惠可能已變動，點餐前請以官網為準。`;
  el.hidden = false;
}
// 首屏價值：CP之王精選前 3 張緊湊預覽（價格/效期直接用券資料，不另估）；
function renderCpPreview(hasFilter) {
  const box = $("#cpPreview"); if (!box) return;
  if (!ALL.length || hasFilter || sharedPocket || landingInvalid) { box.hidden = true; box.innerHTML = ""; return; }
  if (!CP_MAP) CP_MAP = cpRank();
  const top = [...CP_MAP.values()]
    .filter((r) => !r.c.endDate || r.c.endDate >= TODAY_TPE)
    .sort((a, b) => a.ord - b.ord).slice(0, 3);
  if (!top.length) { box.hidden = true; box.innerHTML = ""; return; }
  box.innerHTML = "";
  const head = document.createElement("div"); head.className = "cp-preview-head";
  const title = document.createElement("h2"); title.textContent = "👑 今天最划算・CP之王前 3 張";
  const all = document.createElement("button"); all.type = "button"; all.className = "cp-preview-all";
  all.textContent = "看全部 CP之王 →";
  all.onclick = () => { sharedPocket = null; landingInvalid = false; state.quick = "king"; state.shown = PAGE; render(); scrollToResults(); };
  head.append(title, all); box.append(head);
  for (const r of top) {
    const c = r.c;
    const row = document.createElement("button"); row.type = "button"; row.className = "cp-row";
    const price = document.createElement("span"); price.className = "cp-price";
    price.textContent = c.price != null ? money(c.price) : "價格依所選商品而定";
    const main = document.createElement("span"); main.className = "cp-main";
    const line1 = document.createElement("span"); line1.className = "cp-line1";
    line1.textContent = `${r.label}・代碼 ${c.code}${c.endDate ? "・至 " + c.endDate : "・效期未提供"}`;
    const line2 = document.createElement("span"); line2.className = "cp-line2";
    line2.textContent = cleanItems(c) || c.name || c.code;
    main.append(line1, line2);
    const go = document.createElement("span"); go.className = "cp-go"; go.textContent = "看這張 ›";
    row.append(price, main, go);
    row.setAttribute("aria-label", `看 ${r.label} 代碼 ${c.code}，${price.textContent}`);
    row.onclick = () => {
      sharedPocket = null; landingInvalid = false;
      state.q = c.code; state.shown = PAGE;
      const input = $("#searchInput"); if (input) input.value = c.code;
      render(); scrollToResults();
    };
    box.append(row);
  }
  box.hidden = false;
}
function render() {
  renderChips();
  renderPocketShareBar();
  renderLandingBanner();
  const { list, before } = filtered();
  $("#dedupeInfo").textContent = state.dedupe && before !== list.length
    ? `（${before} → ${list.length} 張）` : "";
  $("#resultCount").textContent = sharedPocket
    ? `朋友分享的口袋名單・共 ${list.length} 張` : `共找到 ${list.length} 張優惠券`;
  if (ALL.length && META_DATE) $("#metaInfo").textContent = `${state.dedupe ? "去重後" : "共"} ${countOf(ALL)} 張優惠券・更新於 ${META_DATE}（每日約 00:00 自動更新）`;
  const active = state.q || state.items.size || state.excludes.size || state.price || state.period || state.channel || state.day || state.quick || state.beverageSwap;
  renderCpPreview(Boolean(active));
  updateSharePreviewMeta();
  const clear = $("#clearAll");
  clear.hidden = !active;
  clear.textContent = "清除全部篩選" + (active ? `（${[state.q ? 1 : 0, state.items.size, state.excludes.size,
    state.price ? 1 : 0, state.period ? 1 : 0, state.channel ? 1 : 0, state.day ? 1 : 0, state.quick ? 1 : 0, state.beverageSwap ? 1 : 0].reduce((a, b) => a + b, 0)}）` : "");
  const bar = $("#searchResultBar");
  if (bar) {
    bar.hidden = !((active || sharedPocket) && list.length > 0);
    const bt = $("#searchResultText");
    if (bt) bt.textContent = sharedPocket
      ? `朋友分享的口袋名單 ${list.length} 張` : `符合 ${list.length} 張優惠券`;
  }
  const box = $("#cards"); box.innerHTML = "";
  for (const c of list.slice(0, state.shown)) box.append(card(c));
  if (state.quick === "pocket") {
    const expired = pocketList().filter((code) => !ALL.some((c) => c.code === code));
    for (const code of expired) {
      const el = document.createElement("article"); el.className = "card expired";
      el.innerHTML = `<div class="card-name">已過期代碼 ${code}</div><p class="items">這張券已不在最新清單中。</p>`;
      box.append(el);
    }
    if (expired.length) {
      const btn = document.createElement("button"); btn.type = "button"; btn.className = "order-btn";
      btn.textContent = "清除已過期（" + expired.length + " 張）";
      btn.onclick = () => { pocketSave(pocketList().filter((code) => ALL.some((c) => c.code === code))); render(); };
      box.append(btn);
    }
  }
  $("#loadMore").hidden = !list.length || list.length <= state.shown;
  const emptyEl = $("#emptyMsg");
  const pocketExpiredOnly = state.quick === "pocket" && pocketList().length > 0
    && pocketList().every((code) => !ALL.some((c) => c.code === code))
    && !state.q && !state.items.size && !state.excludes.size && !state.price && !state.period && !state.channel && !state.day;
  emptyEl.hidden = list.length > 0 || pocketExpiredOnly || couponGone()
    || landingInvalid || Boolean(sharedPocket);
  // v134 P0：0 張時隱藏浮動鈕（回到上方／直接看優惠券），不遮空狀態按鈕
  document.body.classList.toggle("empty-results", ALL.length > 0 && list.length === 0);
  if (!list.length) document.getElementById("backTop")?.classList.remove("show");
  if (!list.length && !pocketExpiredOnly && !couponGone() && !landingInvalid && !sharedPocket) {
    emptyEl.innerHTML = "";
    const msg = document.createElement("div");
    const pocketEmpty = state.quick === "pocket" && pocketList().length === 0;
    const conds = activeFilterLabels();
    msg.textContent = pocketEmpty
      ? "口袋名單還是空的，點券卡右上角的 ☆ 就能收藏，下次打開直接看。"
      : state.beverageSwap
      ? "目前沒有符合條件且已核實的飲料換購券（依目前全部條件交集篩選）。這不代表沒有此類優惠，只是未核實的券不會列為可換；飲品任選（套餐內選飲料）不等於飲料可換。查到官方證據後會列在這裡。"
      : state.q
      ? `找不到符合『${state.q}』的優惠券。`
      : "目前 0 張，條件可能太嚴格。";
    emptyEl.append(msg);
    if (!pocketEmpty && conds.length) {
      const condBox = document.createElement("div"); condBox.className = "empty-cond";
      const hint = document.createElement("span"); hint.textContent = "目前已選條件（點 × 逐項取消）：";
      condBox.append(hint);
      for (const cond of conds) {
        const b = document.createElement("button"); b.type = "button";
        b.textContent = cond.label + " ×";
        b.setAttribute("aria-label", "取消條件 " + cond.label);
        b.onclick = () => { cond.clear(); state.shown = PAGE; render(); };
        condBox.append(b);
      }
      emptyEl.append(condBox);
    }
    if (!pocketEmpty) {
      const actions = document.createElement("div"); actions.className = "empty-actions";
      if (state.q) {
        const b = document.createElement("button"); b.type = "button";
        b.textContent = "清除搜尋";
        b.onclick = clearSearchOnly;
        actions.append(b);
      }
      if (conds.length || state.q) {
        const b = document.createElement("button"); b.type = "button";
        b.textContent = "清除全部篩選";
        b.onclick = clearAllFilters;
        actions.append(b);
      }
      if (state.beverageSwap) {
        const vc = document.createElement("button"); vc.type = "button";
        vc.textContent = "🥤 查看飲品任選";
        vc.onclick = () => { state.beverageSwap = null;
          const k = Object.keys(itemRe).find((x) => x.includes("飲品任選"));
          if (k) state.items.add(k); state.shown = PAGE; render(); scrollToResults(); };
        actions.append(vc);
      }
      if (conds.length || state.q) {
        const sh = document.createElement("button"); sh.type = "button";
        sh.textContent = "🔗 分享此篩選"; sh.dataset.label = "🔗 分享此篩選";
        sh.setAttribute("aria-label", "分享目前篩選結果連結，不用先儲存");
        sh.onclick = () => shareCurrentResults(sh);
        actions.append(sh);
      }
      const relax = document.createElement("button"); relax.type = "button";
      relax.textContent = "放寬條件再找"; relax.onclick = relaxFilters;
      actions.append(relax);
      const home = document.createElement("button"); home.type = "button";
      home.textContent = "回首頁看全部"; home.onclick = clearAllFilters;
      actions.append(home);
      emptyEl.append(actions);
      if (state.q && conds.length) {
        const note = document.createElement("p"); note.className = "empty-note";
        note.textContent = "「清除搜尋」只清關鍵字、保留篩選；「清除全部篩選」會清掉關鍵字與全部已選條件。";
        emptyEl.append(note);
      }
    }
  }
  persistLastFilter();
}


async function init() {
  wireCommonControls(); restoreInitialFilter();
  // 黏底「直接看優惠券」顯示與否只由 wireCommonControls 判斷（過濾重複列還看得到時先收起，避免遮住快速組合）；不要再用第二套判斷互相覆蓋。
  $("#searchInput").addEventListener("input", (e) => {
    sharedPocket = null; landingInvalid = false;
    state.q = e.target.value.trim(); state.shown = PAGE; render();
  });
  $("#dedupeToggle").addEventListener("change", (e) => {
    state.dedupe = e.target.checked; state.shown = PAGE; render();
  });
  $("#clearAll").onclick = clearAllFilters;
  const viewBtn = $("#viewResults");
  if (viewBtn) viewBtn.onclick = scrollToResults;
  $("#loadMore").onclick = () => { state.shown += PAGE; render(); };
  try {
    try {
      const br = await fetch("data/beverage-options.json", { cache: "no-cache" });
      const bd = await br.json();
      BEVERAGE_SWAP_VERIFIED = Object.fromEntries((bd.swapVerified || [])
        .filter((x) => x && x.code && x.beverage_confidence === "verified"
          && ["swap_free", "swap_paid"].includes(x.beverage_option_type)
          && x.beverage_source_url && x.beverage_checked_at)
        .map((x) => [String(x.code), x]));
    } catch { BEVERAGE_SWAP_VERIFIED = {}; }
    const res = await fetch("data/coupons.json",{cache:"no-cache"});
    const data = await res.json();
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" });
    const ITEM_FIX = { "16191": "原味脆雞堡(小)+1顆原味蛋撻+香酥脆薯(小)+無糖綠茶(小)" };
    ALL = [...MANUAL.filter((c) => c.endDate >= today), ...(data.coupons || []).filter((c) => (!c.endDate || c.endDate >= today) && (!c.startDate || c.startDate <= today))] // 過期/未開始不進可用清單（v140 P0）.map((c) => ({ ...c, items: cleanItems(c) || ITEM_FIX[c.code] || c.items })).map(annotateCounts);
    markOriginalPriceConflicts(ALL);
    META_ISO = new Date(data.updatedAt).toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" });
    const [my, mm, md] = META_ISO.split("-").map(Number);
    META_DATE = `${my}/${mm}/${md}`;
    updateDataDateAlert();
    $("#metaInfo").textContent = `去重後 ${deduped(ALL).length} 張優惠券・更新於 ${META_DATE}（每日約 00:00 自動更新）`;
    // v131 SEO P0：資料載入成功才移除 worker 注入的初始 HTML 摘要，改由卡片渲染，避免重複；
    // 載入失敗（catch）保留摘要，訪客仍可讀首批優惠。
    document.getElementById("ssrSummary")?.remove();
  } catch {
    $("#metaInfo").textContent = "資料載入失敗，請重新整理";
  }
  render();
  window.dispatchEvent(new Event("resize"));
  if (landingFromShare) {
    // 分享連結打開直接看對應結果，不用再自己往下滑找
    const hit = state.q && ALL.find((c) => c.code.toLowerCase() === state.q.toLowerCase());
    if (hit) document.title = `代碼 ${hit.code}${hit.price != null ? " " + money(hit.price) : ""}｜KDGG 肯德雞雞`;
    scrollToResults();
  }
}
init();
