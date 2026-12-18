exec(open('./bt2.py').read().split('print(f"{\'rule\'')[0])
import datetime as dt
i1=next(i for i,d in enumerate(dates) if d>=dt.date(2025,12,16))
per=ends+[(i1,n,'last1y')]
cand={
 'A: SOX 3 down & >200MA, exit>5MA':(lambda i: ret['X'][i]<0 and ret['X'][i-1]<0 and ret['X'][i-2]<0 and up(i), lambda i: X_[i]>sma(X_,i,5)),
 'B: SOX 3 down (no trend), exit>5MA':(lambda i: ret['X'][i]<0 and ret['X'][i-1]<0 and ret['X'][i-2]<0, lambda i: X_[i]>sma(X_,i,5)),
 'C: RSI2<20, exit>5MA':(lambda i: rsi(X_,i,2)<20, lambda i: X_[i]>sma(X_,i,5)),
 'D: RSI2<20 & >200MA, exit>5MA':(lambda i: rsi(X_,i,2)<20 and up(i), lambda i: X_[i]>sma(X_,i,5)),
}
for name,(e,x) in cand.items():
  for stop,maxd in ((None,None),(0.15,None),(0.15,10)):
    for a,b,lab in per:
        c,t,w=trade(e,x,a,b,stop,maxd);cg,md,mt,fin=stats(c,b-a)
        print(f"{name:36s} stop={stop} maxd={maxd} {lab:6s} {cg*100:6.1f}% {md*100:6.1f}% M={mt:5.2f} x={fin:5.2f} tr={t} win={w/t*100 if t else 0:.0f}%")
  print()
