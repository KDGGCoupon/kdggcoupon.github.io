"use strict";
const $ = (s) => document.querySelector(s);

const PROMOS = [
  { text: "透過 ShopBack 在肯德基購物最高 2% 現金回饋，用我的連結註冊再拿 NT$50 獎勵（推薦連結）",
    url: "https://app.shopback.com/LSrhtH7f88b" },
  { text: "新朋友限定大禮包！註冊 PK 雙饗卡 APP 輸入推薦碼 0XW2PD，領肯德基＋必勝客優惠券結帳現折（推薦連結）",
    url: "https://pkcardtw.app.link?%24identity_id=1608322900493404806&Channel=member&Feature=invite&Campaign=app_invite_experiment&Type=0&Duration=0&source=android&data=eyIkY2Fub25pY2FsX2lkZW50aWZpZXIiOiJpbnZpdGVcLzBYVzJQRCIsIiRwdWJsaWNseV9pbmRleGFibGUiOiJ0cnVlIiwicmVmZXJyYWxVc2VyTmFtZSI6IiIsInJlZmVycmFsQ29kZSI6IjBYVzJQRCIsImludml0ZSI6InRydWUifQ%3D%3D&openExternalBrowser=1" },
];

// 品項關鍵字（比對餐點內容+名稱；蛋塔/蛋撻兩種寫法都算）
const ITEMS = [
  ["蛋撻", /蛋[撻塔]/], ["咔啦脆雞", /咔啦脆雞/], ["炸雞", /炸雞|脆雞/], ["青花椒炸雞", /青花椒/],
  ["雞塊", /雞塊/], ["小薯", /脆薯\(小\)|小薯/], ["中薯", /脆薯\(中\)|中薯/],
  ["大薯", /脆薯\(大\)|大薯/], ["漢堡", /堡/], ["卡啦雞腿堡", /卡啦雞腿堡|咔啦雞腿堡/],
  ["花生熔岩雞腿堡", /花生熔岩/], ["青花椒雞腿堡", /青花椒.*堡/], ["脆雞堡", /脆雞堡/],
  ["紐奧良烤雞腿堡", /紐奧良/], ["紙包雞", /紙包雞/], ["雞翅", /雞翅/],
  ["雞米花", /雞米花/], ["地瓜球", /地瓜球|QQ球/], ["小濃湯", /濃湯/],
  ["雞汁風味飯", /雞汁.*飯|風味飯/], ["小飲", /\(小\)|小杯/], ["中飲", /\(中\)|中杯/],
];
const EXCLUDES = ["蛋撻", "小薯", "雞塊", "炸雞", "小飲", "中飲", "地瓜球", "小濃湯"];
const PRICES = [["全部價格", null], ["$0-100", [0, 100]], ["$101-200", [101, 200]], ["$200 以上", [201, 1e9]]];
const PERIODS = [["全部時段", null], ["早餐", "breakfast"], ["正餐（午餐・晚餐）", "regular"]];
const CHANNELS = [["全部通路", null], ["自取", "pickup"], ["外送", "delivery"]];
const SORTS = [["金額低→高", "price"], ["折扣%排行", "discountPct"], ["即將到期", "expiry"], ["最新上架", "newest"]];
const PAGE = 60;
// 手動置頂的特殊活動（英文字母代碼掃描抓不到的，如買一送一）；到期自動消失
const MANUAL = [
  { code: "FA264", name: "🔥 末日漢堡買1送1（限時3天）", items: "末日漢堡x2（黑色麵包＋咔啦雞腿排）",
    price: 115, originalPrice: 230, discount: 5.0, mealPeriods: ["regular"],
    channels: ["pickup", "delivery"], startDate: "2026-12-28", endDate: "2026-12-30", featured: true },
];

const state = { q: "", items: new Set(), excludes: new Set(), price: null,
                period: null, channel: null, sort: "price", dedupe: true, shown: PAGE,
                combo: [], comboActive: false, comboMode: "exact" };
