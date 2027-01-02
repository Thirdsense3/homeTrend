"""서울 단지별 관리비(일부 항목)와 주차 대수 자료 만들기 (로드맵 38번). 달마다 새 파일이 나오면 손으로 실행한다.

  1. https://data.seoul.go.kr/dataList/OA-15822/S/1/datasetView.do 에서 최근 12개월 csv를 받아 한 폴더에 YYYYMM.csv로 둔다
  2. https://data.seoul.go.kr/dataList/OA-15818/S/1/datasetView.do 의 Sheet 탭에서 csv를 받는다 (전화번호가 들어 있으니 저장소에 넣지 않는다)
  3. 배포본이나 빌드 산출물의 data/region/*.json 폴더를 준비한다 (단지와 지번 목록)
  4. python3 -I scripts/apt_fees.py --apts 아파트정보.csv --fees 관리비폴더 --regions dist/data/region --updated 아파트정보수정일(YYYY-MM-DD)

자료: 서울시 공동주택통합정보마당 (이용허락범위 제한 없음).
관리비 파일에는 청소비·경비비·승강기유지비·수선비·위탁관리수수료·장기수선충당금이 없다. 그래서 '관리비 전체'가 아니라 '일부 항목'이다.

실거래 단지와 잇기: 이 자료의 지번은 절반쯤 비었거나 옛 지번이다. 그래서 공시가격 자료(data/official-prices.json)의
동+지번마다 호수와 전용면적 합을 구해, 세대수가 같고 면적 합이 2% 안인 곳이 그 동에 하나뿐일 때 잇는다.
그렇게 못 찾으면 동+지번과 이름이 모두 맞거나, 지번이 없고 이름이 그 동에서 하나뿐일 때만 잇는다. 애매하면 붙이지 않는다.
"""
import argparse, collections, csv, glob, io, json, os, re, statistics

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
SOURCE = {'fees': 'https://data.seoul.go.kr/dataList/OA-15822/S/1/datasetView.do', 'apts': 'https://data.seoul.go.kr/dataList/OA-15818/S/1/datasetView.do'}
FEE_HEAD = ['아파트명', '아파트코드', '비용명', '년월일', '금액']
NEED = ['k-아파트코드', 'k-아파트명', '주소(시군구)', '주소(읍면동)', '나머지주소', 'k-난방방식', 'k-전체세대수', 'k-관리비부과면적', 'k-주거전용면적', '주차대수']
HEAT = {'개별난방': 1, '지역난방': 2, '중앙난방': 3}
# 집에서 쓴 요금: 이름 끝이 같은 '세대'와 '공동'을 함께 센다. 값은 화면에 적을 항목 표시(비트)
USE = {'전기료': 1, '수도료': 2, '난방비': 4, '급탕비': 8, '가스료': 16}
# 파일에 생기면 '일부 항목'이라는 화면 설명을 고쳐야 하는 이름
MISSING = ('청소', '경비비', '승강기', '수선', '위탁', '장기수선', '소독')
MIN_MONTHS = 10  # 12개월 가운데 이만큼은 있어야 평균을 낸다


def read(path):
    with open(path, 'rb') as f: return list(csv.reader(io.StringIO(f.read().decode('cp949'), newline='')))


def num(s):
    try: return float(s)
    except ValueError: return 0.0


def jibun(rest, gu, dong):
    """'나머지주소'가 지번으로 시작하면 그 지번. 도로명·단지 이름·전화번호면 빈 문자열"""
    s = re.sub(rf'^(서울특별시|서울시|서울)?\s*({re.escape(gu)})?\s*', '', rest.strip())
    s = re.sub(rf'^({re.escape(dong)}|\S*\d동)\s+', '', s)
    m = re.match(r'(산\s*)?(\d+(?:-\d+)?)(?:\s*번지)?(?=$|[\s,(])', s)
    if not m or re.match(r'\s*(번?길|로|차|단지)', s[m.end():]): return ''
    return ('산' if m[1] else '') + re.sub(r'-0$', '', m[2])


def plain(name, dong):
    """이름 비교용: 기호와 '아파트', 앞에 붙은 동 이름을 뗀다"""
    n = re.sub(r"아파트|[\s\-_.,·'\"()\[\]]", '', name.upper())
    for p in (dong, re.sub(r'\d*(동|\d+가|가)$', '', dong)):
        if len(p) > 1 and n.startswith(p) and len(n) > len(p) + 1: return n[len(p):]
    return n


