// 매매 판단: 손절·익절·교체 매도와 신규 매수를 결정해요.
const base = $('설정').first().json;
const remoteItem = $('종목 파일').first();
const remote = (remoteItem && remoteItem.json) || {};
const remoteOk = typeof remote.WEEK === 'string' && Array.isArray(remote.PICKS);
const cfg = { ...base, ...(remoteOk ? { WEEK: remote.WEEK, PICKS: remote.PICKS, NOTE: remote.NOTE || '' } : {}) };
cfg.PICKS = (cfg.PICKS || []).filter(p => p && /^[A-Za-z0-9.\-]{1,10}$/.test(String(p.symbol)) && Number(p.amount) >= 1 && Number(p.amount) <= 1000 && Number(p.stopPct) >= 3 && Number(p.stopPct) <= 20);
const st = $getWorkflowStaticData('global');
const mode = cfg.DRY_RUN ? 'DRY' : 'LIVE';

// 모의 ↔ 실제 모드가 바뀌면 기록을 새로 시작해요.
if (st.mode !== mode) {
  for (const k of Object.keys(st)) delete st[k];
  st.mode = mode;
}
st.managed = st.managed || {};
st.pending = st.pending || [];
if (st.cash === undefined) st.cash = cfg.START_CAPITAL;

const num = v => (v === null || v === undefined || v === '' ? NaN : Number(v));
const r2 = v => Math.round(v * 100) / 100;
const pct = v => (v >= 0 ? '+' : '') + v.toFixed(2) + '%';
const trunc6 = v => Math.floor(v * 1e6 + 1e-6) / 1e6;
const FEE = (cfg.FEE_PCT === undefined ? 0.2 : Number(cfg.FEE_PCT)) / 100; // 수수료 여유분
const floor2 = v => Math.floor(v * 100 + 1e-6) / 100;
const etDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
// 미국 동부 기준 10:00 전이면 장 초반(개장 후 30분)이에요. 이때는 파는 것만 하고, 사는 건 기본으로 다음 실행으로 미뤄요.
const etHM = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date()).replace(':', ''));
const openRun = etHM >= 930 && etHM < 1000;

// 시세: 전일 종가(완성된 마지막 일봉)와 현재가
const syms = $('종목 목록').all().map(i => i.json.symbol);
const candleItems = $('일봉').all();
const prevClose = {};
syms.forEach((s, i) => {
  const candles = (candleItems[i] && candleItems[i].json && candleItems[i].json.result && candleItems[i].json.result.candles) || [];
  const done = candles.find(c => String(c.timestamp).slice(0, 10) < etDate);
  if (done) prevClose[s] = num(done.closePrice);
});
// 비교 기준(QQQ) 시작점: 종목 파일의 BENCH_DATE가 있으면 그날 QQQ 종가로 고정해요 (원금을 넣은 날과 맞추려고)
const benchDate = remoteOk && /^\d{4}-\d{2}-\d{2}$/.test(String(remote.BENCH_DATE || '')) ? String(remote.BENCH_DATE) : null;
if (benchDate && !(st.bench && st.bench.date === benchDate && st.bench.fixed)) {
  const bi = syms.indexOf(String(cfg.BENCHMARK).toUpperCase());
  const bc = ((candleItems[bi] && candleItems[bi].json && candleItems[bi].json.result && candleItems[bi].json.result.candles) || []).find(c => String(c.timestamp).slice(0, 10) === benchDate);
  if (bc && num(bc.closePrice) > 0) st.bench = { start: num(bc.closePrice), date: benchDate, fixed: true };
}
const last = {};
for (const p of ($('현재가').first().json.result || [])) last[String(p.symbol).toUpperCase()] = num(p.lastPrice);

// 정규장 시간(동부 9:35~15:00, 소수점·금액 주문 마감 1시간 전까지)이 아니면 아무것도 안 하고 조용히 끝내요.
const etDow = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short' }).format(new Date());
// 미국 휴장일(뉴욕증권거래소)에는 쉬어요. 해가 바뀌면 다음 해 날짜를 추가해요.
const HOLIDAYS = ['2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31', '2027-06-18', '2027-07-05', '2027-09-06', '2027-11-25', '2027-12-24'];
const inWindow = !['Sat', 'Sun'].includes(etDow) && !HOLIDAYS.includes(etDate) && etHM >= 935 && etHM < 1500;
const isTestRun = typeof $execution !== 'undefined' && $execution.mode === 'test';
if (!inWindow && !isTestRun) return [{ json: { mode, tag: mode === 'DRY' ? '모의' : '실제', etDate, etHM, orders: [], hasLiveOrders: false, orderLines: [], notes: [], undo: [], last, prevClose, quiet: true } }];

