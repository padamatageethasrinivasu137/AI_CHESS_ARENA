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

Live review begins automatically when Stockfish is available. If needed, set STOCKFISH_PATH to the executable path before starting the server. Analysis is white-relative and never included in AI prompts. Keep it away from both players.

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

MVP plus assisted-turn extension and live Stockfish review. No automatic chat submission or automatic output extraction.

## v0.2.0 — assisted turns and live review

Install Stockfish once with `brew install stockfish` (or configure `STOCKFISH_PATH`). The arena searches each accepted move in a background worker using 40,000 nodes per root search, one thread and 32 MB hash. It backfills earlier moves when the current or archived game is opened. Results are cached locally under `.arena/review/`. No analysis is appended to prompts or sent to the AI tabs. The live table shows Brilliant, Great, Best, Excellent, Good, Book, Inaccuracy, Mistake, Blunder and Pending. Grades are transparent Arena heuristics, not Chess.com labels; Brilliant requires a sound near-best material-sacrifice candidate in the engine PV; Book uses a limited built-in opening prefix list. Arena accuracy averages 100 × (1 − lost Stockfish WDL expected score); average centipawn loss excludes mate scores. The evaluation graph is white-relative and bounded for display. Node-limited grades are provisional.

### Chrome turn assistant

1. Open `chrome://extensions`, enable Developer mode and choose Load unpacked. Select this repository's `extension` folder. Pin AI Chess Arena Turn Assistant.
2. Refresh `http://127.0.0.1:8765/` and save the full existing ChatGPT `/c/…` and Gemini `/app/…` URLs. The extension currently supports the default port 8765.
3. Click Prepare next turn. It starts the clock, opens the exact saved chat tab and fills an empty composer with the generated chess prompt. Confirm Send yourself. Existing drafts are never overwritten. If the chat UI changed, use the original Copy prompt/manual paste workflow.
4. Copy the JSON response using the chat's native Copy control. Click the pinned extension icon (or Alt+Shift+A) to return to the arena. Click Import copied move to read your clipboard once, validate the response, and play it. The optional Prepare opponent automatically checkbox opens/prepares the next turn after a successful import.
5. The extension does not read assistant outputs, scrape conversation text, submit messages, access cookies or call AI APIs. Host permissions are limited to the two chat domains and localhost. No credentials are stored. You can disable the extension and use manual relay at any time.

The original local match files and archives are preserved. Restart the Python server and reload the unpacked extension after pulling an update. Test the two real chat composers locally because their UI may change without notice.

### v0.2.1 turn assistant troubleshooting

Reload the unpacked extension after updating, then refresh the arena. If Prepare next turn does nothing, open both existing chat tabs, expand Conversation links and choose Find open AI chats. Select one conversation for each provider. The selected URLs are stored locally. Preparation errors and progress now appear directly below the turn buttons. A new clock is paused after a failed preparation. ChatGPT project conversations and Gemini account-prefixed conversation URLs are accepted; the extension continues to require manual Send and Copy. If no composer is found, use the manual fallback and report the displayed error.

### v0.2.2 composer compatibility

The extension now searches provider-specific composer selectors, scoped editor containers and a single unambiguous visible message editor. It no longer waits for the tab's global load status to be complete, rechecks the saved conversation URL before inserting, preserves existing drafts, and reports the last detection error. Reload the extension and refresh the arena after updating. Real ChatGPT and Gemini composer compatibility must still be smoke-tested on the user's Chrome session. No messages are sent and no assistant responses are read by the extension.