def link(apts, regions, official, codes):
    """{ 아파트코드: (지역 코드, [단지 키]) } 와 방법별 개수. regions: {코드: [[동, 단지명, 준공, 지번]]}"""
    sizes, at, names = collections.defaultdict(dict), collections.defaultdict(list), collections.defaultdict(list)
    for c, rows in regions.items():
        for a in rows:
            at[c, a[0], a[3]].append(a[1])
            names[c, a[0], plain(a[1], a[0])].append(a)
        for place, units in official.get(c, {}).items():
            dong, j = place.split('|')
            sizes[c, dong][j] = (sum(u[4] for u in units), sum(u[0] * u[4] for u in units) / 100)
    found, how = {}, collections.Counter()
    for r in apts:
        gu, dong = r['주소(시군구)'], r['주소(읍면동)']
        c = codes.get(gu)
        if not c: how['지역 모름'] += 1; continue
        homes, area, j, n = num(r['k-전체세대수']), num(r['k-주거전용면적']), jibun(r['나머지주소'], gu, dong), plain(r['k-아파트명'], dong)
        near = [p for p, (h, s) in sizes[c, dong].items() if homes and h == homes and area and abs(s - area) <= area * .02]
        here = at.get((c, dong, j), []) if j else []
        same = names.get((c, dong, n), [])
        if len(near) > 1:  # 세대수와 면적이 같은 곳이 둘 이상이면 지번이나 이름으로만 고른다
            near = [p for p in near if p == j] or [p for p in near if any(a[3] == p for a in same)]
        # 적힌 지번이 다른 단지를 가리키면 이름까지 같아야 한다 (옛 지번을 적은 곳이 있다)
        if len(near) == 1 and at.get((c, dong, near[0])) and (not here or near[0] == j or any(a[3] == near[0] for a in same)):
            found[r['k-아파트코드']] = (c, dong, near[0], tuple(at[c, dong, near[0]])); how['세대수·면적'] += 1
            continue
        if here:
            hit = [x for x in here if plain(x, dong) == n]
            if len(hit) == 1: found[r['k-아파트코드']] = (c, dong, j, tuple(hit)); how['지번·이름'] += 1; continue
            how['지번은 같은데 이름·세대수가 다름'] += 1; continue
        if len(same) == 1:
            a = same[0]
            known = sizes[c, dong].get(a[3])
            # 이름만 같으면 세대수가 크게 다르지 않아야 한다. 견줄 호수가 없으면(공시 전 새 단지) 이름을 믿는다
            if not known or (homes and abs(known[0] / homes - 1) <= .1): found[r['k-아파트코드']] = (c, dong, a[3], (a[1],)); how['이름'] += 1; continue
            how['이름은 같은데 세대수가 다름'] += 1; continue
        how['찾지 못함'] += 1
    # 한 단지에 자료가 둘 이상 붙으면 어느 것인지 알 수 없다 → 모두 뺀다
    owners = collections.defaultdict(list)
    for k, (c, dong, _, ns) in found.items():
        for x in ns: owners[c, dong, x].append(k)
    for ks in owners.values():
        if len(ks) > 1:
            for k in ks:
                if found.pop(k, None): how['겹쳐서 뺌'] += 1
    return found, how


