#!/usr/bin/env python3
"""掃描肯德基官網系統 API，產生 data/coupons.json。

做法：
1. 先以每 100 組抽樣 10000-99999，找出有有效代碼的區間；
2. 全掃這些區間（加上已知熱區），用 getEVoucherAPI 驗證代碼；
3. 對有效代碼用 GetQueryFoodDetail 取得餐點、價格、起訖日期，
   並以不同時段/通路組合判斷適用範圍。
節流：固定併發上限、請求間隔、429/5xx 指數退避重試。
"""
import json
import re
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone, timedelta
from pathlib import Path

API = "https://olo-api.kfcclub.com.tw"
HEADERS = {
    "Content-Type": "application/json",
    "Origin": "https://www.kfcclub.com.tw",
    "Referer": "https://www.kfcclub.com.tw/coupon",
    "User-Agent": "Mozilla/5.0 (compatible; coupon-collector/1.0)",
}
CONCURRENCY = 12
KNOWN_RANGES = [(14400, 17200), (25700, 27700), (40500, 41000), (50300, 50800)]
ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "coupons.json"


def post(path, payload, retries=3):
    body = json.dumps(payload).encode()
    for attempt in range(retries):
        req = urllib.request.Request(API + path, data=body, headers=HEADERS)
        try:
            with urllib.request.urlopen(req, timeout=25) as resp:
                return json.loads(resp.read().decode("utf-8", "replace"))
        except urllib.error.HTTPError as e:
            if e.code in (429, 500, 502, 503, 504) and attempt < retries - 1:
                time.sleep(2 ** attempt * 2)
                continue
            return None
        except Exception:
            if attempt < retries - 1:
                time.sleep(1 + attempt)
                continue
            return None
    return None


def check_code(code):
    d = post("/customer/v1/getEVoucherAPI", {
        "voucherNo": str(code), "phone": "", "memberId": "",
        "orderType": "", "mealPeriod": "", "shopCode": "",
    })
    if d and d.get("Success") and isinstance(d.get("Data"), dict):
        data = d["Data"]
        if data.get("productCode") and not data.get("error"):
            return code, data
    return code, None


def detail(fcode, meal_period, order_type, today):
    d = post("/menu/v1/GetQueryFoodDetail", {
        "mealperiod": meal_period, "ordertype": order_type,
        "fcode": fcode, "menuid": "", "channel": "2", "orderdate": today,
    })
    if not d or not d.get("Success"):
        return None
    foods = (d.get("Data") or {}).get("FoodDetail") or []
    return foods[0] if foods else None


PRICE_RE = re.compile(r"(?:NT)?\$\s*([\d,]+)")
# 原價類標示：原價／市價／最高價值後面的數字是原價，不是售價
ORIG_RE = re.compile(r"(?:原價|市價|最高價值)\s*(?:NT)?\$\s*([\d,]+)")
# 括號內的原價／省錢標示，解析售價與品項時整段拿掉
NOTE_RE = re.compile(r"\((?:原價|市價|最高價值|現省|省)[^)]*\)")
# 飲料單價（官網飲料組 MListPrice：小杯 33、中杯 38）
DRINK_PRICE = {"小": 33, "中": 38}
DRINK_WORDS = ("可樂", "七喜", "綠茶", "紅茶", "奶茶", "檸檬茶", "蘋果汁", "玉米濃湯")

# 官網明細 API 資料不完整、經查證結帳價後的人工更正。
# 16357（2026-12-28 查證）：GetQueryFoodDetail 只回 Upa_Group=116 與
# 薯餅 x2，Intro 也只有券名，缺主餐與飲料組，公式算出 116；
# 官網點餐畫面實際售價為 149，內容為義式香草紙包雞+薯餅x2+小杯飲料
# （差額 33 正好是一杯小杯飲料）。僅在 Upa_Group 仍為 116 時套用，
# 官網資料一變就不再套用、回到公式價並由比對腳本標記異常。
VERIFIED_OVERRIDES = {
    "16357": {
        "upa_group": 116,
        "price": 149,
        "items": "義式香草紙包雞+薯餅x2+立頓檸檬風味紅茶(小)",
    },
}


def verified_override(code, fd):
    """回傳該代碼的查證更正（官網基礎價已變動時不套用）。"""
    override = VERIFIED_OVERRIDES.get(str(code))
    if override and int(fd.get("Upa_Group") or 0) == override["upa_group"]:
        return override
    return None