// 실제 계좌 보유 수량 (봇이 산 종목만 관리하고, 원래 갖고 있던 주식은 건드리지 않아요)
const held = {};
const holdItems = (($('보유 종목').first().json.result || {}).items) || [];
for (const h of holdItems) held[String(h.symbol).toUpperCase()] = { qty: num(h.quantity), avg: num(h.averagePurchasePrice) };

const orders = [];
const notes = [];
const sellSet = new Set();

// 처음 실행 때: 이전 봇이 이미 산 종목을 이어받아요 (설정의 ADOPT 목록)
if (mode === 'LIVE' && !st.adopted && Array.isArray(cfg.ADOPT) && cfg.ADOPT.length) {
  st.adopted = true;
  let spent = 0;
  for (const raw of cfg.ADOPT) {
    const s = String(raw).toUpperCase();
    const h = held[s];
    if (!h || !(h.qty > 0) || !(h.avg > 0)) continue;
    const pick = (cfg.PICKS || []).find(p => String(p.symbol).toUpperCase() === s);
    st.managed[s] = { stopPct: pick ? Number(pick.stopPct) : 8, entry: h.avg, boughtOn: 'adopted', preQty: 0 };
    spent += h.qty * h.avg * (1 + FEE);
  }
  st.cash = Math.round((cfg.START_CAPITAL - spent) * 100) / 100;
  // 주차는 비워 둬서 아래 '새 주차' 단계가 종목 파일 기준으로 교체 매도·매수 대기를 정하게 해요
  st.week = null; st.pending = [];
  if (last[cfg.BENCHMARK] > 0 && !st.bench) st.bench = { start: last[cfg.BENCHMARK], date: etDate };
  notes.push(`🤝 이전 봇 종목 이어받음: ${Object.keys(st.managed).join(', ') || '없음'} (봇 현금 $${st.cash})`);
}

function position(sym) {
  const m = st.managed[sym];
  if (!m) return null;
  if (mode === 'DRY') return { qty: m.qty, entry: m.entry };
  const h = held[sym] || { qty: 0, avg: NaN };
  const qty = trunc6(h.qty - (m.preQty || 0));
  const entry = (m.preQty || 0) === 0 && h.avg > 0 ? h.avg : m.entry;
  return { qty, entry };
}


// 1) 새 주차: 이번 주 종목에서 빠진 보유 종목은 교체 매도, 새 종목은 매수 대기
if (!remoteOk) notes.push('⚠️ GitHub 종목 파일을 못 읽었어요. 새 매수 없이 손절·익절 판정만 했어요.');
if (remoteOk && st.week !== cfg.WEEK) {
  const picks = cfg.PICKS.filter(p => p.sell !== true).map(p => ({ symbol: p.symbol.toUpperCase(), amount: Number(p.amount), stopPct: Number(p.stopPct) }));
  const pickSyms = picks.map(p => p.symbol);
  for (const s of Object.keys(st.managed)) {
    if (!pickSyms.includes(s)) { sellSet.add(s); notes.push(`🔁 ${s}: 이번 주 종목에서 빠져서 교체 매도`); }
  }
  for (const p of picks) {
    if (st.managed[p.symbol]) { st.managed[p.symbol].stopPct = p.stopPct; notes.push(`⏸ ${p.symbol}: 1주 더 보유 (손절률 ${p.stopPct}%)`); }
  }
  st.pending = picks.filter(p => !st.managed[p.symbol]);
  st.week = cfg.WEEK;
  notes.push(`🗓 새 주차 시작: ${cfg.WEEK}`);
}

