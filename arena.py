"""Local-only, human-relayed AI chess arena."""
import argparse
import json
import os
import re
import shutil
import subprocess
import threading
import time
import uuid
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit, parse_qs

import chess
import chess.engine
import chess.pgn
from review import ReviewService, engine_path

ROOT = Path(__file__).resolve().parent
START_SECONDS = 600
PLAYERS = {chess.WHITE: "ChatGPT", chess.BLACK: "Gemini"}

def board_for(state):
    board = chess.Board()
    for entry in state["moves"]:
        board.push_uci(entry["uci"])
    return board

def pgn_for(state):
    game = chess.pgn.Game()
    game.headers.update({"Event": "AI Chess Arena", "White": "ChatGPT",
                         "Black": "Gemini", "Result": state["result"],
                         "TimeControl": str(state["seconds"])+"+0"})
    node = game
    for entry in state["moves"]:
        node = node.add_variation(chess.Move.from_uci(entry["uci"]))
    return str(game) + "\n"

def fresh(seconds=START_SECONDS):
    if type(seconds) is not int or not 1 <= seconds <= 3600:
        raise ValueError("Time control must be 1–3600 seconds.")
    return {"id": uuid.uuid4().hex, "seconds": seconds, "moves": [],
            "white_ms": seconds*1000, "black_ms": seconds*1000,
            "active_since": None, "result": "*", "reason": "",
            "created_at": time.time()}

def clock_key(board):
    return "white_ms" if board.turn else "black_ms"

def adjudicate(state, board):
    outcome = board.outcome(claim_draw=False)
    if outcome:
        state.update(result=outcome.result(), reason=outcome.termination.name.replace("_"," ").title())
    elif board.is_repetition(3) or board.is_fifty_moves():
        state.update(result="1/2-1/2", reason="Threefold repetition" if board.is_repetition(3) else "50-move rule")
    if state["result"] != "*":
        state["active_since"] = None

def tick(state, now):
    if state["active_since"] is None or state["result"] != "*":
        return False
    board = board_for(state)
    key = clock_key(board)
    elapsed = max(0, round((now-state["active_since"])*1000))
    if elapsed >= state[key]:
        state[key] = 0
        winner = not board.turn
        if board.has_insufficient_material(winner):
            state.update(result="1/2-1/2", reason="Timeout — opponent has insufficient material")
        else:
            state.update(result="1-0" if winner else "0-1", reason="Timeout")
        state["active_since"] = None
        return True
    return False

def pause(state, now):
    if tick(state, now) or state["active_since"] is None:
        return
    key = clock_key(board_for(state))
    state[key] = max(0, state[key]-max(0, round((now-state["active_since"])*1000)))
    state["active_since"] = None

def prompt_for(state):
    board = board_for(state)
    if state["result"] != "*":
        raise ValueError("Match is finished.")
    identity = {"match_id":state["id"], "ply":len(state["moves"])+1, "move":"<UCI move>"}
    return (
        f"You are {PLAYERS[board.turn]}, playing {'White' if board.turn else 'Black'} in AI Chess Arena.\n"
        "Independently choose exactly one legal move. Do not consult chess engines, external analysis, or your opponent's chat. "
        "Use the supplied current position as authoritative. Return only the JSON object, replacing <UCI move> with your chosen move (e.g. e2e4 or e7e8q).\n"
        f"FEN: {board.fen()}\n"
        f"Move history: {' '.join(m['san'] for m in state['moves']) or '(start)'}\n"
        f"Legal moves: {' '.join(m.uci() for m in board.legal_moves)}\n"
        f"Response format: {json.dumps(identity)}"
    )

def accept_move(state, raw, now):
    if state["result"] != "*":
        raise ValueError("Match is finished.")
    if tick(state, now):
        raise ValueError("Time expired.")
    if state["active_since"] is None:
        raise ValueError("Start the current player's turn first.")
    raw = raw.strip()
    if raw.startswith("\x60\x60\x60") and raw.endswith("\x60\x60\x60"):
        raw = "\n".join(raw.splitlines()[1:-1]).strip()
    try:
        obj = json.loads(raw)
    except json.JSONDecodeError:
        raise ValueError("Paste the AI's complete JSON response.")
    if not isinstance(obj, dict) or set(obj) != {"match_id","ply","move"}:
        raise ValueError("Expected match_id, ply and move.")
    if obj["match_id"] != state["id"] or type(obj["ply"]) is not int or obj["ply"] != len(state["moves"])+1:
        raise ValueError("Stale or mismatched AI response.")
    uci = obj["move"]
    if not isinstance(uci,str) or not re.fullmatch(r"[a-h][1-8][a-h][1-8][qrbn]?",uci):
        raise ValueError("Move must be in UCI notation.")
    board = board_for(state)
    move = chess.Move.from_uci(uci)
    if move not in board.legal_moves:
        raise ValueError("Illegal move. Ask the AI to choose again.")
    san = board.san(move)
    pause(state, now)
    board.push(move)
    state["moves"].append({"uci":uci,"san":san,"fen":board.fen()})
    adjudicate(state,board)

