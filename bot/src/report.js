// 주문 결과 정리 + 텔레그램 메시지 작성
const base = $('설정').first().json;
const remoteItem = $('종목 파일').first();
const remote = (remoteItem && remoteItem.json) || {};
const remoteOk = typeof remote.WEEK === 'string' && Array.isArray(remote.PICKS);
const cfg = { ...base, ...(remoteOk ? { WEEK: remote.WEEK, PICKS: remote.PICKS, NOTE: remote.NOTE || '' } : {}) };
cfg.PICKS = (cfg.PICKS || []).filter(p => p && /^[A-Za-z0-9.\-]{1,10}$/.test(String(p.symbol)) && Number(p.amount) >= 1 && Number(p.amount) <= 1000 && Number(p.stopPct) >= 3 && Number(p.stopPct) <= 20);
const d = $('매매 판단').first().json;
if (d.quiet) return []; // 장 시간이 아니면 알림 없이 끝
const st = $getWorkflowStaticData('global');
const r2 = v => Math.round(v * 100) / 100;
const pct = v => (v >= 0 ? '+' : '') + v.toFixed(2) + '%';

const lines = [];
const orderLines = [...d.orderLines];

// 실제 주문 결과 확인, 실패한 주문은 장부를 되돌려요
let okCount = 0, failCount = 0;
const failed = new Set();
if (d.hasLiveOrders) {
  const results = $input.all();
  d.orders.forEach((o, i) => {
    const r = (results[i] && results[i].json) || {};
    const orderId = r.result && r.result.orderId;
    if (orderId) { okCount++; orderLines[i] += ` ✅ 접수(${orderId})`; return; }
    failCount++; failed.add(i);
    const err = r.error ? (r.error.message || JSON.stringify(r.error)) : JSON.stringify(r).slice(0, 200);
    orderLines[i] += ` ❌ 실패: ${err}`;
    const u = d.undo[i];
    if (u.type === 'SELL') { st.managed[u.symbol] = u.managed; st.cash = r2(st.cash - u.est); }
    else { delete st.managed[u.symbol]; st.cash = r2(st.cash + u.amount); st.pending.push(u.pending); }
  });
}

lines.push(`📈 토스 봇 리포트 [${d.tag}] ${d.etDate} (미국 날짜)`);
if (cfg.NOTE) { lines.push(`📝 ${cfg.NOTE}`); }
lines.push('');
lines.push('[주문]');
lines.push(...(orderLines.length ? orderLines : ['- 오늘 주문 없음']));
if (d.notes.length) { lines.push(''); lines.push('[판정]'); lines.push(...d.notes); }

// 보유 현황과 성과
const held = {};
if (d.mode === 'LIVE') {
  const items = (($('보유 종목').first().json.result || {}).items) || [];
  for (const h of items) held[String(h.symbol).toUpperCase()] = { qty: Number(h.quantity), avg: Number(h.averagePurchasePrice) };
}
let value = st.cash;
const posLines = [];
for (const [s, m] of Object.entries(st.managed)) {
  const lp = d.last[s], pc = d.prevClose[s];
  let qty, entry;
  if (d.mode === 'DRY') { qty = m.qty; entry = m.entry; }
  else {
    const h = held[s] || { qty: 0, avg: NaN };
    qty = Math.max(0, h.qty - (m.preQty || 0));
    entry = (m.preQty || 0) === 0 && h.avg > 0 ? h.avg : m.entry;
    // 오늘 산 종목은 보유 조회 이후에 주문해서 아직 수량이 안 보여요. 주문 금액으로 계산해요.
    if (m.boughtOn === d.etDate && !(qty > 0 && d.undo.every(u => u.symbol !== s))) { qty = 0; entry = m.entry; }
  }
  // 방금 일부만 판 종목은 보유 조회가 주문 전이라, 판 수량을 빼고 계산해요.
  if (d.mode === 'LIVE' && d.hasLiveOrders) d.undo.forEach((u, i) => { if (u.partQty && u.symbol === s && !failed.has(i)) qty = Math.max(0, qty - u.partQty); });
  const isNew = m.boughtOn === d.etDate;
  if (lp > 0 && qty > 0) value += qty * lp;
  if (isNew && d.mode === 'LIVE') {
    const amt = d.undo.find(u => u.type === 'BUY' && u.symbol === s);
    if (amt) value += amt.amount;
  }
  const pk = remoteOk ? cfg.PICKS.find(p => String(p.symbol).toUpperCase() === s) : null;
  const tpPct = pk && Number(pk.takeProfitPct) >= 3 && Number(pk.takeProfitPct) <= 1000 ? Number(pk.takeProfitPct) : cfg.TAKE_PROFIT_PCT;
  const stop = pk && Number(pk.stopPrice) > 0 ? Number(pk.stopPrice) : entry * (1 - m.stopPct / 100), tp = entry * (1 + tpPct / 100);
  posLines.push(`- ${s}${isNew ? ' (오늘 매수)' : ''} | 매수가 ${r2(entry)} | 현재가 ${lp} (${pct((lp / entry - 1) * 100)}) | 손절 ${r2(stop)} / 익절 ${r2(tp)}`);
}
lines.push('');
lines.push('[보유]');
lines.push(...(posLines.length ? posLines : ['- 없음']));
if (st.pending.length) lines.push(`매수 대기: ${st.pending.map(p => p.symbol).join(', ')}`);

const ret = (value / cfg.START_CAPITAL - 1) * 100;
let bench = '';
if (st.bench && d.last[cfg.BENCHMARK] > 0) bench = ` vs ${cfg.BENCHMARK} ${pct((d.last[cfg.BENCHMARK] / st.bench.start - 1) * 100)} (${st.bench.date}부터)`;
lines.push('');
lines.push(`[성과] 평가금액 약 $${r2(value)} (${pct(ret)})${bench}`);
lines.push(`봇 현금 $${r2(st.cash)} · v3.1`);

st.history = (st.history || []).filter(h => h.date !== d.etDate).slice(-60);
st.history.push({ date: d.etDate, value: r2(value) });

// 텔레그램은 주문이 있었거나, 테스트이거나, 하루 첫 점검(동부 9:40대)·마지막 점검(14:50대)일 때만 보내요.
const summarySlot = (d.etHM >= 940 && d.etHM < 945) || (d.etHM >= 1450 && d.etHM < 1455); // 5분·10분 점검 모두 하루 한 번씩만
// 주문 실패만 있는 실행은 그날 처음 한 번만 알려요 (휴장일에 10분마다 울리지 않게).
const firstFailToday = failCount > 0 && st.failDay !== d.etDate;
if (failCount > 0) st.failDay = d.etDate;
const send = okCount > 0 || (!d.hasLiveOrders && d.orders.length > 0) || firstFailToday || d.manualTest || summarySlot || d.etHM === undefined;
return send ? [{ json: { text: lines.join('\n') } }] : [];
