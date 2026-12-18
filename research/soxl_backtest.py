import json,math,datetime,sys
D='./data/'
def load(f):
    d=json.load(open(D+f+'.json'))['chart']['result'][0]
    q=d['indicators'].get('adjclose',[{}])[0].get('adjclose') or d['indicators']['quote'][0]['close']
    out={}
    for t,v in zip(d['timestamp'],q):
        if v is None: continue
        out[datetime.datetime.fromtimestamp(t,datetime.UTC).date()]=v
    return out
S=load('SOXL');X=load('SOX');Q=load('QQQ');V=load('VIX')
dates=sorted(set(S)&set(X)&set(Q))
dates=[d for d in dates if d in V or True]
def vix(d):
    return V.get(d)
px={k:[m[d] for d in dates] for k,m in (('S',S),('X',X),('Q',Q))}
vx=[V.get(d) for d in dates]
n=len(dates)
ret={k:[0]+[px[k][i]/px[k][i-1]-1 for i in range(1,n)] for k in px}
RF=0.02/252; COST=0.002  # 0.1% fee+0.1% slippage per side
def sma(a,i,w): return sum(a[i-w+1:i+1])/w
def rvol(r,i,w): 
    x=r[i-w+1:i+1];m=sum(x)/w;return math.sqrt(sum((y-m)**2 for y in x)/(w-1)*252)
def run(sig,start,end,asset='S'):
    # sig(i)-> position 0/1 decided at close i, applied to return i+1
    eq=1;pos=0;curve=[];trades=0
    for i in range(start,end):
        r=ret[asset][i] if pos else RF
        eq*=1+r
        new=sig(i-0)  # decide at close i
        if new!=pos: eq*=1-COST;trades+=1;pos=new
        curve.append(eq)
    return curve,trades
def stats(c,days):
    yrs=days/252;cagr=c[-1]**(1/yrs)-1
    pk=0;dd2=0;mdd=0
    for v in c:
        pk=max(pk,v);dd=v/pk-1;mdd=min(mdd,dd);dd2+=dd*dd
    ui=math.sqrt(dd2/len(c));martin=(cagr-0.02)/ui if ui>0 else 0
    return cagr,mdd,martin,c[-1]
i0=next(i for i,d in enumerate(dates) if d>=datetime.date(2016,12,16))
iM=next(i for i,d in enumerate(dates) if d>=datetime.date(2021,12,16))
ends=[(i0,n,'10y'),(i0,iM,'1st5y'),(iM,n,'2nd5y')]
strats={}
strats['SOXL hold']=lambda i:1
strats['SOX 1x hold(index)']=('X',lambda i:1)
strats['QQQ hold']=('Q',lambda i:1)
for th in (0.30,0.35,0.40,0.45):
    strats[f'vol SOX20d<{int(th*100)}%']=(lambda th: lambda i: 1 if rvol(ret['X'],i,20)<th else 0)(th)
for w in (100,150,200):
    strats[f'SOX>{w}MA']=(lambda w: lambda i: 1 if px['X'][i]>sma(px['X'],i,w) else 0)(w)
for th in (0.35,0.40):
  for w in (150,200):
    strats[f'SOX>{w}MA & vol<{int(th*100)}%']=(lambda th,w: lambda i: 1 if px['X'][i]>sma(px['X'],i,w) and rvol(ret['X'],i,20)<th else 0)(th,w)
for vt in (25,30):
    strats[f'VIX<{vt}']=(lambda vt: lambda i: 1 if (vx[i] or 99)<vt else 0)(vt)
print(f"{'strategy':32s} {'period':6s} {'CAGR':>7s} {'MDD':>7s} {'Martin':>7s} {'x':>8s} trades")
for name,s in strats.items():
    asset='S'
    if isinstance(s,tuple): asset,s=s
    for a,b,lab in ends:
        c,t=run(s,a,b,asset);cg,md,mt,fin=stats(c,b-a)
        print(f"{name:32s} {lab:6s} {cg*100:6.1f}% {md*100:6.1f}% {mt:7.2f} {fin:8.2f} {t}")
print('--- swing rules (SOXL, stop -10%, trail 5%, max 5d) ---')
def swing(entry,a,b,maxd=5,stop=0.10,trail=0.05):
    eq=1;pos=False;cur=[];t=0;wins=0;n_tr=0
    for i in range(a,b):
        if pos:
            p=px['S'][i];hi=max(hi,p);held+=1
            eq_pos=p/ent
            eq_now=base*eq_pos
            if p<=ent*(1-stop) or p<=hi*(1-trail) or held>=maxd:
                eq=eq_now*(1-COST);pos=False;n_tr+=1;wins+= p>ent
            cur.append(eq_now if pos else eq)
        else:
            eq*=1+RF;cur.append(eq)
            if entry(i): pos=True;ent=px['S'][i];hi=ent;held=0;base=eq*(1-COST)
    return cur,n_tr,wins
entries={
 'SOX up 2 days':lambda i: ret['X'][i]>0 and ret['X'][i-1]>0,
 'SOX up 2d & >200MA':lambda i: ret['X'][i]>0 and ret['X'][i-1]>0 and px['X'][i]>sma(px['X'],i,200),
 'SOX -8% from 10d high & >200MA':lambda i: px['X'][i]<=max(px['X'][i-9:i+1])*0.92 and px['X'][i]>sma(px['X'],i,200),
}
for name,e in entries.items():
    for a,b,lab in ends:
        c,t,w=swing(e,a,b);cg,md,mt,fin=stats(c,b-a)
        print(f"{name:32s} {lab:6s} {cg*100:6.1f}% {md*100:6.1f}% {mt:7.2f} {fin:8.2f} trades={t} win={w/t*100 if t else 0:.0f}%")
