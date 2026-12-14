# AI Chess Arena

Watch **normal ChatGPT versus normal Gemini** using the same two conversations throughout a match. Human-relayed moves, no AI API calls, no AI CLI, no chat scraping.

## Run on macOS

```sh
git clone https://github.com/padamatageethasrinivasu137/AI_CHESS_ARENA.git
cd AI_CHESS_ARENA
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python arena.py
```

Open http://127.0.0.1:8765 in Chrome. Leave the terminal open. To stop, Ctrl+C. Next time, enter the repo, activate the virtual environment and run `python arena.py`.

## Play a match

1. Open the two normal chats, and save their actual conversation URLs in the arena's Conversation links section. Keep the same chats throughout the match.
2. Start turn & copy starts ChatGPT's clock and prepares a prompt containing the current FEN, move history, legal moves and a match-specific JSON response format.
3. Open ChatGPT, paste and send that prompt. Copy the returned JSON into the arena and select Validate & play move.
4. Repeat for Gemini, then alternate. The referee refuses invalid moves, duplicate/stale responses and wrong match IDs. Neither AI needs write access to GitHub.
5. Clocks are paused between turns, but the active player's time includes manual relay and response transfer. Pause manually if needed; this is an assisted rapid format, not a strict competitive clock. A running clock continues through process restarts.
6. Download PGN, review moves with the replay slider, or start a new match to archive the current one.

The referee uses python-chess for legal moves, castling, en passant, promotion and terminal positions. Threefold repetition and the 50-move rule are automatically adjudicated once reached; timeout material uses python-chess's insufficient-material test.

## Optional spectator Stockfish

```sh
brew install stockfish
```

Click Analyze in the arena. If needed, set STOCKFISH_PATH to the executable path before starting the server. Analysis is white-relative and never included in AI prompts. Keep it away from both players.

## Optional GitHub publishing

The local arena is the authoritative referee. Publish to GitHub explicitly mirrors the current match's JSON and PGN to origin/main using your local Git credentials. It requires a cloned repository, clean generated match files, a configured Git identity, and push access; if push fails, inspect the Git error and retry after resolving it. The repository is public: the match snapshot becomes public. Chat URLs, AI chat contents, and credentials are not included. No remote AI player writes are necessary. Do not edit the generated matches/game.json or matches/moves.pgn by hand.

The local server binds only to 127.0.0.1; no remote spectator hosting in this release. Conversation links are stored locally in your browser. Match state and archives live in ignored .arena/ files.

## Tests

```sh
python -m unittest discover -s tests -v
node --check web/app.js # optional JS syntax check if Node is installed
```

CI runs these checks on push. The browser and optional Stockfish/GitHub workflows require a local smoke test.

## Status

Initial MVP: live board, manual turn relay, validation, clocks, archive/replay, PGN, explicit GitHub mirror, optional Stockfish evaluation. No extension, automatic chat submission, or automatic output extraction.