// 이전 실행에서 '오르는 중이라 보류'한 매도는 계속 이어가요
const hardSell = new Set();
st.toSell = st.toSell || {}; st.peak = st.peak || {};
for (const s of Object.keys(st.toSell)) {
  if (!st.managed[s]) { delete st.toSell[s]; continue; }
  if (!sellSet.has(s)) { sellSet.add(s); notes.push(`⏳ ${s}: 이전에 정한 매도 이어서 진행`); }
}

// 2) 손절·익절 판정 (전일 종가 기준, 오늘 산 종목은 제외)
//    종목 파일에서 종목별로 바꿀 수 있어요: takeProfitPct(익절 %), stopPrice(손절 가격, 수익 잠그기용), sell:true(다음 실행 때 매도)
const pickOf = (s) => (remoteOk ? cfg.PICKS.find(p => String(p.symbol).toUpperCase() === s) : null) || null;
for (const s of Object.keys(st.managed)) {
  const m = st.managed[s];
  const pk = pickOf(s);
  if (pk && Number(pk.stopPct) > 0) m.stopPct = Number(pk.stopPct);
  if (sellSet.has(s)) continue;
  if (pk && pk.sell === true) { sellSet.add(s); notes.push(`🧠 ${s}: Claude 판단으로 매도${pk.why ? ' (' + String(pk.why).slice(0, 80) + ')' : ''}`); continue; }
  if (m.boughtOn === etDate) continue;
  const pos = position(s);
  const pc = prevClose[s];
  if (!pos || !(pc > 0) || !(pos.entry > 0)) { notes.push(`⚠️ ${s}: 시세나 매수가를 못 읽어서 판정 보류`); continue; }
  const chg = (pc / pos.entry - 1) * 100;
  const tp = pk && Number(pk.takeProfitPct) >= 3 && Number(pk.takeProfitPct) <= 1000 ? Number(pk.takeProfitPct) : cfg.TAKE_PROFIT_PCT;
  const stopAt = pk && Number(pk.stopPrice) > 0 ? Number(pk.stopPrice) : pos.entry * (1 - m.stopPct / 100);
  if (chg >= tp) { sellSet.add(s); notes.push(`🎯 ${s}: 익절 (전일 종가 ${pc}, 매수가 대비 ${pct(chg)}) → 새 종목 지정 필요`); }
  else if (pc < stopAt) { sellSet.add(s); hardSell.add(s); notes.push(`🛑 ${s}: ${chg >= 0 ? '수익 지키기 매도' : '손절'} (전일 종가 ${pc} < ${r2(stopAt)}, 매수가 대비 ${pct(chg)}) → 새 종목 지정 필요`); }
}

// 3) 매도 주문 (매도를 먼저 내요)
//    손절은 바로 팔아요. 익절·판단·교체 매도는 전일 종가보다 2% 넘게 오른 채로 계속 오르고 있으면 보류하고,
//    그날 최고가(실행 때 본 가격 기준)에서 1.5% 밀리거나 그날 마지막 실행 무렵(동부 14:40 이후)이 되면 팔아요.
//    종목 파일에서 sellNow:true면 바로, trailPct로 밀림 기준을 바꿀 수 있어요.
const lastRun = etHM >= 1440; // 그날 마지막 실행 무렵(동부 14:40 이후)
for (const s of sellSet) {
  const pk = pickOf(s) || {};
  const lp0 = last[s], pc0 = prevClose[s];
  if (!hardSell.has(s) && pk.sellNow !== true && !lastRun && lp0 > 0 && pc0 > 0 && lp0 >= pc0 * 1.02) {
    const pkd = st.peak[s] && st.peak[s].d === etDate ? st.peak[s].hi : 0;
    const hi = Math.max(pkd, lp0);
    st.peak[s] = { d: etDate, hi };
    const trail = Number(pk.trailPct) > 0 && Number(pk.trailPct) <= 10 ? Number(pk.trailPct) : 1.5;
    if (lp0 >= hi * (1 - trail / 100)) { st.toSell[s] = true; notes.push(`📈 ${s}: 오르는 중이라 매도 보류 (현재 ${lp0}, 오늘 최고 ${hi}, ${trail}% 밀리면 매도)`); continue; }
  }
  const pos = position(s);
  const price = last[s] > 0 ? last[s] : (prevClose[s] > 0 ? prevClose[s] : pos && pos.entry);
  if (!pos || !(pos.qty > 0)) { notes.push(`⚠️ ${s}: 매도할 수량이 없어요 (아직 체결 전일 수 있음)`); continue; }
  orders.push({ symbol: s, side: 'SELL', orderType: 'MARKET', quantity: String(trunc6(pos.qty)), clientOrderId: `${etDate}-${s}-S`.slice(0, 36), _est: r2(pos.qty * price * (1 - FEE)), _entry: pos.entry, _price: price });
}