# 「買X送Y」券的 Intro 原價／市價只指其中一部分，不是整組原價，
# 直接當 originalPrice 會出現特價>=原價（2026-12-30 查證）：
# - 27377/27394：單點紙包雞=NT$131 送蛋撻+綠茶(小)(市價NT$82)，
#   82 是贈品價值，整組原價 131+82=213（同內容 16351/16559/16609
#   官網原價皆為 213 佐證）。
# - 16486/16505：漢堡+綠茶=NT$138(原價NT$138) 送脆薯(小)(省NT$41)，
#   138 是付費餐原價，整組原價 138+41=179。
# - 16411/16416：買10顆QQ球送10顆=NT$59(原價NT$59)，59 是 10 顆
#   原價（16412 的 10顆+綠茶原價 92=59+33 佐證），整組原價 118。
# 僅在售價與解析原價都與查證當下相同時套用，官網 Intro 一變就
# 不再套用，回到解析值並由下方 orig<=price 防呆處理。
ORIGINAL_PRICE_OVERRIDES = {
    "27377": {"price": 131, "parsed_orig": 82, "original": 213},
    "27394": {"price": 131, "parsed_orig": 82, "original": 213},
    "16486": {"price": 138, "parsed_orig": 138, "original": 179},
    "16505": {"price": 138, "parsed_orig": 138, "original": 179},
    "16411": {"price": 59, "parsed_orig": 59, "original": 118},
    "16416": {"price": 59, "parsed_orig": 59, "original": 118},
}


def fix_original_price(code, price, orig):
    """修正部分原價誤當整組原價；無法查證時寧可不顯示原價。

    原價<=售價代表 Intro 的原價／市價只指贈品或付費部分（如上），
    顯示出來會變成 16.0 折之類的荒謬折扣、也污染折扣%排行，
    故查證更正表以外的這類券一律 originalPrice=None、不計折扣。
    官網日後若改成整組原價（>售價），會自動恢復顯示。
    """
    override = ORIGINAL_PRICE_OVERRIDES.get(str(code))
    if override and price == override["price"] and orig == override["parsed_orig"]:
        return override["original"]
    if orig and price and orig <= price:
        return None
    return orig


ITEM_FIX = {"16191": "原味脆雞堡(小)+1顆原味蛋撻+香酥脆薯(小)+無糖綠茶(小)"}

# 長榮航空無限萬哩遊聯名券（2027-01-01 Cue 稽核，依長榮官網
# 2027Q1 活動頁查證）：官網 API 的 StartDate 回 2026-12-02，
# 但活動效期為 2027/1/1–3/31，且有限會員出示會員卡及優惠券、
# 指定餐廳不適用等限制，API 品項未載。僅在售價與到期日都與
# 查證當下相同時套用，官網資料一變就不再套用、回到 API 值。
EVA_FIX = {
    "27304": {
        "price": 449,
        "note": "（限長榮無限萬哩遊會員，須出示會員卡及優惠券；新竹湖口餐廳不適用、不適用外送）",
    },
    "27305": {
        "price": 149,
        "note": "（限長榮無限萬哩遊會員，須出示會員卡及優惠券；新竹湖口、台北復興南餐廳不適用、不適用外送；連續或特殊節慶暫停使用）",
    },
}


def clean_items(code, items):
    """修官網 Intro 亂字與截斷（2026-12-31 Cue 稽核）：
    ?啦->咔啦；開頭殘段如「外送服務費39元)」「全天候供應)」「5選2):」去掉；
    結尾括號不平衡補齊；16191 官網品項空白以查證內容補。"""
    items = (items or "").replace("?啦", "咔啦").strip()
    items = re.sub(r"^(?:外送服務費\d+元|全天候供應)[)）]\s*", "", items)
    items = re.sub(r"^\((\d+)選(\d+)\)[:：]\s*", r"飲品\1選\2（共\2杯）：", items)
    items = re.sub(r"^(\d+)選(\d+)[)）][:：]\s*", r"飲品\1選\2（共\2杯）：", items)
    items = re.sub(r"(\d+)杯(原味蛋撻|蛋撻)", r"\1顆\2", items)
    items = re.sub(r"\{([^{}]*)\}", r"(\1)", items).replace("()", "")
    items = re.sub(r"\{\s*$", "", items)
    items = items.strip(' ="')
    while items.count("(") > items.count(")"):
        items += ")"
    if not items and str(code) in ITEM_FIX:
        items = ITEM_FIX[str(code)]
    # 16775 官網 Intro 寫「6選1」卻列7項、GetQueryFoodDetail 明細
    # 無飲品組（2027-01-01 查官網 API），無法確認實際可選項；
    # 保留原文標待核實，不自行刪項或改數字。官網改版後若不再是
    # 6選1，此標示自動不再套用。
    if str(code) == "16775" and "6選1" in items and "待核實" not in items:
        items += "（飲品選項數量待核實，以官網結帳為準）"
    return items


