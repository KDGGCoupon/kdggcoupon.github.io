#!/usr/bin/env python3
"""價格正確性比對：友站 KCouper + 官網明細自我檢查，輸出差異報告。

用法：
    python3 scripts/compare_prices.py                 # 完整比對（友站 + 官網）
    python3 scripts/compare_prices.py --no-official   # 只比友站，不打官網 API
    python3 scripts/compare_prices.py --out data/compare-report.json

加入每日 GitHub Actions 的建議（放在 fetch_coupons.py 之後，不要擋更新）：
    - name: 比對價格正確性
      run: python3 scripts/compare_prices.py --out data/compare-report.json
      continue-on-error: true
    之後可把 compare-report.json commit 回 repo，或用 actions/upload-artifact 保存；
    有差異時報告 summary.diff_vs_kcouper > 0，可再接通知（例如寄信）。

檢查項目：
1. 與友站 KCouper 逐張比價格，列出不同、只有我們有、只有友站有。
2. 官網自我檢查：重打 GetQueryFoodDetail，用 fetch_coupons.checkout_price
   重算結帳價，與 data/coupons.json 存的價格比對；另外標記 Intro 標價
   低於公式價（Intro 可能過時）、Intro 與公式差額不是飲料價組合、
   Intro 無標價且明細疑似不完整等異常。
"""
import argparse
import json
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_coupons import check_code, detail, parse_intro, checkout_price, verified_override, _is_drink_amount, _intro_drinks

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data" / "coupons.json"
KCOUPER_URL = "https://winedays.github.io/KCouper/coupon.js"


def fetch_kcouper():
    req = urllib.request.Request(KCOUPER_URL, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        text = resp.read().decode("utf-8", "replace")
    data = json.loads(text[text.index("{"):].rstrip().rstrip(";"))
    return data.get("coupon_by_code") or {}


def official_check(coupon, product_code, today):
    """重打官網明細重算價格，回傳異常清單（空清單 = 正常）。"""
    code = coupon["code"]
    if not product_code:
        _, voucher = check_code(int(code)) if code.isdigit() else (code, None)
        product_code = (voucher or {}).get("productCode")
    fd = None
    if product_code:
        for mp, ot in [("2", "2"), ("1", "2"), ("2", "1"), ("1", "1")]:
            fd = detail(product_code, mp, ot, today)
            if fd:
                break
    if not fd:
        return [{"code": code, "type": "no_detail", "detail": "官網查無明細（可能已下架）"}]
    items, intro_price, orig = parse_intro(fd.get("Intro"))
    override = verified_override(code, fd)
    recomputed = override["price"] if override else checkout_price(fd, intro_price)
    formula = int(fd.get("Upa_Group") or 0)
    priced_cups = 0
    for g in fd.get("Details") or []:
        prices = [m.get("MListPrice") or 0 for m in g.get("MList") or []]
        if prices and g.get("MinCount"):
            formula += min(prices) * g["MinCount"]
            if min(prices) > 0:
                priced_cups += g["MinCount"]
    issues = []
    if recomputed != coupon["price"]:
        issues.append({"code": code, "type": "price_mismatch",
                       "detail": f"存檔價 {coupon['price']}，官網重算 {recomputed}"})
    if intro_price and intro_price < formula:
        issues.append({"code": code, "type": "intro_below_formula",
                       "detail": f"Intro 標價 {intro_price} 低於公式價 {formula}，Intro 可能過時"})
    if intro_price and intro_price > formula and not _is_drink_amount(intro_price - formula):
        issues.append({"code": code, "type": "intro_diff_not_drink",
                       "detail": f"Intro 標價 {intro_price} 與公式價 {formula} 差 {intro_price - formula}，不是飲料價組合"})
    if not override and not intro_price and not _intro_drinks(fd.get("Intro")) and not priced_cups:
        intro = (fd.get("Intro") or "").strip()
        if not intro or intro.startswith(code):
            issues.append({"code": code, "type": "detail_incomplete",
                           "detail": "Intro 無品項無標價、明細無飲料組，官網明細疑似不完整，價格可能少算飲料"})
    return issues


def main():
    ap = argparse.ArgumentParser(description="KDGG 價格正確性比對")
    ap.add_argument("--no-official", action="store_true", help="只比友站，不打官網 API")
    ap.add_argument("--out", help="報告 JSON 輸出路徑")
    ap.add_argument("--fail-on-diff", action="store_true", help="有差異時 exit code 非 0")
    args = ap.parse_args()

    ours = {c["code"]: c for c in json.loads(DATA.read_text(encoding="utf-8"))["coupons"]}
    theirs = fetch_kcouper()

    diff = [
        {"code": code, "ours": ours[code]["price"], "kcouper": theirs[code]["price"],
         "diff": theirs[code]["price"] - ours[code]["price"], "name": ours[code]["name"]}
        for code in sorted(set(ours) & set(theirs))
        if ours[code]["price"] != theirs[code]["price"]
    ]
    only_ours = sorted(set(ours) - set(theirs))
    only_theirs = sorted(set(theirs) - set(ours))

    issues = []
    if not args.no_official:
        today = date.today().strftime("%Y/%m/%d")
        jobs = [(ours[code], (theirs.get(code) or {}).get("product_code")) for code in sorted(ours)]
        with ThreadPoolExecutor(8) as ex:
            for found in ex.map(lambda j: official_check(j[0], j[1], today), jobs):
                issues.extend(found)
        issues.sort(key=lambda i: (i["code"], i["type"]))

    report = {
        "checkedAt": datetime.now(timezone(timedelta(hours=8))).isoformat(timespec="seconds"),
        "summary": {
            "ours": len(ours), "kcouper": len(theirs),
            "common": len(set(ours) & set(theirs)),
            "diff_vs_kcouper": len(diff),
            "only_ours": len(only_ours), "only_kcouper": len(only_theirs),
            "official_issues": len(issues),
        },
        "diff_vs_kcouper": diff,
        "only_ours": only_ours,
        "only_kcouper": only_theirs,
        "official_issues": issues,
    }
    print(f"我們 {len(ours)} 張、友站 {len(theirs)} 張、共同 {report['summary']['common']} 張")
    print(f"價格不同 {len(diff)} 張、只有我們有 {len(only_ours)} 張、只有友站有 {len(only_theirs)} 張")
    for d in diff:
        print(f"  {d['code']} {d['name']}：我們 {d['ours']}、友站 {d['kcouper']}（差 {d['diff']:+d}）")
    if only_ours:
        print(f"  只有我們有：{', '.join(only_ours)}")
    if only_theirs:
        print(f"  只有友站有：{', '.join(only_theirs)}")
    if not args.no_official:
        print(f"官網自我檢查異常 {len(issues)} 項")
        for i in issues:
            print(f"  {i['code']} [{i['type']}] {i['detail']}")
    if args.out:
        out = Path(args.out)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"報告 → {out}")
    if args.fail_on_diff and (diff or issues):
        sys.exit(1)


if __name__ == "__main__":
    main()