let ALL = [];

const hay = (c) => (c.name + " " + c.items).replace(/蛋塔/g, "蛋撻");
const itemRe = Object.fromEntries(ITEMS);

function dedupeKey(c) {
  return (c.items.replace(/[\s　]/g, "").replace(/蛋塔/g, "蛋撻") + "|" + c.price);
}
function deduped(list) {
  const seen = new Map();
  for (const c of list) {
    const k = dedupeKey(c);
    const prev = seen.get(k);
    if (!prev || (c.endDate || "") > (prev.endDate || "")) seen.set(k, c);
  }
  return [...seen.values()];
}

// ===== 下拉組合篩選（類別 → 品項 → 份數；摺疊區塊，點開才啟用）=====
const COMBO_CATALOG = {
 "漢堡類":[
  ["全部漢堡",null,"個"],["咔啦雞腿堡",/咔啦雞腿堡/g,"個"],["花生熔岩咔啦雞腿堡",/花生熔岩咔啦雞腿堡/g,"個"],
  ["青花椒咔啦雞腿堡",/青花椒(?:香麻)?咔啦雞腿堡|青花椒雞腿堡/g,"個"],["雙層咔啦雞腿堡",/雙層咔啦雞腿堡/g,"個"],
  ["原味脆雞堡",/原味脆雞堡/g,"個"],["花生脆雞堡",/花生脆雞堡/g,"個"],["末日漢堡",/末日漢堡/g,"個"]],
 "炸雞類":[
  ["全部炸雞類",null,"塊"],["咔啦脆雞",/咔啦脆雞/g,"塊"],["青花椒脆雞",/青花椒(?:香麻|咔啦)脆雞/g,"塊"],
  ["爆脆無骨雞腿霸",/爆脆無骨雞腿霸/g,"條"],["義式香草紙包雞",/香草紙包雞/g,"份"],["炸雞（未標口味・桶）",/(?<!脆)雞\(桶\)/g,"塊"]],
 "蛋撻類":[["全部蛋撻",null,"顆"],["原味蛋撻",/原味蛋撻|蛋撻/g,"顆"]],
 "點心類":[
  ["全部點心",null,"份"],["上校雞塊",/上校雞塊/g,"塊"],["雙色轉轉QQ球",/雙色轉轉QQ球/g,"顆"],
  ["香酥脆薯",/香酥脆薯/g,"份"],["薯餅",/薯餅/g,"份"],["魚圈圈",/[鱈]?魚圈圈/g,"份"]],
 "飯類":[["全部飯類",null,"份"],["雞汁風味飯",/雞汁風味飯/g,"份"],["蒜香白醬脆雞飯",/蒜香白醬脆雞飯/g,"份"],["青花椒醬脆雞飯",/青花椒醬脆雞飯/g,"份"]]
};
// 特定品項優先比對，避免「花生熔岩咔啦雞腿堡」同時被算成咔啦雞腿堡
const COMBO_ORDER=["花生熔岩咔啦雞腿堡","青花椒咔啦雞腿堡","雙層咔啦雞腿堡","咔啦雞腿堡","原味脆雞堡","花生脆雞堡","末日漢堡",
"青花椒脆雞","咔啦脆雞","爆脆無骨雞腿霸","義式香草紙包雞","炸雞（未標口味・桶）","原味蛋撻",
"上校雞塊","雙色轉轉QQ球","香酥脆薯","薯餅","魚圈圈","雞汁風味飯","蒜香白醬脆雞飯","青花椒醬脆雞飯"];
const COMBO_DEF={}; for(const cat in COMBO_CATALOG) for(const [n,re,u] of COMBO_CATALOG[cat]) if(re) COMBO_DEF[n]={cat,re,unit:u};

