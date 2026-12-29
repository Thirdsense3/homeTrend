"""python3 -m unittest scripts/coords/test_build.py (requirements.txt 설치 뒤)"""
import os, sys, unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build import JIBUN, score


class Jibun(unittest.TestCase):
    def test_jibun(self):
        for text, want in [('역삼동 123-4', '123-4'), ('역삼동 123-4번지', '123-4'), ('역삼동 123', '123'), ('역삼동 123-4, 1층', '123-4')]:
            self.assertEqual(JIBUN.search(text)[2], want, text)

    def test_not_jibun(self):
        for tail in ('번길', '길', '동', '호', '층'):
            for n in ('123', '123-4'): self.assertIsNone(JIBUN.search(f'역삼동 {n}{tail}'), n + tail)


class Score(unittest.TestCase):
    def test_exact_beats_partial(self):
        stems = {'신원', '양재'}
        self.assertGreater(score('힐스테이트서초젠트리스', '힐스테이트서초젠트리스', '신원동', stems), score('서초', '힐스테이트서초젠트리스', '양재동', stems))


if __name__ == '__main__':
    unittest.main()
