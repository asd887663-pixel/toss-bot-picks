"""SOXL 규칙 A·C 모의 추적 (실제 주문 없음).

매번 야후 일봉을 받아 START 종가부터 규칙을 다시 재생한다(상태 파일 없음).
신호는 반도체지수(^SOX) 종가로 판단, 매매는 SOXL 종가로 체결 가정, 매매당 비용 0.2%.
A: SOX 3일 연속 하락 & SOX > 200일선 -> 매수, SOX > 5일선 -> 매도
C: SOX RSI(2) < 20 -> 매수, SOX > 5일선 -> 매도
사용: python3 research/soxl_paper.py  -> research/paper/SOXL_PAPER.md 갱신
"""
import json, subprocess, datetime as dt, os

START = dt.date(2026, 12, 18)   # 이 날 종가부터 추적, 각 규칙 $100
COST = 0.002
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "paper", "SOXL_PAPER.md")


# 야후 일봉에 빠진 날 보정(그날 확인해 둔 종가)
FILL = {"%5ESOX": {dt.date(2026, 12, 22): 9662.63}, "SOXL": {dt.date(2026, 12, 22): 38.15}}


def fetch(sym):
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{sym}?range=2y&interval=1d"
    raw = subprocess.run(["curl", "-s", "-A", "Mozilla/5.0", url], capture_output=True, text=True, check=True).stdout
    r = json.loads(raw)["chart"]["result"][0]
    out = {}
    for t, c in zip(r["timestamp"], r["indicators"]["quote"][0]["close"]):
        if c is not None:
            out[dt.datetime.fromtimestamp(t, dt.timezone.utc).date()] = c
    for d, c in FILL.get(sym, {}).items():
        out.setdefault(d, c)
    return out


def sma(a, i, w): return sum(a[i - w + 1:i + 1]) / w


def rsi(a, i, w):
    g = l = 0
    for k in range(i - w + 1, i + 1):
        d = a[k] - a[k - 1]; g += max(d, 0); l += max(-d, 0)
    return 100 if l == 0 else 100 - 100 / (1 + g / l)


sox, soxl = fetch("%5ESOX"), fetch("SOXL")
dates = sorted(set(sox) & set(soxl))
X = [sox[d] for d in dates]; S = [soxl[d] for d in dates]
n = len(dates)
down3 = lambda i: X[i] < X[i-1] < X[i-2] < X[i-3]
rules = {
    "A": (lambda i: down3(i) and X[i] > sma(X, i, 200), lambda i: X[i] > sma(X, i, 5)),
    "C": (lambda i: rsi(X, i, 2) < 20, lambda i: X[i] > sma(X, i, 5)),
}
desc = {"A": "SOX 3일 연속 하락 & 200일선 위 → 매수 / 5일선 위 → 매도",
        "C": "SOX RSI(2)<20 → 매수 / 5일선 위 → 매도"}

i0 = next((i for i, d in enumerate(dates) if d >= START), n)
lines = [f"# SOXL 모의 추적 (실제 주문 없음)", "",
         f"- 시작: {START} 종가, 규칙별 $100, 매매당 비용 0.2%",
         f"- 마지막 데이터: {dates[-1]} (SOX {X[-1]:.2f}, SOXL {S[-1]:.2f})",
         f"- SOX 200일선 {sma(X, n-1, 200):.2f} / 5일선 {sma(X, n-1, 5):.2f} / RSI(2) {rsi(X, n-1, 2):.1f}", ""]
summary = []
for k, (ent, ex) in rules.items():
    cash, sh, log = 100.0, 0.0, []
    for i in range(i0, n):
        if sh and ex(i):
            cash = sh * S[i] * (1 - COST); log.append(f"{dates[i]} 매도 @{S[i]:.2f} → ${cash:.2f}"); sh = 0
        elif not sh and ent(i):
            sh = cash * (1 - COST) / S[i]; log.append(f"{dates[i]} 매수 @{S[i]:.2f}"); cash = 0
    val = cash + sh * S[-1]
    nxt = "보유 중 — 다음 매도 조건: SOX 종가 > 5일선" if sh else (
        "오늘 종가 기준 매수 신호!" if ent(n-1) else "대기 (신호 없음)")
    summary.append(f"{k} ${val:.2f} ({val-100:+.2f}%) {'보유' if sh else '현금'}")
    lines += [f"## 규칙 {k}: {desc[k]}", f"- 평가액 ${val:.2f} ({val-100:+.2f}%), 상태: {nxt}"]
    lines += [f"  - {l}" for l in log] or ["  - 아직 매매 없음"]
    lines.append("")
if len(S) > i0:
    bh = 100 * S[-1] / S[i0]
    lines.append(f"비교: 같은 날 SOXL 그냥 보유 ${bh:.2f} ({bh-100:+.2f}%)")
os.makedirs(os.path.dirname(OUT), exist_ok=True)
open(OUT, "w").write("\n".join(lines) + "\n")
print(" | ".join(summary)); print("\n".join(lines))
