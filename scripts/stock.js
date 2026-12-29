// 지역별 기존 아파트 세대수 다시 만들기 (해마다 9월쯤 새 파일이 나온다)
// 1. https://www.data.go.kr/data/15106861/fileData.do 에서 CSV를 받는다
// 2. node scripts/stock.js <받은 CSV> <담은 사용승인일의 마지막 날 YYYY-MM-DD> <포털 수정일 YYYY-MM-DD>
const fs = require('fs');
const path = require('path');
const stock = require('../lib/stock');
const regions = require('../data/regions.json');

const [file, asOf, updated] = process.argv.slice(2);
if (!file) { console.error('사용: node scripts/stock.js <CSV> <기준일> <포털 수정일>'); process.exit(1); }
const csv = new TextDecoder('euc-kr').decode(fs.readFileSync(file)); // 포털 파일은 CP949
const data = stock.validate({ asOf, updated, source: 'https://www.data.go.kr/data/15106861/fileData.do', regions: stock.aggregate(csv, regions) }, regions);
fs.writeFileSync(path.join(__dirname, '../data/housing-stock.json'), `${JSON.stringify(data, null, 2)}\n`);
console.log(`${Object.keys(data.regions).length}개 지역, 아파트 ${Object.values(data.regions).reduce((a, b) => a + b, 0).toLocaleString()}세대`);