// 3-2) 일부만 팔기: 종목 파일에 sellPct(10~90)와 sellPctId(한 번만 실행하려고 붙이는 이름)가 같이 있으면 그 비율만 팔고 나머지는 계속 보유해요.
//      같은 sellPctId는 한 번만 실행해요. 주문이 실패하면 '결과 정리'가 표시를 되돌려서 다음 실행 때 다시 시도해요.
for (const s of Object.keys(st.managed)) {
  const pk = pickOf(s), m = st.managed[s];
  if (!pk || pk.sellPct === undefined || sellSet.has(s)) continue;
  const pctSell = Number(pk.sellPct), id = String(pk.sellPctId || '');
  if (!(pctSell >= 10 && pctSell <= 90) || !id) { notes.push(`⚠️ ${s}: 일부 매도 설정이 잘못돼서 건너뜀 (sellPct 10~90, sellPctId 필요)`); continue; }
  if (m.partDone === id || m.boughtOn === etDate) continue;
  const pos = position(s), lp = last[s];
  if (!pos || !(pos.qty > 0) || !(lp > 0)) { notes.push(`⚠️ ${s}: 수량이나 시세를 못 읽어서 일부 매도 보류`); continue; }
  const q = trunc6(pos.qty * pctSell / 100);
  if (!(q * lp >= 1) || !((pos.qty - q) * lp >= 1)) { notes.push(`⚠️ ${s}: 금액이 너무 작아서 일부 매도 건너뜀`); continue; }
  orders.push({ symbol: s, side: 'SELL', orderType: 'MARKET', quantity: String(q), clientOrderId: `${etDate}-${s}-P`.slice(0, 36), _est: r2(q * lp * (1 - FEE)), _entry: pos.entry, _price: lp, _part: id });
  notes.push(`✂️ ${s}: ${pctSell}%만 매도하고 나머지는 보유${pk.why ? ' (' + String(pk.why).slice(0, 80) + ')' : ''}`);
}

// 4) 매수 주문: 현재가가 전일 종가 ±5% 안일 때만
const stillPending = [];
for (const p of st.pending) {
  const s = p.symbol;
  // 종목 파일에서 빠졌거나 sell 표시가 된 대기 종목은 매수를 취소해요 (Claude가 악재를 보고 뺀 경우)
  if (remoteOk && (!pickOf(s) || pickOf(s).sell === true)) { notes.push(`🗑 ${s}: 종목 파일에서 빠져서 매수 취소`); continue; }
  const pc = prevClose[s], lp = last[s];
  if (!(pc > 0) || !(lp > 0)) { stillPending.push(p); notes.push(`⚠️ ${s}: 시세를 못 읽어서 매수 보류`); continue; }
  const band = (lp / pc - 1) * 100;
  if (Math.abs(band) > cfg.BUY_BAND_PCT) { stillPending.push(p); notes.push(`⏳ ${s}: 전일 종가 대비 ${pct(band)} (±${cfg.BUY_BAND_PCT}% 밖) → 다음 실행 때 재판정`); continue; }
  // Claude가 종목 파일에서 정하는 매수 조건: maxUpPct(전일 대비 이만큼 넘게 오르면 기다림), maxPrice(이 가격 넘으면 기다림), openBuy(장 초반 30분에도 살지)
  const bp = pickOf(s) || {};
  if (openRun && bp.openBuy !== true) { stillPending.push(p); notes.push(`🌅 ${s}: 장 초반이라 매수는 다음 실행 때 (현재 ${pct(band)})`); continue; }
  if (Number(bp.maxUpPct) >= 0 && Number(bp.maxUpPct) <= 20 && band > Number(bp.maxUpPct)) { stillPending.push(p); notes.push(`⏳ ${s}: 전일 대비 ${pct(band)} > 기준 +${Number(bp.maxUpPct)}% → 다음 실행 때 재판정`); continue; }
  if (Number(bp.maxPrice) > 0 && lp > Number(bp.maxPrice)) { stillPending.push(p); notes.push(`⏳ ${s}: 현재가 ${lp} > 매수 상한 ${Number(bp.maxPrice)} → 다음 실행 때 재판정`); continue; }
  const cashAfterSells = st.cash + orders.filter(o => o.side === 'SELL').reduce((a, o) => a + (o._est || 0), 0) - orders.filter(o => o.side === 'BUY').reduce((a, o) => a + Number(o.orderAmount) * (1 + FEE), 0);
  const amount = floor2(Math.min(p.amount, cashAfterSells / (1 + FEE)));
  if (!(amount >= 1)) { stillPending.push(p); notes.push(`⚠️ ${s}: 봇 원금 잔액 부족 ($${r2(cashAfterSells)})`); continue; }
  orders.push({ symbol: s, side: 'BUY', orderType: 'MARKET', orderAmount: amount.toFixed(2), clientOrderId: `${etDate}-${s}-B`.slice(0, 36), _price: lp, _band: band, _stopPct: p.stopPct });
}
st.pending = stillPending;

