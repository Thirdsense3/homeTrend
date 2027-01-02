"""단지·면적별 공동주택 공시가격 자료 만들기 (로드맵 32번). 해마다 새 파일이 나오면 손으로 실행한다.

  1. https://www.data.go.kr/data/3073746/fileData.do 에서 올해 zip과, '주기성 과거 데이터'에서 지난해 zip을 받는다 (각각 약 150MB, 풀지 않는다)
  2. 배포본이나 빌드 산출물의 data/region/*.json 폴더를 준비한다 (단지와 지번 목록)
  3. python3 scripts/official_price.py --now 올해.zip --before 지난해.zip --regions dist/data/region --updated 포털수정일(YYYY-MM-DD)

자료: 국토교통부 '주택 공시가격 정보' (이용허락범위 제한 없음). 호별 가격을 동+지번+전용면적으로 묶어 최저·중간·최고만 남긴다.
지난해 가격은 같은 호(지번·단지코드·동·호·면적)를 찾은 것만 중간값으로 적는다. 재산세 과세표준상한과 종부세 세부담상한 계산에 쓴다.
"""
import argparse, collections, csv, glob, io, json, os, re, statistics, zipfile

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
SOURCE = 'https://www.data.go.kr/data/3073746/fileData.do'
HEAD = ['기준연도', '기준월', '법정동코드', '도로명주소', '시도', '시군구', '읍면', '동리', '특수지코드', '본번', '부번', '특수지명', '단지명', '동명', '호명', '전용면적', '공시가격', '단지코드']
# 화성시는 2026년에 구가 생겼지만 파일은 옛 코드다. 네 구 중 그 동·지번의 단지가 있는 곳에 붙인다
OLD_CODES = {'41590': ['41591', '41593', '41595', '41597']}
# 파일이 나온 뒤 이름이 바뀐 동. 옛 이름으로 못 찾을 때만 새 이름으로 찾는다 (지번과 단지명이 같은 것을 확인, 2027-01-02)
RENAMED = {('41590', '오산동'): '여울동'}


def rows(path, prefixes):
    """zip 안의 가장 큰 CSV(전국)에서 필요한 지역의 행만"""
    with zipfile.ZipFile(path) as z:
        info = max(z.infolist(), key=lambda i: i.file_size)
        with z.open(info) as f:
            head = next(csv.reader([f.readline().decode('utf-8-sig')]))
            if head[:len(HEAD)] != HEAD: raise SystemExit(f'머리글이 다릅니다: {head}')
            # 앞의 두 칸("2026","01",) 뒤가 법정동코드다. 1,500만 행이라 바이트로 먼저 거른다
            want = re.compile(rb'^"(\d{4})","\d{1,2}","(?:' + b'|'.join(p.encode() for p in sorted(prefixes)) + rb')')
            keep = io.StringIO(''.join(line.decode('utf-8') for line in f if want.match(line)))
    yield from csv.reader(keep)


def unit(r):
    """(지역, '동|지번', 면적×100, 호). 한 지번에 동·호가 같은 다른 단지가 있어(드물다) 호는 단지코드까지 본다"""
    dong = f'{r[6]} {r[7]}'.strip()
    jibun = ('산' if r[8] == '1' else '') + r[9] + (f'-{r[10]}' if r[10] not in ('', '0') else '')
    return r[2][:5], f'{dong}|{jibun}', round(float(r[15]) * 100), (r[17], r[13], r[14])


def listing(folder):
    """{ 지역 코드: {'동|지번'} }. 지역 파일의 apts는 [동, 단지명, 준공, 지번]"""
    out = {}
    for path in glob.glob(os.path.join(folder, '*.json')):
        code = os.path.basename(path)[:5]
        out[code] = {f'{a[0]}|{a[3]}' for a in json.load(open(path, encoding='utf-8'))['apts'] if a[3]}
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--now', required=True)
    ap.add_argument('--before', required=True)
    ap.add_argument('--regions', required=True)
    ap.add_argument('--updated', required=True, help='포털 수정일')
    a = ap.parse_args()
    if not re.fullmatch(r'\d{4}-\d{2}-\d{2}', a.updated): raise SystemExit('--updated는 YYYY-MM-DD')
    want = listing(a.regions)
    codes = {r['code'] for r in json.load(open(os.path.join(ROOT, 'data/regions.json'), encoding='utf-8'))}
    if set(want) != codes: raise SystemExit(f'지역 파일이 맞지 않습니다: {sorted(set(want) ^ codes)}')
    prefixes = codes | set(OLD_CODES)

    def read(path):
        years, out = set(), {}
        for r in rows(path, prefixes):
            code, place, area, ho = unit(r)
            years.add(r[0])
            dong, jibun = place.split('|')
            places = [place] + ([f'{RENAMED[code, dong]}|{jibun}'] if (code, dong) in RENAMED else [])
            code, place = next(((c, p) for p in places for c in OLD_CODES.get(code, [code]) if p in want.get(c, ())), (None, None))
            if not code: continue
            price = int(r[16]) / 10000  # 만원
            if out.setdefault((code, place, area, ho), price) != price: raise SystemExit(f'같은 호에 다른 가격이 있습니다: {code} {place} {ho}')
        if len(years) != 1: raise SystemExit(f'기준연도가 하나가 아닙니다: {years}')
        return int(years.pop()), out

    year, now = read(a.now)
    last, before = read(a.before)
    if last != year - 1: raise SystemExit(f'지난해 파일이 아닙니다: {last} → {year}')
    groups = collections.defaultdict(list)
    for (code, place, area, ho), price in now.items(): groups[code, place, area].append((price, before.get((code, place, area, ho))))
    regions = {c: {} for c in sorted(codes)}
    for (code, place, area), g in sorted(groups.items()):
        ps = [p for p, _ in g]
        old = [b for _, b in g if b]
        # 지난해 값을 찾은 호가 절반이 안 되면 비운다 (0). 새로 지은 단지이거나 동·호 표기가 바뀐 것이다
        prev = round(statistics.median(old)) if len(old) * 2 >= len(g) else 0
        regions[code].setdefault(place, []).append([area, round(min(ps)), round(statistics.median(ps)), round(max(ps)), len(g), prev])
    head = {'v': 1, 'year': year, 'updated': a.updated, 'source': SOURCE, 'license': '이용허락범위 제한 없음(국토교통부)'}
    lines = ',\n'.join(f'"{c}":{json.dumps(v, ensure_ascii=False, separators=(",", ":"))}' for c, v in regions.items())
    with open(os.path.join(ROOT, 'data/official-prices.json'), 'w', encoding='utf-8') as f:
        f.write(json.dumps(head, ensure_ascii=False)[:-1] + ',"regions":{\n' + lines + '\n}}\n')
    for c in sorted(codes): print(c, f'지번 {len(regions[c])}/{len(want[c])}곳')
    print(f'{year}년, 지번 {sum(len(v) for v in regions.values()):,}/{sum(len(v) for v in want.values()):,}곳, 면적 {len(groups):,}개')


if __name__ == '__main__': main()