def parse_intro(intro):
    """從 Intro 解析餐點內容、價格、原價。例：咔啦脆雞x6+原味蛋撻x6 $399(原價$720)

    注意市價／最高價值寫法：...=NT$178元(市價$289)，售價是 178、原價 289，
    不能把市價當售價（舊版只認「原價」，會誤抓市價）。
    """
    intro = (intro or "").strip()
    orig = None
    m = ORIG_RE.search(intro)
    if m:
        orig = int(m.group(1).replace(",", ""))
    cleaned = NOTE_RE.sub("", intro)
    cleaned = re.sub(r"(?:原價|市價|最高價值|現省|省)\s*(?:NT)?\$\s*[\d,]+\s*元?", "", cleaned)
    price = None
    # 售價通常寫在 = 後面：=NT$178元、=$88、=開運價288元
    m = re.search(r"=\s*(?:開運價|特價|優惠價)?\s*(?:NT)?\$?\s*([\d,]+)\s*元?", cleaned)
    if m:
        price = int(m.group(1).replace(",", ""))
    else:
        prices = PRICE_RE.findall(cleaned)
        if prices:
            price = int(prices[-1].replace(",", ""))
    items = PRICE_RE.sub("", cleaned)
    items = re.sub(r"=\s*(?:開運價|特價|優惠價)?\s*[\d,]*\s*元?", "", items)
    items = items.replace("NT", "")
    items = re.sub(r"[=()（）]\s*元", "", items)
    items = re.sub(r"元\s*$", "", items)
    items = re.sub(r"[()（）=]\s*$", "", items).strip(" =()（）")
    items = re.sub(r"\s+", " ", items)
    while items.count("(") > items.count(")"):
        items += ")"
    return items, price, orig


def _is_drink_amount(diff):
    """差額能否由小杯 33／中杯 38 的飲料組成（最多 6 杯）。"""
    return diff > 0 and any(
        diff - 33 * a >= 0 and (diff - 33 * a) % 38 == 0 and a + (diff - 33 * a) // 38 <= 6
        for a in range(7)
    )


def _intro_drinks(intro):
    """從 Intro 品項數飲料杯數與尺寸，回傳尺寸清單（如 ['小', '小']）。"""
    sizes = []
    for seg in re.split(r"[+＋]", intro or ""):
        if "選1" in seg or "乙瓶" in seg:
            continue  # 多選一替代品／整瓶可樂，價格已含在 Upa_Group
        m = re.search(r"(\d+)\s*杯", seg)
        if m and any(w in seg for w in DRINK_WORDS):
            size = "中" if "(中)" in seg else "小"
            sizes.extend([size] * int(m.group(1)))
            continue
        m = re.search(r"\((小|中)\)\s*x\s*(\d+)", seg)
        if m and any(w in seg for w in DRINK_WORDS):
            sizes.extend([m.group(1)] * int(m.group(2)))
    return sizes


def checkout_price(fd, intro_price):
    """結帳價。官網前端計價：Upa_Group + 各組必選最便宜品項 MListPrice x MinCount。

    但部分優惠券的 Details 缺飲料組、Upa_Group 也未含飲料錢，
    只有 Intro 標價含飲料（差額正好是小杯 33／中杯 38 的倍數組合），
    這時以 Intro 標價為準。Intro 無標價時，改用 Intro 品項的飲料杯數
    扣掉 Details 已計價的飲料組，補上缺的飲料錢。
    Intro 標價低於公式價時視為 Intro 過時，維持公式價。
    """
    price = int(fd.get("Upa_Group") or 0)
    priced_cups = 0
    for g in fd.get("Details") or []:
        prices = [m.get("MListPrice") or 0 for m in g.get("MList") or []]
        if prices and g.get("MinCount"):
            price += min(prices) * g["MinCount"]
            if min(prices) > 0:
                priced_cups += g["MinCount"]
    if intro_price and intro_price > price and _is_drink_amount(intro_price - price):
        return intro_price
    if not intro_price:
        sizes = _intro_drinks(fd.get("Intro"))
        missing = sizes[priced_cups:] if len(sizes) > priced_cups else []
        price += sum(DRINK_PRICE[s] for s in missing)
    return price or intro_price


