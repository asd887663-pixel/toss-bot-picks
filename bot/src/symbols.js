// 시세를 조회할 종목 목록: 이번 주 종목 + 봇이 관리 중인 종목 + 비교 기준(QQQ)
const base = $('설정').first().json;
const remoteItem = $('종목 파일').first();
const remote = (remoteItem && remoteItem.json) || {};
const remoteOk = typeof remote.WEEK === 'string' && Array.isArray(remote.PICKS);
const cfg = { ...base, ...(remoteOk ? { WEEK: remote.WEEK, PICKS: remote.PICKS, NOTE: remote.NOTE || '' } : {}) };
cfg.PICKS = (cfg.PICKS || []).filter(p => p && /^[A-Za-z0-9.\-]{1,10}$/.test(String(p.symbol)) && Number(p.amount) >= 1 && Number(p.amount) <= 1000 && Number(p.stopPct) >= 3 && Number(p.stopPct) <= 20);
const st = $getWorkflowStaticData('global');
const set = new Set(cfg.PICKS.map(p => p.symbol.toUpperCase()));
for (const s of Object.keys(st.managed || {})) set.add(s);
set.add(cfg.BENCHMARK.toUpperCase());
const symbols = [...set];
return symbols.map(symbol => ({ json: { symbol, all: symbols.join(',') } }));
