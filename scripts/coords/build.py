"""단지 좌표와 역 위치 파일 만들기 (로드맵 25번). 사이트 빌드와 별개로 손으로 실행한다.

  pip install -r scripts/coords/requirements.txt
  python3 scripts/coords/build.py --search dist/data/search.json   # 배포본의 data/search.json을 받아 써도 된다

자료: Overture Maps 공개 버킷 (https://docs.overturemaps.org)
  land_use        아파트 단지 구역과 이름 (OpenStreetMap, ODbL)
  infrastructure  지금 있는 역 (OpenStreetMap, ODbL)
  division_area   시·구 경계 (OpenStreetMap 등, ODbL)
  place           지번 주소가 적힌 장소 (Meta·Foursquare 등, CDLA-Permissive·Apache·CC0)
브이월드 지오코더는 "별도의 저장장치나 데이터베이스에 저장할 수 없습니다"라는 조건이 있어 쓰지 않는다.

맞추는 방법 (애매하면 붙이지 않고 docs/complex-coords-missing.csv에 이유와 함께 남긴다)
  1. 단지 구역을 시·구 경계와 주변 장소의 지번 주소로 법정동에 배정한다
  2. 같은 법정동 안에서 이름이 하나로 맞는 구역의 중심을 쓴다. 숫자(단지·차)가 다르면 맞지 않는 것으로 본다
     같은 시·구의 다른 단지(동이 다른 곳 포함)가 그 구역에 똑같이 또는 더 잘 맞으면 쓰지 않는다
  3. 이름으로 못 찾으면 같은 지번의 장소가 2곳 이상 모여 있거나, 그 장소 이름이 단지 이름과 맞을 때 그 위치를 쓴다
  4. 2와 3이 500m 넘게 다르면 (같은 지번 장소 2곳 이상) 어느 쪽도 쓰지 않는다
"""
import argparse, collections, csv, io, json, math, os, re, tempfile, time, unicodedata
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq
import requests
import shapely
from scipy.spatial import cKDTree
from shapely import wkb

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
BUCKET = 'https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/'
BBOX = (126.35, 36.85, 127.75, 38.0)  # 서울·경기 (서, 남, 동, 북)
NS = '{http://s3.amazonaws.com/doc/2006-03-01/}'


# ---------- 받기: 파케이 파일에서 영역이 겹치는 행 묶음만 읽는다 ----------
class RangeFile(io.RawIOBase):
    def __init__(self, url, size):
        self.url, self.size, self.pos, self.buf = url, size, 0, None

    def seekable(self): return True
    def readable(self): return True
    def tell(self): return self.pos

    def seek(self, off, whence=0):
        self.pos = off if whence == 0 else self.pos + off if whence == 1 else self.size + off
        return self.pos

    def read(self, n=-1):
        n = min(self.size - self.pos if n < 0 else n, self.size - self.pos)
        if n <= 0: return b''
        a = self.pos
        if not (self.buf and self.buf[0] <= a and a + n <= self.buf[0] + len(self.buf[1])):
            end = min(self.size, a + max(n, 1 << 16)) - 1
            for attempt in range(4):
                try:
                    r = requests.get(self.url, headers={'Range': f'bytes={a}-{end}'}, timeout=90)
                    r.raise_for_status()
                    break
                except requests.RequestException:
                    if attempt == 3: raise
                    time.sleep(2 ** attempt)
            self.buf = (a, r.content)
        self.pos += n
        o = a - self.buf[0]
        return self.buf[1][o:o + n]


def listing(prefix, delimiter=None):
    keys, prefixes, token = [], [], None
    while True:
        q = {'list-type': 2, 'prefix': prefix}
        if delimiter: q['delimiter'] = delimiter
        if token: q['continuation-token'] = token
        r = requests.get(BUCKET, params=q, timeout=60)
        r.raise_for_status()
        x = ET.fromstring(r.text)
        keys += [(c.find(NS + 'Key').text, int(c.find(NS + 'Size').text)) for c in x.findall(NS + 'Contents')]
        prefixes += [c.find(NS + 'Prefix').text for c in x.findall(NS + 'CommonPrefixes')]
        t = x.find(NS + 'NextContinuationToken')
        if t is None: return keys, prefixes
        token = t.text


def read_part(args):
    key, size, cols = args
    f = pq.ParquetFile(pa.PythonFile(RangeFile(BUCKET + key, size), mode='r'))
    md = f.metadata
    at = {md.schema.column(i).path: i for i in range(len(md.schema))}
    out = []
    for g in range(md.num_row_groups):
        st = lambda c: md.row_group(g).column(at['bbox.' + c]).statistics
        if st('xmax').max < BBOX[0] or st('xmin').min > BBOX[2] or st('ymax').max < BBOX[1] or st('ymin').min > BBOX[3]: continue
        t = f.read_row_group(g, columns=cols)
        b = t['bbox'].combine_chunks()
        out.append(t.filter(pc.and_(
            pc.and_(pc.greater(b.field('xmax'), BBOX[0]), pc.less(b.field('xmin'), BBOX[2])),
            pc.and_(pc.greater(b.field('ymax'), BBOX[1]), pc.less(b.field('ymin'), BBOX[3])))))
    return out