function parseComboCounts(items){
  let s=(" "+items).split("*")[0].replace(/蛋塔/g,"蛋撻").replace(/卡啦/g,"咔啦");
  const counts={}, used=[];
  for(const name of COMBO_ORDER){
    const {re}=COMBO_DEF[name]; re.lastIndex=0; let m;
    while((m=re.exec(s))){
      const a=m.index,b=a+m[0].length;
      if(used.some(([x,y])=>a<y&&b>x)) continue;
      used.push([a,b]);
      const pre=s.slice(Math.max(0,a-9),a), post=s.slice(b,b+12);
      const pm=pre.match(/(\d+)\s*(塊|個|顆|份|盒|條|杯)?\s*$/);
      let qty=pm?parseInt(pm[1]):1;
      let mm;
      if(mm=post.match(/^(?:禮盒)?\((\d+)入\)/)) qty=qty*parseInt(mm[1]);
      else if(name==="原味蛋撻"&&/^禮盒/.test(post)) qty=qty*6;
      else if(mm=post.match(/^分享盒\((\d+)塊\)/)) qty=parseInt(mm[1]);
      else if(mm=post.match(/^(\d+)塊x(\d+)/)) qty=parseInt(mm[1])*parseInt(mm[2]);
      else if(mm=post.match(/^x(\d+)/)) qty=(pm?qty:1)*parseInt(mm[1]);
      counts[name]=(counts[name]||0)+qty;
    }
  }
  return counts;
}
function comboCounts(c){ if(!c._comboCounts) c._comboCounts=parseComboCounts(c.items); return c._comboCounts; }
function comboCatTotal(c,cat){let t=0;const counts=comboCounts(c);for(const n in counts)if(COMBO_DEF[n]&&COMBO_DEF[n].cat===cat)t+=counts[n];return t;}
function comboMatch(c){
  return state.combo.every(k=>{
    const have=k.item.startsWith("全部")?comboCatTotal(c,k.cat):(comboCounts(c)[k.item]||0);
    return state.comboMode==="exact"?have===k.qty:have>=k.qty;
  });
}
function syncComboFromDom(){
  const rowsEl=$("#comboRows");
  state.combo=[...rowsEl.children].map(r=>({cat:r.querySelector(".combo-cat").value,
    item:r.querySelector(".combo-item").value,qty:+r.querySelector(".combo-q").value}));
}
function comboChanged(){ syncComboFromDom(); state.comboActive=true; state.shown=PAGE; render(); }
function makeComboRow(cat="炸雞類",item="全部炸雞類",qty=2){
  const rowsEl=$("#comboRows");
  const div=document.createElement("div");div.className="combo-row";
  div.innerHTML=`<div><label>① 類別</label><select class="combo-cat"></select></div>
   <div><label>② 品項</label><select class="combo-item"></select></div>
   <div class="combo-qty"><label>③ 份數</label><select class="combo-q"></select></div>
   <button type="button" class="combo-del" title="移除這列">✕</button>`;
  const catSel=div.querySelector(".combo-cat"),itemSel=div.querySelector(".combo-item"),qSel=div.querySelector(".combo-q");
  for(const c in COMBO_CATALOG)catSel.add(new Option(c,c));
  catSel.value=cat;
  const fillItems=()=>{itemSel.innerHTML="";for(const [n] of COMBO_CATALOG[catSel.value])itemSel.add(new Option(n,n));};
  fillItems(); if([...itemSel.options].some(o=>o.value===item))itemSel.value=item;
  const fillQty=()=>{const cur=qSel.value||qty;const unit=(COMBO_CATALOG[catSel.value].find(x=>x[0]===itemSel.value)||[])[2]||"份";
    qSel.innerHTML="";for(const n of [1,2,3,4,5,6,8,9,10,12,16,20])qSel.add(new Option(n+" "+unit,n));
    qSel.value=[...qSel.options].some(o=>o.value==cur)?cur:1;};
  fillQty(); qSel.value=qty;
  catSel.onchange=()=>{fillItems();fillQty();comboChanged();};
  itemSel.onchange=()=>{fillQty();comboChanged();};
  qSel.onchange=comboChanged;
  div.querySelector(".combo-del").onclick=()=>{if(rowsEl.children.length>1)div.remove();comboChanged();};
  rowsEl.append(div);
}
function resetComboRows(rows=[["炸雞類","全部炸雞類",2]]){
  $("#comboRows").innerHTML="";
  rows.forEach(r=>makeComboRow(...r));
  syncComboFromDom();
}
function initCombo(){
  const box=$("#comboBox"); if(!box) return;
  resetComboRows();
  const PRESETS=[["2塊炸雞類",[["炸雞類","全部炸雞類",2]]],
   ["1炸雞＋1蛋撻",[["炸雞類","全部炸雞類",1],["蛋撻類","原味蛋撻",1]]],
   ["1漢堡＋1蛋撻",[["漢堡類","全部漢堡",1],["蛋撻類","原味蛋撻",1]]],
   ["2個咔啦雞腿堡",[["漢堡類","咔啦雞腿堡",2]]],
   ["6顆蛋撻",[["蛋撻類","原味蛋撻",6]]]];
  const pEl=$("#comboPresets");
  for(const [label,rows] of PRESETS){const b=document.createElement("button");b.type="button";b.className="combo-preset";b.textContent=label;
    b.onclick=()=>{resetComboRows(rows);state.comboActive=true;state.shown=PAGE;render();};pEl.append(b);}
  $("#comboAddRow").onclick=()=>{makeComboRow("蛋撻類","原味蛋撻",1);comboChanged();};
  $("#comboClear").onclick=()=>{state.comboActive=false;resetComboRows();state.shown=PAGE;render();};
  const mE=$("#comboModeExact"),mA=$("#comboModeAtLeast");
  const setMode=(mode)=>{state.comboMode=mode;mE.classList.toggle("on",mode==="exact");mA.classList.toggle("on",mode==="atleast");
    if(state.comboActive){state.shown=PAGE;render();}};
  mE.onclick=()=>setMode("exact"); mA.onclick=()=>setMode("atleast");
  // 點開才啟用預設組合；收起不取消，摘要會標示篩選中
  box.addEventListener("toggle",()=>{
    if(box.open && !state.comboActive){state.comboActive=true;syncComboFromDom();state.shown=PAGE;render();}
  });
}