class Arena:
    def __init__(self, data_dir):
        self.dir = Path(data_dir)
        self.dir.mkdir(parents=True,exist_ok=True)
        self.lock = threading.RLock()
        self.file = self.dir/"current.json"
        self.state = json.loads(self.file.read_text()) if self.file.exists() else fresh()
        self.save()

    def save(self):
        tmp = self.file.with_suffix(".tmp")
        tmp.write_text(json.dumps(self.state,indent=2)+"\n")
        tmp.replace(self.file)

    def view(self, state=None):
        state = self.state if state is None else state
        now = time.time()
        if state is self.state and tick(state, now):
            self.save()
        view = json.loads(json.dumps(state))
        board = board_for(view)
        if view["active_since"] is not None:
            key = clock_key(board)
            view[key] = max(0,view[key]-max(0,round((now-view["active_since"])*1000)))
        view.update(fen=board.fen(), turn="white" if board.turn else "black",
                    player=PLAYERS[board.turn], check=board.is_check(),
                    running=view["active_since"] is not None, pgn=pgn_for(view),
                    prompt=prompt_for(view) if view["result"]=="*" else "")
        return view

    def command(self, action, data):
        now=time.time()
        state=self.state
        tick(state, now)
        try:
            if action == "start":
                if state["result"] != "*":
                    raise ValueError("Match is finished.")
                if data.get("match_id",state["id"])!=state["id"] or data.get("ply",len(state["moves"])+1)!=len(state["moves"])+1:
                    raise ValueError("Stale turn preparation. Refresh the arena.")
                if state["active_since"] is None:
                    state["active_since"]=now
            elif action == "pause":
                pause(state,now)
            elif action == "move":
                if not isinstance(data.get("response"),str):
                    raise ValueError("Missing response.")
                accept_move(state,data["response"],now)
            elif action == "new":
                next_state=fresh(data.get("seconds",START_SECONDS))
                pause(state,now)
                (self.dir/(state["id"]+".json")).write_text(json.dumps(state,indent=2)+"\n")
                self.state=next_state
            elif action == "publish":
                self.publish()
            else:
                raise ValueError("Unknown action.")
        finally:
            self.save()
        return self.view()

    def archives(self):
        return sorted([{"id":s["id"],"result":s["result"],"plies":len(s["moves"]),
                         "created_at":s["created_at"]}
                       for f in self.dir.glob("*.json") if re.fullmatch(r"[a-f0-9]{32}",f.stem)
                       for s in [json.loads(f.read_text())]],
                      key=lambda s:s["created_at"],reverse=True)

    def archive(self, identifier):
        if not re.fullmatch(r"[a-f0-9]{32}",identifier or ""):
            raise ValueError("Invalid match ID.")
        path=self.dir/(identifier+".json")
        if not path.exists():
            raise ValueError("Match not found.")
        return self.view(json.loads(path.read_text()))

    def publish(self):
        """Explicitly mirror only generated match files; no AI credentials."""
        env={**os.environ,"GIT_TERMINAL_PROMPT":"0","GCM_INTERACTIVE":"never"}
        def git(*args):
            r=subprocess.run(["git",*args],cwd=ROOT,env=env,capture_output=True,text=True,timeout=25)
            if r.returncode:
                raise ValueError("Git: "+(r.stderr or r.stdout or "command failed")[-1200:])
            return r.stdout.strip()
        if git("branch","--show-current") != "main":
            raise ValueError("Publish requires the local main branch.")
        if git("status","--porcelain","--","matches/game.json","matches/moves.pgn"):
            raise ValueError("Generated match files have local changes. Commit or restore them before publishing.")
        folder=ROOT/"matches"
        snapshot=self.view()
        snapshot.pop("prompt",None)
        snapshot.pop("pgn",None)
        (folder/"game.json").write_text(json.dumps(snapshot,indent=2)+"\n")
        (folder/"moves.pgn").write_text(pgn_for(self.state))
        if git("status","--porcelain","--","matches/game.json","matches/moves.pgn"):
            git("commit","--only","-m",f"Arena: mirror match {self.state['id'][:8]} ply {len(self.state['moves'])}","--","matches/game.json","matches/moves.pgn")
        git("push","origin","main")