def fetch(release, theme, typ, cols, cache):
    file = os.path.join(cache, f'{release.split("/")[1]}-{typ}.parquet')
    if not os.path.exists(file): pq.write_table(download(release, theme, typ, cols), file)
    rows = pq.read_table(file).to_pylist()
    print(f'{typ}: {len(rows):,}행', flush=True)
    return rows


def download(release, theme, typ, cols):
    keys, _ = listing(f'{release}theme={theme}/type={typ}/')
    with ThreadPoolExecutor(12) as ex:
        parts = [t for ts in ex.map(read_part, [(k, s, ['bbox', *cols]) for k, s in keys]) for t in ts]
    if not parts: raise SystemExit(f'{typ}: 영역 안 자료가 없습니다')
    return pa.concat_tables(parts, promote_options='default')


# ---------- 이름 비교 ----------
WORDS = [('이편한세상', 'e편한세상'), ('이-편한', 'e편한'), ('에스케이', 'sk'), ('엘지', 'lg'), ('케이씨씨', 'kcc'), ('더샾', '더샵'), ('the#', '더샵'),
         ('i-park', '아이파크'), ('ipark', '아이파크'), ('sk sky view', 'sk스카이뷰'), ('sk view', 'sk뷰'), ('skview', 'sk뷰')]
stem = lambda dong: re.sub(r'\d*(동|가|리)$', '', dong)


def norm(name):
    n = unicodedata.normalize('NFKC', name).lower()
    for a, b in WORDS: n = n.replace(a, b)
    # 괄호 안이 동 범위·층·지번이면 버리고, 단지·시공사 이름이면 남긴다
    n = re.sub(r'\(([^)]*)\)', lambda m: '' if re.search(r'동|층|^\d+(-\d+)?$', m[1]) else m[1], n)
    n = re.sub(r'제(\d)', r'\1', n)
    n = re.sub(r"[\s·,.\-_&'’()]", '', n)
    return re.sub('아파트|주상복합|공동주택', '', n)


def parts(n, dong):
    d = stem(dong)
    if d and n.startswith(d) and len(n) > len(d) + 1: n = re.sub(r'^동(?=.)', '', n[len(d):])
    nums = tuple(sorted(re.findall(r'\d+', n)))
    return n, re.sub(r'(단지|마을)$', '', re.sub(r'\d+(단지|차|블럭|블록|bl)?', '', n)), nums


def score(ours, theirs, dong, stems):
    """0이면 다른 단지. 클수록 확실하다"""
    a, b = norm(ours), norm(theirs)
    if not a or not b: return 0
    # 다른 동 이름으로 시작하는 단지 ('길동현대'를 천호동 '현대'에 붙이지 않게)
    for k in (4, 3, 2):
        s = b[:k]
        if len(b) > k and s in stems and not stem(dong).startswith(s):
            # 흔하지 않은 이름이 그대로 이어지면 같은 단지로 본다 (신천동 '파크리오' = '잠실 파크리오')
            if len(a) >= 4 and re.sub(r'^동', '', b[k:]) == a: return 2
            if s not in a: return 0
            break
    if a == b: return 4
    a2, base_a, num_a = parts(a, dong)
    b2, base_b, num_b = parts(b, dong)
    if a2 == b2: return 3.5
    if not base_a or not base_b or (num_a != num_b and num_a and num_b): return 0
    same = num_a == num_b
    if base_a == base_b: return 3 if same else 1.6
    s, l = sorted((base_a, base_b), key=len)
    if len(s) < 2 or not same: return 0
    if s in l: return 2 if len(s) >= 4 or len(s) / len(l) >= .5 else 1.7
    it = iter(l)
    return 1.8 if len(s) >= 5 and all(ch in it for ch in s) else 0


# ---------- 위치 ----------
KX, KY = 111320 * math.cos(math.radians(37.45)), 110960
xy = lambda lon, lat: (lon * KX, lat * KY)
dist = lambda a, b: math.hypot((a[0] - b[0]) * KX, (a[1] - b[1]) * KY)
mean = lambda ps: (sum(p[0] for p in ps) / len(ps), sum(p[1] for p in ps) / len(ps))


def city_of(region):
    n = re.sub(r' \(.+\)', '', region['name']).split(' ')[0]
    return ('KR-11', n) if region['group'] == '서울' else ('KR-41', n if n.endswith('시') else n + '시')