function filtered() {
  let list = ALL;
  if (state.q) {
    const q = state.q.replace(/蛋塔/g, "蛋撻").toLowerCase();
    list = list.filter((c) => hay(c).toLowerCase().includes(q) || c.code.includes(q));
  }
  for (const name of state.items) list = list.filter((c) => itemRe[name].test(hay(c)));
  for (const name of state.excludes) list = list.filter((c) => !itemRe[name].test(hay(c)));
  if (state.price) list = list.filter((c) => c.price != null && c.price >= state.price[0] && c.price <= state.price[1]);
  if (state.period) list = list.filter((c) => c.mealPeriods.includes(state.period));
  if (state.channel) list = list.filter((c) => c.channels.includes(state.channel));
  if (state.comboActive && state.combo.length) list = list.filter(comboMatch);
  const before = list.length;
  if (state.dedupe) list = deduped(list);
  // 折扣%排行：特價 ÷ 原價，比例越低（折扣越大）越前面；無原價放最後
  const ratio = (c) => (c.price != null && c.originalPrice > 0) ? c.price / c.originalPrice : Infinity;
  const by = {
    price: (a, b) => (a.price ?? 1e9) - (b.price ?? 1e9),
    discountPct: (a, b) => (ratio(a) - ratio(b)) || ((a.price ?? 1e9) - (b.price ?? 1e9)) || String(a.code).localeCompare(String(b.code)),
    expiry: (a, b) => (a.endDate || "9999") < (b.endDate || "9999") ? -1 : 1,
    newest: (a, b) => (b.startDate || "") < (a.startDate || "") ? -1 : 1,
  }[state.sort];
  // 折扣%排行要純依比例排，置頂卡也照比例位置；其他排序維持置頂優先
  const sorted = state.sort === "discountPct"
    ? [...list].sort(by)
    : [...list].sort((a, b) => (b.featured ? 1 : 0) - (a.featured ? 1 : 0) || by(a, b));
  return { list: sorted, before };
}

