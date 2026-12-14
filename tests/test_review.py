import tempfile
import unittest
import chess
import chess.engine
from review import grade, sacrifice_candidate, analyze_move, engine_path, ReviewService, fingerprint
from arena import fresh

CP=chess.engine.Cp
class ReviewTests(unittest.TestCase):
    def test_thresholds_and_mover_perspective(self):
        for score,label in [(1000,"Best"),(980,"Excellent"),(960,"Good"),(930,"Inaccuracy"),(850,"Mistake"),(700,"Blunder")]:
            self.assertEqual(grade(CP(1000),CP(score),is_best=score==1000)["label"],label)
    def test_mate_and_book(self):
        self.assertEqual(grade(chess.engine.Mate(2),chess.engine.Mate(3),is_best=False)["label"],"Excellent")
        self.assertEqual(grade(CP(20),chess.engine.Mate(-2),is_best=False)["label"],"Blunder")
        self.assertEqual(grade(CP(20),CP(20),is_best=False,book=True)["label"],"Book")
    def test_great_and_brilliant_guard(self):
        self.assertEqual(grade(CP(100),CP(100),is_best=True,second=CP(-40))["label"],"Great")
        self.assertEqual(grade(CP(20),CP(20),is_best=True,sacrifice=True)["label"],"Brilliant")
        self.assertNotEqual(grade(CP(900),CP(900),is_best=True,sacrifice=True)["label"],"Brilliant")
    def test_sacrifice_detection(self):
        b=chess.Board("4k3/8/8/3p4/8/4Q3/8/4K3 w - - 0 1")
        self.assertTrue(sacrifice_candidate(b,[chess.Move.from_uci("e3e4"),chess.Move.from_uci("d5e4")]))
    def test_fingerprint_and_empty_review(self):
        self.assertNotEqual(fingerprint(["e2e4"],1),fingerprint(["d2d4"],1))
        with tempfile.TemporaryDirectory() as d:
            s=ReviewService(d).snapshot(fresh())
            self.assertEqual(s["total"],0)
            self.assertEqual(s["records"],{})
    @unittest.skipUnless(engine_path(),"Stockfish missing")
    def test_real_engine(self):
        r=analyze_move(engine_path(),("e2e4","e7e5"),2,nodes=5000)
        self.assertEqual(r["player"],"Gemini")
        self.assertEqual(r["san"],"e5")
        self.assertIn("best_san",r)
        self.assertIsInstance(r["accuracy"],float)
    @unittest.skipUnless(engine_path(),"Stockfish missing")
    def test_mate_search(self):
        r=analyze_move(engine_path(),("f2f3","e7e5","g2g4","d8h4"),4,nodes=10000)
        self.assertEqual(r["white_mate"],-1)
        self.assertIn(r["label"],("Best","Great"))
