// ================== 기본 설정 ==================
// 종목(WEEK, PICKS)은 GitHub의 picks.json에서 매일 밤 읽어와요. 여기서는 고칠 필요 없어요.
const CONFIG = {
  DRY_RUN: false,           // true = 모의 실행(실제 주문 안 나감), false = 실제 주문
  ADOPT: ['MU', 'ORCL'],    // 처음 실행 때 이어받을 종목 (이전 봇이 산 것)
  TAKE_PROFIT_PCT: 10,      // 전일 종가가 매수가 대비 +10% 이상이면 익절
  BUY_BAND_PCT: 5,          // 현재가가 전일 종가 ±5% 안일 때만 매수
  START_CAPITAL: 100,       // 원금($)
  BENCHMARK: 'QQQ',         // 비교 기준
  FEE_PCT: 0.2,             // 수수료 여유분(%)
};
// ===============================================
return [{ json: CONFIG }];