// 5) 장부 반영 (실제 모드는 주문 실패 시 '결과 정리'에서 되돌려요)
const undo = [];
for (const o of orders) {
  if (o._part) {
    const m = st.managed[o.symbol];
    undo.push({ type: 'SELL', symbol: o.symbol, managed: { ...m }, est: o._est, partQty: Number(o.quantity) });
    st.cash = r2(st.cash + o._est);
    m.partDone = o._part;
    if (mode === 'DRY') m.qty -= Number(o.quantity);
  } else if (o.side === 'SELL') {
    undo.push({ type: 'SELL', symbol: o.symbol, managed: st.managed[o.symbol], est: o._est });
    st.cash = r2(st.cash + o._est);
    delete st.managed[o.symbol];
  } else {
    const amt = Number(o.orderAmount);
    const cost = r2(amt * (1 + FEE));
    undo.push({ type: 'BUY', symbol: o.symbol, pending: { symbol: o.symbol, amount: amt, stopPct: o._stopPct }, amount: cost });
    st.cash = r2(st.cash - cost);
    st.managed[o.symbol] = {
      stopPct: o._stopPct, entry: o._price, boughtOn: etDate,
      preQty: mode === 'LIVE' ? ((held[o.symbol] && held[o.symbol].qty) || 0) : 0,
      qty: mode === 'DRY' ? amt / o._price : undefined,
    };
  }
}
if (!st.bench && Object.keys(st.managed).length > 0 && last[cfg.BENCHMARK] > 0) st.bench = { start: last[cfg.BENCHMARK], date: etDate };

const tag = mode === 'DRY' ? '모의' : '실제';
const orderLines = orders.map(o => o.side === 'BUY'
  ? `🟢 매수 ${o.symbol} $${o.orderAmount} (현재가 ${o._price}, 전일 종가 대비 ${pct(o._band)}, 손절 ${o._stopPct}%)`
  : `🔴 매도 ${o.symbol} ${o.quantity}주 (현재가 ${o._price}, 약 $${o._est})`);

const apiOrders = orders.map(o => {
  const b = { symbol: o.symbol, side: o.side, orderType: o.orderType, clientOrderId: o.clientOrderId };
  if (o.quantity) b.quantity = o.quantity; else b.orderAmount = o.orderAmount;
  return b;
});

// 안전장치: n8n 화면에서 '테스트 실행'을 누른 경우엔 기록이 저장되지 않으므로 실제 주문을 절대 내지 않아요.
const manualTest = typeof $execution !== 'undefined' && $execution.mode === 'test';
const hasLiveOrders = mode === 'LIVE' && apiOrders.length > 0 && !manualTest;
if (mode === 'LIVE' && manualTest && apiOrders.length) notes.unshift('🧪 테스트 실행이라 실제 주문은 내지 않았어요 (예약 실행 때만 주문)');

return [{ json: { mode, tag: manualTest ? tag + '·테스트' : tag, etDate, etHM, manualTest, orders: apiOrders, hasLiveOrders, orderLines, notes, undo, last, prevClose } }];
