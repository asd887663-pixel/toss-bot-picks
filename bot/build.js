// Builds the importable n8n workflow JSON from src/*.js
const fs = require('fs');
const path = require('path');
const src = n => fs.readFileSync(path.join(__dirname, 'src', n + '.js'), 'utf8');

const BASE = 'https://openapi.tossinvest.com';
const PICKS_URL = process.env.PICKS_URL || 'https://raw.githubusercontent.com/asd887663-pixel/toss-bot-picks/main/picks.json';
const CRED = { oAuth2Api: { name: '토스증권 OpenAPI' } };
const ACCOUNT_HEADER = { name: 'X-Tossinvest-Account', value: "={{ $('계좌 조회').first().json.result[0].accountSeq }}" };

let x = 0;
const pos = () => [(x++) * 220, 300];
const code = (name, file) => ({ name, type: 'n8n-nodes-base.code', typeVersion: 2, position: pos(), parameters: { jsCode: src(file) } });
const http = (name, extra, more = {}) => ({
  name, type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: pos(), credentials: CRED, ...more,
  parameters: { authentication: 'genericCredentialType', genericAuthType: 'oAuth2Api', options: {}, ...extra },
});

const nodes = [
  { name: '매일 00:05 (화~토)', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, position: [-220, 200],
    parameters: { rule: { interval: [{ field: 'cronExpression', expression: '*/10 22,23 * * 1-5' }, { field: 'cronExpression', expression: '*/10 0-4 * * 2-6' }] } } },
  { name: '테스트 실행', type: 'n8n-nodes-base.manualTrigger', typeVersion: 1, position: [-220, 400], parameters: {} },
  code('설정', 'settings'),
  { name: '종목 파일', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: pos(), onError: 'continueRegularOutput',
    parameters: { method: 'GET', url: PICKS_URL, sendQuery: true, queryParameters: { parameters: [{ name: 't', value: '={{ Date.now() }}' }] },
      options: { response: { response: { responseFormat: 'json' } } } } },
  http('계좌 조회', { method: 'GET', url: BASE + '/api/v1/accounts' }),
  http('보유 종목', { method: 'GET', url: BASE + '/api/v1/holdings', sendHeaders: true, headerParameters: { parameters: [ACCOUNT_HEADER] } }),
  code('종목 목록', 'symbols'),
  http('일봉', { method: 'GET', url: BASE + '/api/v1/candles', sendQuery: true, queryParameters: { parameters: [
    { name: 'symbol', value: '={{ $json.symbol }}' }, { name: 'interval', value: '1d' }, { name: 'count', value: '5' }, { name: 'adjusted', value: 'true' }] } }),
  http('현재가', { method: 'GET', url: BASE + '/api/v1/prices', sendQuery: true, queryParameters: { parameters: [
    { name: 'symbols', value: "={{ $('종목 목록').first().json.all }}" }] } }, { executeOnce: true }),
  code('매매 판단', 'decide'),
  { name: '실제 주문 있음?', type: 'n8n-nodes-base.if', typeVersion: 2, position: pos(), parameters: {
    conditions: { options: { caseSensitive: true, leftValue: '', typeValidation: 'loose' }, combinator: 'and',
      conditions: [{ id: 'live', leftValue: '={{ $json.hasLiveOrders }}', rightValue: true, operator: { type: 'boolean', operation: 'true', singleValue: true } }] },
    options: {} } },
  { name: '주문 나누기', type: 'n8n-nodes-base.code', typeVersion: 2, position: [x * 220, 150], parameters: {
    jsCode: "return $('매매 판단').first().json.orders.map(o => ({ json: o }));" } },
  http('주문 실행', { method: 'POST', url: BASE + '/api/v1/orders', sendHeaders: true, headerParameters: { parameters: [ACCOUNT_HEADER] },
    sendBody: true, specifyBody: 'json', jsonBody: '={{ JSON.stringify($json) }}',
    options: { response: { response: { neverError: true } }, batching: { batch: { batchSize: 1, batchInterval: 500 } } } },
    { onError: 'continueRegularOutput' }),
  code('결과 정리', 'report'),
  { name: '텔레그램 알림', type: 'n8n-nodes-base.telegram', typeVersion: 1.2, position: pos(), credentials: { telegramApi: { name: 'Telegram account' } },
    parameters: { chatId: '여기에_채팅ID_입력', text: '={{ $json.text }}', additionalFields: { appendAttribution: false } } },
];
x++;
nodes.find(n => n.name === '주문 나누기').position = [nodes.find(n => n.name === '실제 주문 있음?').position[0] + 220, 120];
nodes.find(n => n.name === '주문 실행').position = [nodes.find(n => n.name === '실제 주문 있음?').position[0] + 440, 120];

const link = (...names) => names.slice(0, -1).reduce((acc, n, i) => {
  (acc[n] = acc[n] || { main: [[]] }).main[0].push({ node: names[i + 1], type: 'main', index: 0 });
  return acc;
}, {});
const connections = {
  ...link('설정', '종목 파일', '계좌 조회', '보유 종목', '종목 목록', '일봉', '현재가', '매매 판단', '실제 주문 있음?'),
  ...link('주문 나누기', '주문 실행', '결과 정리', '텔레그램 알림'),
};
connections['매일 00:05 (화~토)'] = { main: [[{ node: '설정', type: 'main', index: 0 }]] };
connections['테스트 실행'] = { main: [[{ node: '설정', type: 'main', index: 0 }]] };
connections['실제 주문 있음?'] = { main: [
  [{ node: '주문 나누기', type: 'main', index: 0 }],
  [{ node: '결과 정리', type: 'main', index: 0 }],
] };

const wf = { name: '토스 자동매매 봇 v3', nodes, connections, active: false, pinData: {},
  settings: { executionOrder: 'v1', timezone: 'Asia/Seoul', saveManualExecutions: true } };
fs.writeFileSync(path.join(__dirname, 'toss-bot-workflow.json'), JSON.stringify(wf, null, 2));
console.log('nodes:', nodes.length);
