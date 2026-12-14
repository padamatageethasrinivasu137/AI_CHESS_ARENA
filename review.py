"""Bounded, spectator-only Stockfish move review; never used by AI prompts."""
import hashlib
import json
import os
import queue
import shutil
import threading
import time
from pathlib import Path

import chess
import chess.engine

METHOD = "arena-review-v1"
NODES = 40000
CATEGORIES = ("Brilliant", "Great", "Best", "Excellent", "Good", "Book",
              "Inaccuracy", "Mistake", "Blunder")
# A deliberately small, transparent opening-prefix list, not a comprehensive book.
BOOK_LINES = (
    "e2e4 e7e5 g1f3 b8c6 f1b5 a7a6",
    "e2e4 e7e5 g1f3 b8c6 f1c4",
    "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6 c1e3 e7e5 d4b3 c8e6",
    "e2e4 c7c5 g1f3 b8c6 d2d4 c5d4 f3d4",
    "e2e4 e7e6 d2d4 d7d5 b1c3",
    "e2e4 c7c6 d2d4 d7d5 b1c3",
    "d2d4 d7d5 c2c4 e7e6 b1c3 g8f6",
    "d2d4 g8f6 c2c4 g7g6 b1c3 f8g7",
    "c2c4 e7e5 b1c3",
    "g1f3 d7d5 d2d4",
)
BOOK = {tuple(line.split()[:i]) for line in BOOK_LINES for i in range(1, len(line.split())+1)}
VALUES = {chess.PAWN:100, chess.KNIGHT:320, chess.BISHOP:330,
          chess.ROOK:500, chess.QUEEN:900}

def engine_path():
    configured = os.environ.get("STOCKFISH_PATH")
    if configured:
        return shutil.which(configured)
    return shutil.which("stockfish") or next(
        (p for p in ("/opt/homebrew/bin/stockfish", "/usr/local/bin/stockfish",
                     "/usr/games/stockfish") if os.path.isfile(p) and os.access(p, os.X_OK)), None)

def cp(score):
    return score.score()

def expected(score, ply):
    return score.wdl(model="sf", ply=ply).expectation()

def mate_sign(score):
    m = score.mate()
    if m is None:
        return 0
    return 1 if score.score(mate_score=100000)>0 else -1

def grade(best, played, *, is_best, second=None, book=False, sacrifice=False, ply=0):
    """Compare root searches from the mover's perspective. Labels are Arena heuristics."""
    loss = max(0.0, expected(best,ply)-expected(played,ply))
    cpl = max(0,cp(best)-cp(played)) if cp(best) is not None and cp(played) is not None else None
    bs, ps = mate_sign(best), mate_sign(played)
    comparable = cpl if cpl is not None else 0
    close = comparable<=30 and loss<=0.02 and bs==ps
    if bs!=ps and (ps==-1 or loss>=0.20):
        label="Blunder"
    elif comparable>=250 or loss>=0.20:
        label="Blunder"
    elif comparable>=120 or loss>=0.10 or (bs==1 and ps!=1):
        label="Mistake"
    elif comparable>=60 or loss>=0.05:
        label="Inaccuracy"
    elif sacrifice and close and expected(best,ply)>=0.50 and bs!=-1 and (cp(best) is None or cp(best)<=350) and bs!=1:
        label="Brilliant"
    elif book and close:
        label="Book"
    elif is_best:
        gap=(best.score(mate_score=100000)-second.score(mate_score=100000)) if second is not None else 0
        label="Great" if gap>=120 and expected(best,ply)>=0.35 else "Best"
    elif close:
        label="Excellent"
    else:
        label="Good"
    return {"label":label,"cpl":cpl,"expectation_loss":round(loss,5),
            "accuracy":round(100*(1-loss),1)}

def material(board, color):
    return sum(v*(len(board.pieces(p,color))-len(board.pieces(p,not color))) for p,v in VALUES.items())

def sacrifice_candidate(board, pv):
    if len(pv)<2:
        return False
    side=board.turn
    before=material(board,side)
    copy=board.copy()
    copy.push(pv[0])
    if not copy.is_capture(pv[1]):
        return False
    copy.push(pv[1])
    return before-material(copy,side)>=200

def fingerprint(moves, ply):
    return hashlib.sha256(" ".join(moves[:ply]).encode()).hexdigest()