def evaluate(fen):
    path=engine_path()
    if not path:
        raise ValueError("Stockfish not installed. Optional: brew install stockfish.")
    board=chess.Board(fen)
    with chess.engine.SimpleEngine.popen_uci(path,timeout=5) as engine:
        info=engine.analyse(board,chess.engine.Limit(time=0.3))
    score=info["score"].white()
    return {"cp":score.score(),"mate":score.mate()}

class Handler(BaseHTTPRequestHandler):
    def json_response(self, payload, code=200):
        body=json.dumps(payload).encode()
        self.send_response(code)
        self.send_header("Content-Type","application/json")
        self.send_header("Cache-Control","no-store")
        self.send_header("Content-Length",str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def valid_host(self):
        return self.headers.get("Host") in {f"127.0.0.1:{self.server.server_port}",f"localhost:{self.server.server_port}"}

    def do_GET(self):
        if not self.valid_host():
            return self.json_response({"error":"Local access only"},403)
        u=urlsplit(self.path)
        try:
            with self.server.arena.lock:
                arena=self.server.arena
                if u.path=="/api/state":
                    return self.json_response(arena.view())
                if u.path=="/api/archives":
                    return self.json_response(arena.archives())
                if u.path=="/api/archive":
                    return self.json_response(arena.archive(parse_qs(u.query).get("id",[""])[0]))
                if u.path=="/api/review":
                    identifier=parse_qs(u.query).get("id",[""])[0]
                    snapshot=arena.view() if not identifier or identifier==arena.state["id"] else arena.archive(identifier)
                else:
                    snapshot=None
                if u.path=="/api/eval":
                    fen=arena.view()["fen"]
                else:
                    fen=None
            if snapshot is not None:
                return self.json_response(self.server.review.snapshot(snapshot))
            if fen is not None:
                return self.json_response({"fen":fen,**evaluate(fen)})
            paths={"/":("index.html","text/html; charset=utf-8"),"/app.js":("app.js","text/javascript; charset=utf-8"),"/live-review.js":("live-review.js","text/javascript; charset=utf-8"),"/assist.js":("assist.js","text/javascript; charset=utf-8"),"/style.css":("style.css","text/css; charset=utf-8")}
            if u.path not in paths:
                return self.json_response({"error":"Not found"},404)
            name,ctype=paths[u.path]
            body=(ROOT/"web"/name).read_bytes()
            self.send_response(200)
            self.send_header("Content-Type",ctype)
            self.send_header("Content-Length",str(len(body)))
            self.send_header("Content-Security-Policy","default-src 'self'; style-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'")
            self.end_headers()
            self.wfile.write(body)
        except (ValueError,OSError,subprocess.SubprocessError,chess.engine.EngineError) as e:
            self.json_response({"error":str(e)},400)

    def do_POST(self):
        if not self.valid_host() or self.headers.get("X-Arena")!="1" or self.headers.get("Origin") not in (None,f"http://127.0.0.1:{self.server.server_port}",f"http://localhost:{self.server.server_port}"):
            return self.json_response({"error":"Local arena requests only"},403)
        try:
            n=int(self.headers.get("Content-Length","0"))
            if not 0<n<=16384:
                raise ValueError("Invalid request size.")
            data=json.loads(self.rfile.read(n))
            if not isinstance(data,dict):
                raise ValueError("Expected JSON object.")
            if not self.path.startswith("/api/"):
                raise ValueError("Unknown action.")
            with self.server.arena.lock:
                view=self.server.arena.command(self.path[5:],data)
            self.json_response(view)
        except (ValueError,OSError,subprocess.SubprocessError) as e:
            self.json_response({"error":str(e)},400)

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--port",type=int,default=8765)
    args=parser.parse_args()
    server=ThreadingHTTPServer(("127.0.0.1",args.port),Handler)
    server.arena=Arena(ROOT/".arena")
    server.review=ReviewService(ROOT/".arena")
    print(f"AI Chess Arena: http://127.0.0.1:{args.port}",flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()

if __name__=="__main__":
    main()