def fee(months, area, last12):
    """{년월: {항목: 금액}} → (항목 표시, 요금, 운영비, 여름 요금, 겨울 요금) 원/전용㎡·월. 믿을 수 없으면 None"""
    use, run, have = {}, {}, collections.defaultdict(int)
    for ym in last12:
        x = months.get(ym)
        if not x: continue
        use[ym] = run[ym] = 0
        for k, v in x.items():
            kind = k[2:] if k[:2] in ('세대', '공동') and k[2:] in USE else None
            if kind: use[ym] += v / area
            else: run[ym] += v / area
            if kind and v > 0: have[kind, ym] = 1
    if not use: return None
    # 한 달치가 통째로 틀린 것(자릿수, 정정분을 음수로 넣은 것)을 뺀다
    mid = {id(s): statistics.median(s.values()) for s in (use, run)}
    ok = [ym for ym in use if all(mid[id(s)] > 0 and mid[id(s)] / 4 <= s[ym] <= mid[id(s)] * 4 for s in (use, run))]
    part = lambda ms: [ym for ym in ok if int(ym[4:]) in ms]
    summer, winter, rest = part((6, 7, 8)), part((12, 1, 2)), part((3, 4, 5, 9, 10, 11))
    if len(ok) < MIN_MONTHS or len(summer) < 2 or len(winter) < 2: return None
    mean = lambda s, yms: statistics.mean(s[ym] for ym in yms)
    bits = sum(b for k, b in USE.items() if sum(have[k, ym] for ym in ok) >= (2 if k == '난방비' else len(ok) / 2))
    # 난방비는 철마다 크게 달라, 겨울 한 달이 빠지면 단순 평균이 낮아진다 → 철마다 평균을 내서 달수대로 합친다
    u, r = (mean(use, summer) * 3 + mean(use, winter) * 3 + mean(use, rest) * 6) / 12, mean(run, ok)
    if not (100 <= u <= 6000 and 50 <= r <= 5000): return None
    return bits, round(u), round(r), round(mean(use, summer)), round(mean(use, winter))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--apts', required=True)
    ap.add_argument('--fees', required=True)
    ap.add_argument('--regions', required=True)
    ap.add_argument('--updated', required=True, help='아파트 정보의 수정일')
    a = ap.parse_args()
    if not re.fullmatch(r'\d{4}-\d{2}-\d{2}', a.updated): raise SystemExit('--updated는 YYYY-MM-DD')
    load = lambda *p: json.load(open(os.path.join(*p), encoding='utf-8'))
    codes = {r['name'].split()[-1]: r['code'] for r in load(ROOT, 'data/regions.json') if r['code'].startswith('11')}
    regions = {c: load(a.regions, f'{c}.json')['apts'] for c in codes.values()}
    official = load(ROOT, 'data/official-prices.json')['regions']

    table = read(a.apts)
    if set(NEED) - set(table[0]): raise SystemExit(f'아파트 정보에 없는 칸: {set(NEED) - set(table[0])}')
    apts = [dict(zip(table[0], r)) for r in table[1:] if len(r) >= len(table[0])]

    last12 = sorted(os.path.basename(p)[:6] for p in glob.glob(os.path.join(a.fees, '*.csv')) if re.fullmatch(r'\d{6}\.csv', os.path.basename(p)))[-12:]
    span = lambda ym: int(ym[:4]) * 12 + int(ym[4:])
    if len(last12) != 12 or span(last12[-1]) - span(last12[0]) != 11: raise SystemExit(f'이어진 12개월 파일이 필요합니다: {last12}')
    costs = collections.defaultdict(lambda: collections.defaultdict(dict))
    for ym in last12:
        rows = read(os.path.join(a.fees, f'{ym}.csv'))
        if rows[0] != FEE_HEAD: raise SystemExit(f'{ym} 머리글이 다릅니다: {rows[0]}')
        for r in rows[1:]:
            if r[3] != ym: raise SystemExit(f'{ym} 파일에 다른 달이 있습니다: {r[3]}')
            costs[r[1]][ym][r[2]] = num(r[4])
    items = {k for m in costs.values() for x in m.values() for k in x}
    new = [k for k in items if any(w in k for w in MISSING)]
    if new: raise SystemExit(f'없던 항목이 생겼습니다. lib/fees.js와 화면의 "빠진 항목" 설명을 고치세요: {new}')

    found, how = link(apts, regions, official, codes)
    out = {c: {} for c in sorted(codes.values())}
    for r in apts:
        if r['k-아파트코드'] not in found: continue
        c, dong, j, names = found[r['k-아파트코드']]
        homes, cars, area, levy = (num(r[k]) for k in ('k-전체세대수', '주차대수', 'k-주거전용면적', 'k-관리비부과면적'))
        if not homes: continue
        # 전용면적 합이 공시가격 자료와 맞지 않고 상식 밖이면 ㎡당 금액을 내지 않는다
        known = official[c].get(f'{dong}|{j}', [])
        checked = sum(u[4] for u in known) == homes and abs(sum(u[0] * u[4] for u in known) / 100 - area) <= area * .02
        sane = area and 15 <= area / homes <= 250 and (checked or 1.1 <= levy / area <= 2.2)
        f = fee(costs.get(r['k-아파트코드'], {}), area, last12) if sane else None
        cars = round(cars) if .1 <= cars / homes <= 5 else 0  # 1대, 2대처럼 잘못 적힌 값은 뺀다
        if not f and not cars: continue
        for n in names: out[c][f'{dong}|{n}'] = [round(homes), cars, HEAT.get(r['k-난방방식'], 0), *(f or (0, 0, 0, 0, 0))]
    # 견줄 기준: 전기와 수도(지역·중앙난방은 난방도)가 모두 든 단지의 난방 방식별 중간값 (요금 + 운영비, 원/전용㎡)
    once = {(c, k.split('|')[0], *v): v for c, x in out.items() for k, v in x.items()}.values()
    typical = {}
    for h in (1, 2, 3):
        xs = [v[4] + v[5] for v in once if v[2] == h and v[4] and v[3] & (3 if h == 1 else 7) == (3 if h == 1 else 7)]
        if len(xs) >= 30: typical[str(h)] = [round(statistics.median(xs)), len(xs)]
    head = {'v': 1, 'from': f'{last12[0][:4]}-{last12[0][4:]}', 'to': f'{last12[-1][:4]}-{last12[-1][4:]}', 'updated': a.updated, 'source': SOURCE, 'license': '이용허락범위 제한 없음(서울시)', 'typical': typical}
    lines = ',\n'.join(f'"{c}":{json.dumps(dict(sorted(v.items())), ensure_ascii=False, separators=(",", ":"))}' for c, v in out.items())
    with open(os.path.join(ROOT, 'data/apt-fees.json'), 'w', encoding='utf-8') as f:
        f.write(json.dumps(head, ensure_ascii=False)[:-1] + ',"regions":{\n' + lines + '\n}}\n')
    for k, v in how.most_common(): print(f'{k}: {v}')
    every = [v for x in out.values() for v in x.values()]
    print(f'{head["from"]}~{head["to"]}, 이은 자료 {len(found):,}/{len(apts):,}곳, 실거래 단지 {len(every):,}/{sum(map(len, regions.values())):,}곳 (관리비 {sum(v[4] > 0 for v in every):,}, 주차 {sum(v[1] > 0 for v in every):,}), 중간값 {typical}')


if __name__ == '__main__': main()