def analyze_move(path, moves, ply, nodes=NODES):
    board=chess.Board()
    for uci in moves[:ply-1]:
        board.push_uci(uci)
    mover=board.turn
    move=chess.Move.from_uci(moves[ply-1])
    if move not in board.legal_moves:
        raise ValueError("Illegal recorded move.")
    limit=chess.engine.Limit(nodes=nodes)
    with chess.engine.SimpleEngine.popen_uci(path,timeout=10) as engine:
        opts={k:v for k,v in {"Threads":1,"Hash":32}.items() if k in engine.options}
        if opts:
            engine.configure(opts)
        candidates=engine.analyse(board,limit,multipv=min(2,board.legal_moves.count()))
        best=candidates[0]
        is_best=best["pv"][0]==move
        played=next((c for c in candidates if c["pv"][0]==move),None)
        if played is None:
            played=engine.analyse(board,limit,root_moves=[move])
        name=engine.id.get("name","Stockfish")
    best_score=best["score"].pov(mover)
    played_score=played["score"].pov(mover)
    after=board.copy()
    after.push(move)
    outcome=after.outcome(claim_draw=False)
    # The arena automatically adjudicates reached repetition / fifty-move claims.
    if (outcome and outcome.winner is None) or after.is_repetition(3) or after.is_fifty_moves():
        played_score=chess.engine.Cp(0)
        if is_best:
            best_score=played_score
    second=candidates[1]["score"].pov(mover) if len(candidates)>1 else None
    result=grade(best_score,played_score,is_best=is_best,second=second,
                 book=tuple(moves[:ply]) in BOOK,sacrifice=sacrifice_candidate(board,played["pv"]),
                 ply=board.ply())
    white=played_score if mover else -played_score
    result.update(ply=ply,uci=move.uci(),san=board.san(move),
                  player="ChatGPT" if mover else "Gemini",best_uci=best["pv"][0].uci(),
                  best_san=board.san(best["pv"][0]),white_cp=white.score(),white_mate=white.mate(),
                  best_cp=best_score.score(),best_mate=best_score.mate(),
                  played_cp=played_score.score(),played_mate=played_score.mate(),
                  depth=played.get("depth"),engine=name,nodes=nodes,
                  fingerprint=fingerprint(moves,ply))
    return result

class ReviewService:
    """One worker, bounded queue, atomic per-match cache; no match clock lock during searches."""
    def __init__(self, directory):
        self.dir=Path(directory)/"review"
        self.dir.mkdir(parents=True,exist_ok=True)
        self.lock=threading.RLock()
        self.cache={}
        self.pending=set()
        self.errors={}
        self.jobs=queue.Queue(maxsize=64)
        self.worker=threading.Thread(target=self.run,daemon=True,name="arena-stockfish")
        self.worker.start()

    def records(self, identifier):
        if identifier not in self.cache:
            path=self.dir/(identifier+".json")
            try:
                data=json.loads(path.read_text())
                self.cache[identifier]=data["records"] if data.get("method")==METHOD else {}
            except (OSError,ValueError,KeyError,TypeError):
                self.cache[identifier]={}
        return self.cache[identifier]

    def save(self, identifier):
        path=self.dir/(identifier+".json")
        tmp=path.with_suffix(".tmp")
        tmp.write_text(json.dumps({"method":METHOD,"records":self.records(identifier)},indent=2)+"\n")
        tmp.replace(path)

    def snapshot(self, state):
        identifier=state["id"]
        moves=tuple(m["uci"] for m in state["moves"])
        path=engine_path()
        with self.lock:
            existing=self.records(identifier)
            complete={}
            missing=[]
            errors=[]
            for ply in range(1,len(moves)+1):
                fp=fingerprint(moves,ply)
                entry=existing.get(str(ply))
                if entry and entry.get("fingerprint")==fp:
                    complete[str(ply)]=entry
                else:
                    key=(identifier,ply,fp)
                    missing.append((ply,key))
                    if key in self.errors:
                        errors.append(self.errors[key][1])
            # Prioritize the latest accepted move, then backfill older positions.
            order=missing[-1:]+missing[:-1]
            if path:
                added=0
                for ply,key in order:
                    if added>=4 or self.jobs.full():
                        break
                    if key in self.pending or (key in self.errors and time.monotonic()-self.errors[key][0]<30):
                        continue
                    self.pending.add(key)
                    self.jobs.put_nowait((key,moves,path))
                    added+=1
            return {"id":identifier,"method":METHOD,"nodes":NODES,
                    "available":bool(path),"total":len(moves),"completed":len(complete),
                    "records":complete,"error":errors[-1] if errors else "",
                    "status":"missing" if not path else "ready" if not missing else "analyzing"}

    def run(self):
        while True:
            key,moves,path=self.jobs.get()
            identifier,ply,_=key
            try:
                result=analyze_move(path,moves,ply)
                with self.lock:
                    self.records(identifier)[str(ply)]=result
                    self.save(identifier)
                    self.errors.pop(key,None)
            except Exception as exc:
                with self.lock:
                    self.errors[key]=(time.monotonic(),str(exc)[:400])
            finally:
                with self.lock:
                    self.pending.discard(key)
                self.jobs.task_done()
