# Independent reference for the delta-method normal approximation used by
# Flagsmith Experimentation (lift vs control, 95% interval, chance to win) and
# the chi-squared SRM p-value. Written from the documented formulas.
import json, math
from statistics import NormalDist
N = NormalDist()
Z = 1.959963984540054
def mean(n, s): return s / n
def var(n, s, ss): return max(0.0, (ss - s * s / n) / (n - 1))
def inf(c, t):
    cn, cs, css = c; tn, ts, tss = t
    cm, tm = mean(cn, cs), mean(tn, ts)
    lift = (tm - cm) / cm
    v = var(tn, ts, tss) / (tn * cm**2) + tm**2 * var(cn, cs, css) / (cn * cm**4)
    se = math.sqrt(v)
    return {"lift": lift, "ciLow": lift - Z * se, "ciHigh": lift + Z * se, "chanceToWin": N.cdf(lift / se)}
def chi2_sf(x, k):
    # survival function of chi-squared with integer dof via regularized upper gamma
    if x <= 0: return 1.0
    y = x / 2.0
    if k % 2:
        a, s = 0.5, math.erfc(math.sqrt(y))
    else:
        a, s = 1.0, math.exp(-y)
    while a + 1.0 <= k / 2.0:
        s += math.exp(a * math.log(y) - y - math.lgamma(a + 1.0)); a += 1.0
    return s
def srm(obs, shares):
    tot = sum(obs)
    stat = sum((o - tot * p) ** 2 / (tot * p) for o, p in zip(obs, shares))
    return chi2_sf(stat, len(obs) - 1)
out = {
  "occ_60_75": inf((100, 60, 60), (100, 75, 75)),
  "count_lower": inf((100, 230, 700), (100, 150, 380)),
  "srm_600_400": srm([600, 400], [0.5, 0.5]),
  "srm_3way": srm([360, 320, 320], [1/3, 1/3, 1/3]),
  "srm_520_480": srm([520, 480], [0.5, 0.5]),
}
print(json.dumps(out, indent=1))
