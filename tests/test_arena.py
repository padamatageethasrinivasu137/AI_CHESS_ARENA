import json
import tempfile
import unittest
from pathlib import Path
from arena import Arena, fresh, board_for, accept_move, tick, pause, prompt_for, pgn_for

def play(state, uci, now=1):
    state["active_since"]=now
    accept_move(state,json.dumps({"match_id":state["id"],"ply":len(state["moves"])+1,"move":uci}),now)

class ArenaTests(unittest.TestCase):
    def test_opening_and_pgn(self):
        s=fresh()
        play(s,"e2e4");play(s,"e7e5")
        self.assertEqual([m["san"] for m in s["moves"]],["e4","e5"])
        self.assertIn("1. e4 e5",pgn_for(s))
        self.assertIn("ChatGPT",prompt_for(s))
        self.assertIsNone(s["active_since"])

    def test_illegal_and_stale(self):
        s=fresh();s["active_since"]=1
        for obj in [{"match_id":s["id"],"ply":2,"move":"e2e4"},{"match_id":s["id"],"ply":1,"move":"e2e5"},{"match_id":"bad","ply":1,"move":"e2e4"}]:
            with self.assertRaises(ValueError):accept_move(s,json.dumps(obj),2)
        self.assertEqual(s["moves"],[])
        self.assertEqual(s["active_since"],1)

    def test_clock_and_timeout(self):
        s=fresh(10);s["active_since"]=1
        pause(s,4);self.assertEqual(s["white_ms"],7000)
        s["active_since"]=5
        self.assertTrue(tick(s,12))
        self.assertEqual(s["result"],"0-1")
        self.assertEqual(s["white_ms"],0)

    def test_checkmate(self):
        s=fresh()
        for move in ["f2f3","e7e5","g2g4","d8h4"]:play(s,move)
        self.assertEqual(s["result"],"0-1")
        self.assertTrue(board_for(s).is_checkmate())

    def test_repetition(self):
        s=fresh()
        for move in ["g1f3","g8f6","f3g1","f6g8"]*2:play(s,move)
        self.assertEqual(s["result"],"1/2-1/2")

    def test_castling_and_en_passant(self):
        s=fresh()
        for move in ["e2e4","a7a6","e4e5","d7d5","e5d6"]:play(s,move)
        self.assertEqual(s["moves"][-1]["san"],"exd6")
        s=fresh()
        for move in ["e2e4","e7e5","g1f3","b8c6","f1c4","g8f6","e1g1"]:play(s,move)
        self.assertEqual(s["moves"][-1]["san"],"O-O")

    def test_archive_reload(self):
        with tempfile.TemporaryDirectory() as d:
            a=Arena(Path(d));mid=a.state["id"]
            a.command("start",{});a.command("move",{"response":json.dumps({"match_id":mid,"ply":1,"move":"e2e4"})})
            self.assertEqual(Arena(d).state["moves"][0]["san"],"e4")
            a.command("new",{"seconds":600})
            self.assertEqual(a.archive(mid)["moves"][0]["san"],"e4")
            self.assertEqual(len(a.archives()),1)

if __name__=="__main__":
    unittest.main()
