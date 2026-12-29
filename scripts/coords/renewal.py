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

from build import JIBUN, ROOT, dist, fetch, jibun_point, listing, mean

SOURCE = 'https://data.seoul.go.kr/dataList/OA-22856/F/1/datasetView.do'
# 추진단계 → 그 단계에 처음 이른 날의 열. 최초가 비고 변경만 있으면 처음 이른 날을 모르는 것이라 비운다
STAGE_COLS = {'구역지정': 11, '추진위': 13, '조합설립': 14, '건축심의': 15, '사업시행': 16, '관리처분': 18, '착공': 22}
HEAD = {2: '자치구', 3: '구역명', 4: '위치', 6: '사업방법', 9: '사업추진단계', 10: '기존 가구수(멸실량)', 11: '추진단계', 23: '공급형태별 건립세대수 (공급량)'}
HEAD3 = {11: '구역지정', 13: '추진위원회', 14: '조합설립인가', 15: '건축심의', 16: '사업시행인가', 18: '관리처분', 20: '이주', 22: '착공'}


# 파일의 위치에는 행정동이 섞여 있다. 실거래 자료와 잇도록 법정동으로 바꾼다. 숫자나 '본'을 규칙으로 떼면
# 법정동인 '본동'·'성수동1가'가 망가지므로 확인한 것만 적는다. '서소문'·'가리봉'은 원문에 '동'이 빠진 것이다
LEGAL = {
    ('중구', '청구동'): '신당동', ('중구', '서소문'): '서소문동', ('광진구', '중곡4동'): '중곡동', ('광진구', '자양4동'): '자양동',
    ('중랑구', '망우본동'): '망우동', ('중랑구', '면목본동'): '면목동', ('중랑구', '면목5동'): '면목동', ('중랑구', '면목7동'): '면목동',
    ('중랑구', '중화1동'): '중화동', ('중랑구', '중화2동'): '중화동', ('노원구', '중계본동'): '중계동', ('도봉구', '쌍문2동'): '쌍문동',
    ('양천구', '목2동'): '목동', ('양천구', '신월5동'): '신월동', ('양천구', '신월7동'): '신월동', ('구로구', '가리봉'): '가리봉동',
    ('금천구', '독산2동'): '독산동', ('금천구', '시흥1동'): '시흥동',
    ('관악구', '보라매동'): '봉천동', ('관악구', '조원동'): '신림동', ('관악구', '미성동'): '신림동',
}


def address(text, gu):
    """위치1에서 (법정동, 지번). '양천구신정동1200' → ('신정동', '1200'), '망우본동461-12' → ('망우동', '461-12')
    동이나 지번이 분명하지 않으면 (None, None): 도로명('한강로160'), 동·호수('123-4동'), 산 지번"""
    short = '|'.join(d for g, d in LEGAL if g == gu and not d.endswith('동')) or '(?!)'
    m = re.match(rf'\s*(?:서울(?:특별시|시)?\s*)?(?:{gu}\s*)?((?:{short})(?=\d)|[가-힣]+?(?:[동로]\d+가|\d*동))\s*(\d+(?:-\d+)?)(?![-\d]|번?길|[동층호가로])', text or '')
    return (LEGAL.get((gu, m[1]), m[1]), m[2]) if m else (None, None)


def middle(points, limit=500):
    """모든 점이 서로 limit(m) 안이면 가운데, 아니면 None (순서와 상관없게 모든 쌍을 본다)"""
    if not points or any(dist(p, q) >= limit for p in points for q in points): return None
    return mean(points)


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

    known = {code: {x[0] for x in xs} for code, xs in search.items()}
    items, stat, check = [], collections.Counter(), set()
    for r in rows:
        gu, stage = r[2], r[9]
        code = regions[gu]['code']
        dong, jibun = address(r[4], gu)
        if not dong:
            stat['지번을 읽지 못함'] += 1
            print(f'지번을 읽지 못함: {gu} {r[3]} ({r[4]})')
        elif re.search(r'\d동$|.본동$', dong): raise SystemExit(f'행정동으로 보입니다. 법정동을 확인해 LEGAL에 적으세요: {gu} {dong} ({r[3]})')
        elif dong not in known[code]: check.add(f'{gu} {dong}')
        ps = same.get((code, dong, jibun), [])
        a1 = middle(ps)
        jp = jibun_point(by_jibun.get((gu, dong, jibun)))
        a2 = jp[0] if jp and len(jp[1]) >= 2 else None
        at = None if a1 and a2 and dist(a1, a2) > 500 else a1 or a2
        stat['위치: 같은 지번 단지' if at and a1 else '위치: 같은 지번 장소' if at else '위치 없음'] += 1
        day = r[STAGE_COLS[stage]] if isinstance(r[STAGE_COLS[stage]], datetime.datetime) else None
        items.append({
            'id': str(r[0]), 'code': code, 'name': re.sub(r'\s+', ' ', str(r[3])).strip(), 'type': r[8], 'public': r[6] == '공공',
            'stage': stage, 'on': day.strftime('%Y-%m-%d') if day else None,
            'homes': r[10] or None, 'planned': r[23] or None,
            'dong': dong, 'jibun': jibun, 'at': [round(at[1], 4), round(at[0], 4)] if at else None,
        })
    print(len(items), dict(stat), '날짜 없음', sum(not x['on'] for x in items))
    # 아파트 거래가 없는 법정동일 수도, 새로 나온 행정동 이름일 수도 있다. 처음 보는 이름이면 LEGAL에 더한다
    print('거래 자료에 없는 동:', ', '.join(sorted(check)))
    order = list(STAGE_COLS)
    number = lambda s: re.sub(r'\d+', lambda m: m[0].zfill(5), s)  # 1단지, 2단지, 10단지 순
    items.sort(key=lambda x: (x['code'], -order.index(x['stage']), number(x['name']), x['id']))
    meta = {'v': 1, 'asOf': a.as_of, 'source': SOURCE, 'license': '원자료: 이용허락범위 제한 없음(서울특별시). 위치(at): ODbL-1.0, © OpenStreetMap contributors, Overture Maps Foundation'}
    dump = lambda o: json.dumps(o, ensure_ascii=False, separators=(',', ':'))
    with open(f'{ROOT}/data/renewal.json', 'w', encoding='utf8') as f:
        f.write(dump(meta)[:-1] + ',"items":[\n' + ',\n'.join(map(dump, items)) + '\n]}\n')


if __name__ == '__main__':
    main()
