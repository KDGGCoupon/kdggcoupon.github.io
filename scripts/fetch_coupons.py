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
ORIG_RE = re.compile(r"原價\s*(?:NT)?\$\s*([\d,]+)")


def parse_intro(intro):
    """從 Intro 解析餐點內容、價格、原價。例：咔啦脆雞x6+原味蛋撻x6 $399(原價$720)"""
    intro = (intro or "").strip()
    orig = None
    m = ORIG_RE.search(intro)
    if m:
        orig = int(m.group(1).replace(",", ""))
    price = None
    # 價格通常是原價標示之前的最後一個 $ 數字
    head = intro[: m.start()] if m else intro
    prices = PRICE_RE.findall(head)
    if prices:
        price = int(prices[-1].replace(",", ""))
    items = PRICE_RE.sub("", ORIG_RE.sub("", intro))
    items = items.replace("NT", "")
    items = re.sub(r"[=()（）]\s*元", "", items)
    items = re.sub(r"元\s*$", "", items)
    items = re.sub(r"[()（）=]\s*$", "", items).strip(" =()（）")
    items = re.sub(r"\s+", " ", items)
    while items.count("(") > items.count(")"):
        items += ")"
    return items, price, orig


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
    # 結帳價 = Upa_Group + 各組必選最便宜品項 MListPrice x MinCount（官網前端計價邏輯）
    price = int(fd.get("Upa_Group") or 0)
    for g in fd.get("Details") or []:
        prices = [m.get("MListPrice") or 0 for m in g.get("MList") or []]
        if prices and g.get("MinCount"):
            price += min(prices) * g["MinCount"]
    if not price:
        price = intro_price
    name = fd.get("Name") or voucher.get("productName") or str(code)
    name = re.sub(rf"^{code}[-－]?", "", name).strip()
    discount = round(price / orig * 10, 1) if price and orig and orig > price else None
    return {
        "code": str(code),
        "name": name,
        "items": items,
        "price": price,
        "originalPrice": orig,
        "discount": discount,
        "mealPeriods": ["breakfast" if p == "1" else "regular" for p in periods],
        "channels": ["delivery" if c == "1" else "pickup" for c in channels],
        "startDate": start or None,
        "endDate": end or None,
    }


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
