"""서울 재개발·재건축 자료 만들기 (로드맵 25번). 분기마다 새 파일이 나오면 손으로 실행한다.

  1. https://data.seoul.go.kr/dataList/OA-22856/F/1/datasetView.do 에서 '서울시 정비사업 추진현황.xlsx'를 받는다
  2. pip install -r scripts/coords/requirements.txt
  3. python3 scripts/coords/renewal.py --xlsx 받은파일.xlsx --as-of 2026-06 --search dist/data/search.json

자료: 서울특별시 '서울시 정비사업 추진현황' (이용허락범위 제한 없음)
단계·날짜·세대수는 파일에 적힌 그대로 옮긴다. 0세대는 아직 정해지지 않은 것으로 보고 비운다.
위치는 대표 지번으로만 찾는다: 같은 지번 단지의 좌표(complex-coords.json) → 같은 지번에 모인 장소 2곳 이상. 둘이 500m 넘게 다르거나 없으면 비운다.
"""
import argparse, collections, datetime, json, re, tempfile

import openpyxl
import shapely
from shapely import wkb

from build import JIBUN, ROOT, dist, fetch, jibun_point, listing

SOURCE = 'https://data.seoul.go.kr/dataList/OA-22856/F/1/datasetView.do'
# 추진단계 → 그 단계에 처음 이른 날의 열 (없으면 다음 열: 변경·최종)
STAGE_COLS = {'구역지정': (11, 12), '추진위': (13,), '조합설립': (14,), '건축심의': (15,), '사업시행': (16, 17), '관리처분': (18, 19), '착공': (22,)}
HEAD = {2: '자치구', 3: '구역명', 4: '위치', 6: '사업방법', 9: '사업추진단계', 10: '기존 가구수(멸실량)', 11: '추진단계', 23: '공급형태별 건립세대수 (공급량)'}
HEAD3 = {11: '구역지정', 13: '추진위원회', 14: '조합설립인가', 15: '건축심의', 16: '사업시행인가', 18: '관리처분', 20: '이주', 22: '착공'}


