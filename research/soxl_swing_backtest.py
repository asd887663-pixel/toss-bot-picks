exec(open('./bt.py').read().split("print(f\"{'strategy'")[0])
def rsi(a,i,w):
    g=l=0
    for k in range(i-w+1,i+1):
        d=a[k]-a[k-1]; g+=max(d,0); l+=max(-d,0)
    return 100 if l==0 else 100-100/(1+g/l)
def trade(entry,exit_,a,b,stop=None,maxd=None):
    eq=1;pos=False;cur=[];n_tr=0;w=0
    for i in range(a,b):
        if pos:
            eq*=1+ret['S'][i];held+=1
            p=px['S'][i]
            out=exit_(i) or (stop and p<=ent*(1-stop)) or (maxd and held>=maxd)
            if out: eq*=1-COST;pos=False;n_tr+=1;w+=p>ent
        else:
            eq*=1+RF
            if entry(i): pos=True;ent=px['S'][i];held=0;eq*=1-COST
        cur.append(eq)
    return cur,n_tr,w
X_=px['X']
up=lambda i,w=200: X_[i]>sma(X_,i,w)
rules={}
for lo in (5,10,15,20):
  for ex in ('ma5','rsi70'):
    for trend in (True,False):
      ent=(lambda lo,trend:(lambda i: rsi(X_,i,2)<lo and (up(i) if trend else True)))(lo,trend)
      exi=(lambda i: X_[i]>sma(X_,i,5)) if ex=='ma5' else (lambda i: rsi(X_,i,2)>70)
      rules[f"RSI2<{lo} {'& >200MA ' if trend else ''}-> exit {ex}"]=(ent,exi)
# Bollinger-ish: SOX below 20MA-2sd, exit at 20MA
def bb(i,k=2):
    w=X_[i-19:i+1];m=sum(w)/20;sd=(sum((x-m)**2 for x in w)/19)**.5;return m,sd
rules["SOX<BB(20,2) & >200MA -> exit 20MA"]=(lambda i: X_[i]<bb(i)[0]-2*bb(i)[1] and up(i), lambda i: X_[i]>bb(i)[0])
rules["SOX<BB(20,2) -> exit 20MA"]=(lambda i: X_[i]<bb(i)[0]-2*bb(i)[1], lambda i: X_[i]>bb(i)[0])
# 3 down days
rules["SOX down 3 days & >200MA -> exit ma5"]=(lambda i: ret['X'][i]<0 and ret['X'][i-1]<0 and ret['X'][i-2]<0 and up(i), lambda i: X_[i]>sma(X_,i,5))
print(f"{'rule':44s} {'per':6s} {'CAGR':>7s} {'MDD':>7s} {'Martin':>7s} {'x':>6s} tr win% inmkt")
for name,(e,x) in rules.items():
    for a,b,lab in ends:
        c,t,w=trade(e,x,a,b);cg,md,mt,fin=stats(c,b-a)
        print(f"{name:44s} {lab:6s} {cg*100:6.1f}% {md*100:6.1f}% {mt:7.2f} {fin:6.2f} {t:3d} {w/t*100 if t else 0:4.0f}")