function chip(label, active, onClick, count, cls) {
  const b = document.createElement("button");
  b.className = "chip" + (active ? " active" : "") + (cls ? " " + cls : "");
  b.innerHTML = label + (count != null ? `<small>${count}</small>` : "");
  b.onclick = () => { onClick(); state.shown = PAGE; render(); };
  return b;
}

function renderChips() {
  const ic = $("#itemChips"); ic.innerHTML = "";
  for (const [name, re] of ITEMS) {
    const n = ALL.filter((c) => re.test(hay(c))).length;
    if (!n) continue;
    ic.append(chip(name, state.items.has(name),
      () => state.items.has(name) ? state.items.delete(name) : state.items.add(name), n));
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
    const n = val ? ALL.filter((c) => c.mealPeriods.includes(val)).length : null;
    per.append(chip(label, state.period === val, () => state.period = val, n));
  }
  const ch = $("#channelChips"); ch.innerHTML = "";
  for (const [label, val] of CHANNELS) {
    const n = val ? ALL.filter((c) => c.channels.includes(val)).length : null;
    ch.append(chip(label, state.channel === val, () => state.channel = val, n));
  }
  const sc = $("#sortChips"); sc.innerHTML = "";
  for (const [label, val] of SORTS)
    sc.append(chip(label, state.sort === val, () => state.sort = val));
}

async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; }
  catch { return false; }
}

function card(c) {
  const el = document.createElement("article");
  el.className = "card" + (c.featured ? " featured" : "");
  const periodTag = c.mealPeriods.length > 1 ? "全天候"
    : c.mealPeriods[0] === "breakfast" ? "早餐" : "正餐";
  const channelTag = c.channels.length > 1 ? "自取・外送"
    : c.channels[0] === "delivery" ? "外送" : "自取";
  el.innerHTML = `
    <div class="card-top"><div class="card-name"></div>
      ${c.discount ? `<div class="discount">${c.discount} 折${c.price != null && c.originalPrice > 0 ? `（${Math.round(c.price / c.originalPrice * 100)}%）` : ""}</div>` : ""}</div>
    <p class="items"></p>
    <div class="tags"><span class="tag">${periodTag}</span><span class="tag">${channelTag}</span></div>
    <div class="price-row">
      ${c.price != null ? `<span class="price">$${c.price}</span>` : ""}
      ${c.originalPrice ? `<span class="orig">原價 $${c.originalPrice}</span>` : ""}
      <span class="dates">${c.startDate || ""} ~ ${c.endDate || ""}</span>
    </div>
    <div class="code-row"><div class="code">${c.code}</div>
      <button class="copy-btn">複製代碼</button></div>
    <button class="order-btn">前往點餐 ↗<small>同時複製代碼，到官網貼上即可</small></button>`;
  el.querySelector(".card-name").textContent = c.name || c.code;
  el.querySelector(".items").textContent = c.items;
  const copyBtn = el.querySelector(".copy-btn");
  copyBtn.onclick = async () => {
    if (await copyText(c.code)) {
      copyBtn.textContent = "已複製 ✓"; copyBtn.classList.add("done");
      setTimeout(() => { copyBtn.textContent = "複製代碼"; copyBtn.classList.remove("done"); }, 2000);
    }
  };
  const orderBtn = el.querySelector(".order-btn");
  orderBtn.onclick = async () => {
    const ok = await copyText(c.code);
    if (ok) {
      orderBtn.innerHTML = "代碼已複製，貼上即可 ✓<small>已複製 " + c.code + "，在官網優惠券頁貼上輸入</small>";
      orderBtn.classList.add("done");
    }
    window.open("https://www.kfcclub.com.tw/coupon", "_blank", "noopener");
  };
  return el;
}