def build_coupon(code, voucher, today, today_date):
    fcode = voucher["productCode"]
    # 時段: 1=早餐 2=正餐；通路: 1=外送 2=自取
    combos = {}
    for mp, ot in [("2", "2"), ("1", "2"), ("2", "1")]:
        combos[(mp, ot)] = detail(fcode, mp, ot, today)
    if combos[("1", "2")] and not combos[("2", "2")]:
        combos[("1", "1")] = detail(fcode, "1", "1", today)
    found = {k: v for k, v in combos.items() if v}
    if not found:
        return None
    fd = next(iter(found.values()))
    periods = sorted({k[0] for k in found})
    channels = sorted({k[1] for k in found})
    start = (fd.get("StartDate") or "")[:10].replace("/", "-")
    end = (fd.get("EndDate") or "")[:10].replace("/", "-")
    if end and end < today_date.isoformat():
        return None  # 已過期
    items, intro_price, orig = parse_intro(fd.get("Intro"))
    items = clean_items(code, items)
    price = checkout_price(fd, intro_price)
    override = verified_override(code, fd)
    if override:
        price = override["price"]
        items = override["items"]
    orig = fix_original_price(code, price, orig)
    # 券面「省N」與原價-售價不一致時以差額為準（16623：434-266=168，非省140）
    if orig and price and orig > price:
        items = re.sub(r"\(\$?省[\d,]+\)", f"(省 NT${orig - price})", items)
    eva = EVA_FIX.get(str(code))
    if eva and price == eva["price"] and end == "2027-03-31":
        if start == "2026-12-02":
            start = "2027-01-01"
        if "無限萬哩遊" not in items:
            items = items + eva["note"]
    name = fd.get("Name") or voucher.get("productName") or str(code)
    name = re.sub(rf"^{code}[-－]?", "", name).strip()
    discount = round(price / orig * 10, 1) if price and orig and orig > price else None
    return {
        "code": str(code),
        "name": name,
        "items": items,
        "price": price,
        "originalPrice": orig,
        # 原價來源：肯德基官網系統 Intro 解析；同內容衝突由 annotate_original_prices 標記
        "originalPriceStatus": "verified" if orig else "unverified",
        "originalPriceSource": "KFC官網系統 Intro" if orig else None,
        "originalPriceCheckedAt": today_date.isoformat() if orig else None,
        "discount": discount,
        "mealPeriods": ["breakfast" if p == "1" else "regular" for p in periods],
        "channels": ["delivery" if c == "1" else "pickup" for c in channels],
        "startDate": start or None,
        "endDate": end or None,
    }


def annotate_original_prices(coupons, checked_at):
    """同內容多種原價標 conflict 並取消 discount（2027-01-02 修正單）。

    原價來自官網 Intro，不同券同內容卻給不同原價時無法判定哪個正確，
    前端依 originalPriceStatus 隱藏原價/現省/折扣，待人工核對官方來源。
    無原價標 unverified；其餘標 verified 並記錄來源與查核日。
    """
    from collections import defaultdict
    groups = defaultdict(set)
    for c in coupons:
        if c.get("originalPrice"):
            groups[c.get("items")].add(c["originalPrice"])
    for c in coupons:
        if c.get("originalPrice") and len(groups.get(c.get("items"), ())) > 1:
            c["originalPriceStatus"] = "conflict"
            c["originalPriceSource"] = "KFC官網系統 Intro（同內容原價不一致，待核對）"
            c["originalPriceCheckedAt"] = checked_at
            c["discount"] = None
        elif c.get("originalPrice"):
            c["originalPriceStatus"] = "verified"
            c["originalPriceSource"] = "KFC官網系統 Intro"
            c["originalPriceCheckedAt"] = checked_at
        else:
            c["originalPriceStatus"] = "unverified"
            c["originalPriceSource"] = None
            c["originalPriceCheckedAt"] = None
            c["discount"] = None
        # v140 P0：conflict/unverified 原價不得比較，明示於資料欄位
        c["originalPriceComparable"] = c["originalPriceStatus"] == "verified"
        c["originalPriceNote"] = (
            "原價來源不一致，不得用於比較；原價、現省與折數不顯示，待核對官方來源"
            if c["originalPriceStatus"] == "conflict"
            else "無可採信原價，不得用於比較"
            if c["originalPriceStatus"] != "verified" else None)
    return coupons


