"""python3 -m unittest scripts/coords/test_build.py (requirements.txt 설치 뒤)"""
import os, sys, unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build import JIBUN, score
from renewal import address


class Jibun(unittest.TestCase):
    def test_jibun(self):
        for text, want in [('역삼동 123-4', '123-4'), ('역삼동 123-4번지', '123-4'), ('역삼동 123', '123'), ('역삼동 123-4, 1층', '123-4')]:
            self.assertEqual(JIBUN.search(text)[2], want, text)

    def test_not_jibun(self):
        for tail in ('번길', '길', '동', '호', '층'):
            for n in ('123', '123-4'): self.assertIsNone(JIBUN.search(f'역삼동 {n}{tail}'), n + tail)


class Address(unittest.TestCase):
    def test_address(self):
        for text, gu, want in [
            ('대치동316', '강남구', ('대치동', '316')), ('양천구신정동1200', '양천구', ('신정동', '1200')), ('한강로2가2-116', '용산구', ('한강로2가', '2-116')),
            ('창신동412-1번지일원', '종로구', ('창신동', '412-1')), ('사당동 252-15', '동작구', ('사당동', '252-15')), ('구로동 1', '구로구', ('구로동', '1')), ('', '중구', (None, None)),
        ]: self.assertEqual(address(text, gu), want, text)


class Score(unittest.TestCase):
    def test_exact_beats_partial(self):
        stems = {'신원', '양재'}
        self.assertGreater(score('힐스테이트서초젠트리스', '힐스테이트서초젠트리스', '신원동', stems), score('서초', '힐스테이트서초젠트리스', '양재동', stems))


if __name__ == '__main__':
    unittest.main()
