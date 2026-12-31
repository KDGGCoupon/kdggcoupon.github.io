#!/usr/bin/env python3
"""依檔案內容雜湊自動更新 HTML 裡本地 JS/CSS 的 ?v= 版本參數。
改完 assets/app.js 或 assets/style.css 後、推送前執行：python3 scripts/version_assets.py
"""
import hashlib, pathlib, re, sys
ROOT = pathlib.Path(__file__).resolve().parent.parent
def digest(p): return hashlib.sha256(p.read_bytes()).hexdigest()[:10]
changed = []
for html in sorted(ROOT.glob("*.html")) + sorted((ROOT / "go").glob("*.html")):
    if "preview" in html.name: continue
    text = html.read_text(encoding="utf-8")
    def repl(m):
        quote, ref = m.group(1), m.group(2)
        path = ref.split("?")[0]
        target = (html.parent / path).resolve()
        if not target.is_file(): return m.group(0)
        return f"{quote}{path}?v={digest(target)}{quote}"
    new = re.sub(r"""(["'])((?:assets/|/assets/)[^"']+\.(?:js|css)(?:\?[^"']*)?)\1""", repl, text)
    if new != text:
        html.write_text(new, encoding="utf-8"); changed.append(html.name)
print("updated:", ", ".join(changed) if changed else "none (already current)")