def annotate_coupon_meta(coupons, checked_at, today_iso):
    """v140 P0：品項狀態、限制條件、逐碼來源/資料日期、可用狀態。

    checkedAt 為資料取得日期，不是逐碼查證日；前台標「資料日期」，
    並明示官方逐碼券面未公開查核。

    限制只取券名/品項明寫者（會員/APP/門市/平假日）與 2 開頭限門市現場，
    不從活動名稱推斷支付/資格；無明寫者 restrictions=[]，前台寫公開資料未確認。
    品項只有代碼/活動名稱（如 16474、27340）標 unconfirmed，前台顯示品項內容待確認。
    """
    for c in coupons:
        it = (c.get("items") or "").strip()
        c["itemsStatus"] = "unconfirmed" if (
            not it or it == f"{c['code']}-{c.get('name') or ''}"
            or it == (c.get("name") or "")) else "verified"
        text = f"{c.get('name') or ''} {c.get('items') or ''}"
        tags = []
        if "會員" in text:
            tags.append("會員限定")
        if re.search(r"APP|App|app", text):
            tags.append("APP限定")
        if str(c["code"]).startswith("2"):
            tags.append("限門市現場")
        elif re.search(r"門市限定|限門市|現場", text):
            tags.append("門市／現場限定")
        if "平日" in text:
            tags.append("平日限定")
        if re.search(r"假日|週末", text):
            tags.append("假日／週末限定")
        c["restrictions"] = tags
        c["checkedAt"] = checked_at
        c["sourceLabel"] = "肯德基官網系統資料"
        c["sourceUrl"] = "https://www.kfcclub.com.tw/coupon"
        c["status"] = ("expired" if c.get("endDate") and c["endDate"] < today_iso
                       else "upcoming" if c.get("startDate") and c["startDate"] > today_iso
                       else "available")
    return coupons


def merge_ranges(ranges):
    ranges = sorted(ranges)
    merged = []
    for lo, hi in ranges:
        if merged and lo <= merged[-1][1] + 1:
            merged[-1][1] = max(merged[-1][1], hi)
        else:
            merged.append([lo, hi])
    return [(lo, hi) for lo, hi in merged]


def main():
    today_date = date.today()
    today = today_date.strftime("%Y/%m/%d")
    print("抽樣探測代碼區間…", flush=True)
    probes = list(range(10000, 100000, 100))
    with ThreadPoolExecutor(CONCURRENCY) as ex:
        hits = [c for c, d in ex.map(check_code, probes) if d]
    ranges = merge_ranges(KNOWN_RANGES + [(h - 100, h + 199) for h in hits])
    codes = []
    for lo, hi in ranges:
        codes.extend(range(max(lo, 10000), min(hi, 99999) + 1))
    codes = sorted(set(codes))
    print(f"掃描 {len(codes)} 組代碼（區間 {ranges}）…", flush=True)
    with ThreadPoolExecutor(CONCURRENCY) as ex:
        valid = [(c, d) for c, d in ex.map(check_code, codes) if d]
    print(f"有效代碼 {len(valid)} 組，抓明細…", flush=True)
    with ThreadPoolExecutor(CONCURRENCY) as ex:
        coupons = [c for c in ex.map(
            lambda cd: build_coupon(cd[0], cd[1], today, today_date), valid) if c]
    coupons.sort(key=lambda c: c["code"])
    annotate_original_prices(coupons, today_date.isoformat())
    annotate_coupon_meta(coupons, today_date.isoformat(), today_date.isoformat())
    if len(coupons) < 100:
        print(f"警告：只收到 {len(coupons)} 張，疑似 API 異常，不覆寫舊資料", file=sys.stderr)
        sys.exit(1)
    payload = {
        "updatedAt": datetime.now(timezone(timedelta(hours=8))).isoformat(timespec="seconds"),
        "count": len(coupons),
        "coupons": coupons,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"完成：{len(coupons)} 張 → {OUT}")


if __name__ == "__main__":
    main()