# 주소에서 법정동과 지번. 뒤에 길·동·호 등이 붙으면 지번이 아니다. 하이픈도 막아야 '123-4번길'이 '123'으로 읽히지 않는다
JIBUN = re.compile(r'([가-힣]+[0-9]*[가-힣]*[동가리로])\s*(\d+(?:-\d+)?)(?:번지)?(?![-\d길번동층호가])')


def jibun_point(places):
    """같은 지번 장소들이 200m 안에 가장 많이 모인 곳. 절반 넘게 흩어져 있으면 쓰지 않는다"""
    if not places: return None
    best = max(places, key=lambda p: sum(dist(p, q) < 200 for q in places))
    near = [q for q in places if dist(best, q) < 200]
    return (mean(near), near) if len(near) * 2 > len(places) else None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--search', required=True, help='빌드 산출물 data/search.json (지역별 [동, 단지명, 거래 수, 지번])')
    ap.add_argument('--release', help='예: 2026-12-16.0 (기본: 가장 최근)')
    ap.add_argument('--cache', default=tempfile.gettempdir(), help='받은 자료를 두는 폴더. 다시 실행하면 그대로 쓴다')
    a = ap.parse_args()
    regions = json.load(open(f'{ROOT}/data/regions.json', encoding='utf8'))
    search = json.load(open(a.search, encoding='utf8'))['regions']
    release = f'release/{a.release}/' if a.release else sorted(listing('release/', '/')[1])[-1]
    print(release)

    with ThreadPoolExecutor(4) as ex:
        jobs = [ex.submit(fetch, release, *q, a.cache) for q in [
            ('divisions', 'division_area', ['geometry', 'subtype', 'class', 'names', 'region']),
            ('base', 'land_use', ['geometry', 'subtype', 'names']),
            ('base', 'infrastructure', ['geometry', 'class', 'names']),
            ('places', 'place', ['names', 'addresses'])]]
        areas, land, infra, places = [j.result() for j in jobs]

    city = {r['code']: city_of(r) for r in regions}
    geo = collections.defaultdict(list)
    for x in areas:
        k = (x['region'], x['names']['primary'])
        if x['subtype'] == 'county' and x['class'] == 'land' and k in city.values(): geo[k].append(wkb.loads(x['geometry']))
    lost = set(city.values()) - set(geo)
    if lost: raise SystemExit(f'시·구 경계가 없습니다: {lost}')
    cities = list(geo)
    tree = shapely.STRtree([shapely.union_all(geo[c]) for c in cities])

    def city_at(points):
        out = [None] * len(points)
        for i, j in tree.query(shapely.points(points), predicate='within').T: out[i] = cities[j]
        return out

    # 지번 주소가 적힌 장소 → 법정동 표본과 지번별 위치
    dongs = collections.defaultdict(set)
    for code, rows in search.items():
        for d, *_ in rows: dongs[city[code]].add(d.split(' ')[-1])
    pts = [(x['bbox']['xmin'], x['bbox']['ymin']) for x in places]
    sample, by_jibun = collections.defaultdict(list), collections.defaultdict(list)
    for x, p, c in zip(places, pts, city_at(pts)):
        text = ((x['addresses'] or [{}])[0] or {}).get('freeform') or ''
        m = JIBUN.search(text)
        if c and m and m[1] in dongs[c]:
            sample[c].append((*xy(*p), m[1]))
            by_jibun[(c, m[1], m[2])].append((*p, x['names']['primary'] or ''))
    kd = {c: (cKDTree([s[:2] for s in v]), [s[2] for s in v]) for c, v in sample.items()}

    # 이름 있는 단지 구역 → 주변 장소 15곳의 법정동
    zones = []
    for x in land:
        if x['subtype'] in ('residential', 'construction') and x['names'] and x['names']['primary']:
            g = wkb.loads(x['geometry'])
            c = g.centroid if g.contains(g.centroid) else g.representative_point()
            zones.append({'at': (c.x, c.y), 'names': [x['names']['primary'], *{r['value'] for r in x['names']['rules'] or []}]})
    by_city = collections.defaultdict(list)
    for z, c in zip(zones, city_at([z['at'] for z in zones])):
        if c not in kd: continue
        near, labels = kd[c]
        dd, ii = near.query(xy(*z['at']), k=min(15, len(labels)))
        dd, ii = np.atleast_1d(dd), np.atleast_1d(ii)
        votes = collections.Counter(labels[i] for d, i in zip(dd, ii) if d < 1500)
        z['dongs'] = {d for d, n in votes.items() if n / sum(votes.values()) >= .2} | {labels[ii[0]]}
        by_city[c].append(z)

    # 단지마다 이름이 맞는 구역. 구역 하나가 여러 법정동의 후보일 수 있어 겹침은 시·구 전체에서 본다
    mine, theirs = collections.defaultdict(list), collections.defaultdict(list)
    dong_stems = {}
    for code, rows in search.items():
        c = city[code]
        stems = dong_stems[code] = {stem(d) for k, ds in dongs.items() if k == c or (c[0] == 'KR-11' and k[0] == 'KR-11') for d in ds} - {''}
        for dong, name, n, jibun in rows:
            d = dong.split(' ')[-1]
            for z in by_city[c]:
                if d not in z['dongs']: continue
                s = max(score(name, t, d, stems) for t in z['names'])
                if s: mine[(code, dong, name)].append((s, z)); theirs[id(z)].append((s, (code, dong, name), (dong, jibun)))

    out, missing, stat = {}, [], collections.Counter()
    for code, rows in search.items():
        c, stems, found = city[code], dong_stems[code], {}
        for dong, name, n, jibun in rows:
            d, me = dong.split(' ')[-1], (code, dong, name)
            at, why = None, '맞는 이름 없음'
            if mine[me]:
                top = max(s for s, _ in mine[me])
                zs = [z for s, z in mine[me] if s == top]
                # 한 단지가 여러 구역으로 나뉜 경우는 가까울 때만 묶는다
                spread = max(dist(p['at'], q['at']) for p in zs for q in zs)
                # 같은 구역에 동이나 지번이 다른 단지가 똑같이 또는 더 잘 맞으면 어느 단지인지 알 수 없다
                rival = any(k != me and s >= top and place != (dong, jibun) for z in zs for s, k, place in theirs[id(z)])
                if spread >= (900 if top < 2 else 300): why = '같은 이름이 여러 곳'
                elif rival: why = '다른 단지와 이름이 겹침'
                else: at = mean([z['at'] for z in zs])
            jp = jibun_point(by_jibun.get((c, d, jibun)))
            if at and jp and len(jp[1]) >= 2 and dist(at, jp[0]) > 500: at, why, jp = None, '이름과 지번의 위치가 다름', None
            src = 'name' if at else None
            if not at and jp and (len(jp[1]) >= 2 or any(score(name, q[2], d, stems) >= 2 for q in jp[1])): at, src = jp[0], 'jibun'
            stat[src or why] += 1; stat[f'거래 {src or "없음"}'] += n
            if at: found[f'{dong}|{name}'] = [round(at[1], 4), round(at[0], 4)]
            else: missing.append((code, dong, name, jibun, n, why))
        out[code] = dict(sorted(found.items()))
    print(dict(stat))

    stations = collections.defaultdict(list)
    for x in infra:
        if x['class'] in ('subway_station', 'railway_station', 'railway_halt') and x['names'] and re.search('[가-힣]', x['names']['primary']):
            p, name = wkb.loads(x['geometry']).centroid, re.sub(r'\s*\(.*\)|(?<=..)역$', '', x['names']['primary'].strip())
            name = '서울역' if name == '서울' else name
            # 같은 역의 노선별 표시는 600m 안이면 하나로 묶는다
            for s in stations[name]:
                if dist(s[0], (p.x, p.y)) < 600: s.append((p.x, p.y)); break
            else: stations[name].append([(p.x, p.y)])
    st = sorted([n, *(round(v, 4) for v in reversed(mean(s)))] for n, ss in stations.items() for s in ss)

    meta = {'v': 1, 'release': release.split('/')[1], 'license': 'ODbL-1.0', 'attribution': '© OpenStreetMap contributors, Overture Maps Foundation'}
    dump = lambda o: json.dumps(o, ensure_ascii=False, separators=(',', ':'))
    with open(f'{ROOT}/data/complex-coords.json', 'w', encoding='utf8') as f:
        f.write(dump(meta)[:-1] + ',"regions":{\n' + ',\n'.join(f'"{k}":{dump(out[k])}' for k in sorted(out)) + '\n}}\n')
    with open(f'{ROOT}/data/stations.json', 'w', encoding='utf8') as f:
        f.write(dump(meta)[:-1] + ',"items":[\n' + ',\n'.join(map(dump, st)) + '\n]}\n')
    with open(f'{ROOT}/docs/complex-coords-missing.csv', 'w', encoding='utf8', newline='') as f:
        w = csv.writer(f, lineterminator='\n')
        w.writerow(['지역코드', '동', '단지명', '지번', '최근 거래 수', '이유'])
        w.writerows(sorted(missing, key=lambda r: (r[0], -r[4], r[1], r[2])))
    print(f'단지 {sum(map(len, out.values())):,}곳, 못 붙인 단지 {len(missing):,}곳, 역 {len(st)}곳')


if __name__ == '__main__':
    main()