function render() {
  renderChips();
  const { list, before } = filtered();
  $("#dedupeInfo").textContent = state.dedupe && before !== list.length
    ? `（${before} → ${list.length} 張）` : "";
  $("#resultCount").textContent = `共找到 ${list.length} 張優惠券`;
  const comboSummary=$("#comboSummary");
  if(comboSummary) comboSummary.textContent = state.comboActive && state.combo.length
    ? `🎯 組合篩選中：${state.combo.map(k=>`${k.item} ${k.qty}`).join("＋")}（${state.comboMode==="exact"?"剛好":"至少"}，點開修改）`
    : "🎯 依組合找券：類別 → 品項 → 份數（點開使用）";
  const active = state.q || state.items.size || state.excludes.size || state.price || state.period || state.channel || state.comboActive;
  const clear = $("#clearAll");
  clear.hidden = !active;
  clear.textContent = "清除全部" + (active ? `（${[state.q ? 1 : 0, state.items.size, state.excludes.size,
    state.price ? 1 : 0, state.period ? 1 : 0, state.channel ? 1 : 0, state.comboActive ? 1 : 0].reduce((a, b) => a + b, 0)}）` : "");
  const box = $("#cards"); box.innerHTML = "";
  for (const c of list.slice(0, state.shown)) box.append(card(c));
  $("#loadMore").hidden = list.length <= state.shown;
  $("#emptyMsg").hidden = list.length > 0;
}

function initBanner() {
  if (localStorage.getItem("promoBannerClosed")) return;
  const banner = $("#promoBanner"), link = $("#bannerLink"), dots = $("#bannerDots");
  banner.hidden = false;
  let idx = 0, timer;
  PROMOS.forEach((_, i) => {
    const d = document.createElement("button");
    d.setAttribute("aria-label", "顯示第 " + (i + 1) + " 則推薦");
    d.onclick = () => { show(i); restart(); };
    dots.append(d);
  });
  function show(i) {
    idx = i;
    link.textContent = PROMOS[i].text;
    link.href = PROMOS[i].url;
    [...dots.children].forEach((d, j) => d.classList.toggle("active", j === i));
  }
  function restart() {
    clearInterval(timer);
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
      timer = setInterval(() => show((idx + 1) % PROMOS.length), 6000);
  }
  banner.addEventListener("mouseenter", () => clearInterval(timer));
  banner.addEventListener("mouseleave", restart);
  $("#bannerClose").onclick = () => {
    banner.hidden = true;
    localStorage.setItem("promoBannerClosed", "1");
  };
  show(0); restart();
}

async function init() {
  initBanner();
  initCombo();
  $("#searchInput").addEventListener("input", (e) => {
    state.q = e.target.value.trim(); state.shown = PAGE; render();
  });
  $("#dedupeToggle").addEventListener("change", (e) => {
    state.dedupe = e.target.checked; state.shown = PAGE; render();
  });
  $("#clearAll").onclick = () => {
    Object.assign(state, { q: "", price: null, period: null, channel: null, shown: PAGE });
    state.items.clear(); state.excludes.clear();
    state.comboActive = false; resetComboRows();
    const comboBox=$("#comboBox"); if(comboBox) comboBox.open=false;
    $("#searchInput").value = "";
    render();
  };
  $("#loadMore").onclick = () => { state.shown += PAGE; render(); };
  try {
    const res = await fetch("data/coupons.json");
    const data = await res.json();
    const today = new Date().toISOString().slice(0, 10);
    ALL = [...MANUAL.filter((c) => c.endDate >= today), ...(data.coupons || [])];
    const d = new Date(data.updatedAt);
    $("#metaInfo").textContent =
      `目前共有 ${ALL.length} 張優惠券・更新於 ${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
  } catch {
    $("#metaInfo").textContent = "資料載入失敗，請重新整理";
  }
  render();
}
init();