def address(text, gu):
    """'양천구신정동1200' → ('신정동', '1200'), '한강로2가2-116' → ('한강로2가', '2-116')"""
    t = re.sub(r'\s+', '', text or '')
    if t.startswith(gu): t = t[len(gu):]
    m = re.match(r'([가-힣]+?\d*(?:동|가|로)(?:\d+가)?)(\d+(?:-\d+)?)(?![-\d])', t)
    return (m[1], m[2]) if m else (None, None)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--xlsx', required=True)
    ap.add_argument('--as-of', required=True, help='자료 기준 월 (파일 이름과 시트 이름에 있다), 예: 2026-06')
    ap.add_argument('--search', required=True, help='빌드 산출물 data/search.json')
    ap.add_argument('--release')
    ap.add_argument('--cache', default=tempfile.gettempdir())
    a = ap.parse_args()
    if not re.fullmatch(r'\d{4}-(03|06|09|12)', a.as_of): raise SystemExit('--as-of는 분기 끝 달(YYYY-MM)')

    sheet = openpyxl.load_workbook(a.xlsx, data_only=True).worksheets[0]
    rows = list(sheet.iter_rows(values_only=True))
    # 열이 바뀌면 엉뚱한 값을 옮기지 않게 멈춘다
    for r, heads in ((0, HEAD), (2, HEAD3)):
        for i, want in heads.items():
            if not str(rows[r][i] or '').replace('\n', '').startswith(want): raise SystemExit(f'{r + 1}행 {i + 1}열이 "{want}"가 아닙니다: {rows[r][i]}')
    rows = [r for r in rows[4:] if r[2]]

    regions = {r['name']: r for r in json.load(open(f'{ROOT}/data/regions.json', encoding='utf8')) if r['group'] == '서울'}
    search = json.load(open(a.search, encoding='utf8'))['regions']
    coords = json.load(open(f'{ROOT}/data/complex-coords.json', encoding='utf8'))['regions']
    same = collections.defaultdict(list)
    for code, xs in search.items():
        for dong, name, _, jibun in xs:
            at = coords.get(code, {}).get(f'{dong}|{name}')
            if at: same[(code, dong, jibun)].append((at[1], at[0]))

    release = f'release/{a.release}/' if a.release else sorted(listing('release/', '/')[1])[-1]
    geo = collections.defaultdict(list)
    for x in fetch(release, 'divisions', 'division_area', ['geometry', 'subtype', 'class', 'names', 'region'], a.cache):
        if x['region'] == 'KR-11' and x['subtype'] == 'county' and x['class'] == 'land': geo[x['names']['primary']].append(wkb.loads(x['geometry']))
    want = {(r[2], *address(r[4], r[2])) for r in rows}
    names = {(d, j) for _, d, j in want}
    hits = []
    for x in fetch(release, 'places', 'place', ['names', 'addresses'], a.cache):
        m = JIBUN.search(((x['addresses'] or [{}])[0] or {}).get('freeform') or '')
        if m and (m[1], m[2]) in names: hits.append((x['bbox']['xmin'], x['bbox']['ymin'], m[1], m[2]))
    by_jibun = collections.defaultdict(list)
    pts = shapely.points([h[:2] for h in hits])
    for gu in regions:
        inside = shapely.contains(shapely.union_all(geo[gu]), pts)
        for h, ok in zip(hits, inside):
            if ok: by_jibun[(gu, h[2], h[3])].append(h)

    items, stat = [], collections.Counter()
    for r in rows:
        gu, stage = r[2], r[9]
        code = regions[gu]['code']
        dong, jibun = address(r[4], gu)
        if not dong: stat['지번을 읽지 못함'] += 1
        ps = same.get((code, dong, jibun), [])
        a1 = (sum(p[0] for p in ps) / len(ps), sum(p[1] for p in ps) / len(ps)) if ps and all(dist(ps[0], p) < 500 for p in ps) else None
        jp = jibun_point(by_jibun.get((gu, dong, jibun)))
        a2 = jp[0] if jp and len(jp[1]) >= 2 else None
        at = None if a1 and a2 and dist(a1, a2) > 500 else a1 or a2
        stat['위치: 같은 지번 단지' if at and a1 else '위치: 같은 지번 장소' if at else '위치 없음'] += 1
        day = next((r[i] for i in STAGE_COLS[stage] if isinstance(r[i], datetime.datetime)), None)
        items.append({
            'id': str(r[0]), 'code': code, 'name': re.sub(r'\s+', ' ', str(r[3])).strip(), 'type': r[8], 'public': r[6] == '공공',
            'stage': stage, 'on': day.strftime('%Y-%m-%d') if day else None,
            'homes': r[10] or None, 'planned': r[23] or None,
            'dong': dong, 'jibun': jibun, 'at': [round(at[1], 4), round(at[0], 4)] if at else None,
        })
    print(len(items), dict(stat), '날짜 없음', sum(not x['on'] for x in items))
    order = list(STAGE_COLS)
    number = lambda s: re.sub(r'\d+', lambda m: m[0].zfill(5), s)  # 1단지, 2단지, 10단지 순
    items.sort(key=lambda x: (x['code'], -order.index(x['stage']), number(x['name']), x['id']))
    meta = {'v': 1, 'asOf': a.as_of, 'source': SOURCE, 'license': '원자료: 이용허락범위 제한 없음(서울특별시). 위치(at): ODbL-1.0, © OpenStreetMap contributors, Overture Maps Foundation'}
    dump = lambda o: json.dumps(o, ensure_ascii=False, separators=(',', ':'))
    with open(f'{ROOT}/data/renewal.json', 'w', encoding='utf8') as f:
        f.write(dump(meta)[:-1] + ',"items":[\n' + ',\n'.join(map(dump, items)) + '\n]}\n')


if __name__ == '__main__':
    main()
