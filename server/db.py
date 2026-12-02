"""SQLite persistence layer for Doodle Doodle! with tables for
rooms, players, words, rounds, guesses, and scores."""

import json
import os
import sqlite3
import time
from typing import Any

from .words_data import WORD_BANK

DEFAULT_DB_PATH = os.path.join(
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
    "data",
    "doodle_doodle.db",
)


class Database:
    def __init__(self, db_path: str = DEFAULT_DB_PATH) -> None:
        self.db_path = db_path
        if db_path != ":memory:":
            os.makedirs(os.path.dirname(db_path), exist_ok=True)
        self.conn = sqlite3.connect(db_path, check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA foreign_keys = ON;")
        if db_path != ":memory:":
            self.conn.execute("PRAGMA journal_mode = WAL;")
        self._init_schema()
        self._seed_words()

    def _init_schema(self) -> None:
        with self.conn:
            self.conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS rooms (
                    code TEXT PRIMARY KEY,
                    host_player_id TEXT,
                    status TEXT NOT NULL DEFAULT 'lobby',
                    settings_json TEXT NOT NULL,
                    current_round INTEGER NOT NULL DEFAULT 0,
                    created_at REAL NOT NULL,
                    updated_at REAL NOT NULL
                );

                CREATE TABLE IF NOT EXISTS players (
                    id TEXT PRIMARY KEY,
                    room_code TEXT NOT NULL,
                    username TEXT NOT NULL,
                    avatar TEXT NOT NULL,
                    score INTEGER NOT NULL DEFAULT 0,
                    is_ready INTEGER NOT NULL DEFAULT 0,
                    is_connected INTEGER NOT NULL DEFAULT 1,
                    join_order INTEGER NOT NULL,
                    session_token TEXT NOT NULL UNIQUE,
                    last_seen REAL NOT NULL,
                    FOREIGN KEY (room_code) REFERENCES rooms(code) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS words (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    word TEXT NOT NULL UNIQUE,
                    difficulty TEXT NOT NULL,
                    category TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS rounds (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    room_code TEXT NOT NULL,
                    round_number INTEGER NOT NULL,
                    turn_index INTEGER NOT NULL,
                    drawer_id TEXT NOT NULL,
                    word_id INTEGER,
                    secret_word TEXT,
                    status TEXT NOT NULL,
                    started_at REAL NOT NULL,
                    ended_at REAL,
                    drawer_points INTEGER NOT NULL DEFAULT 0,
                    reaction_count INTEGER NOT NULL DEFAULT 0,
                    wrong_guess_count INTEGER NOT NULL DEFAULT 0,
                    FOREIGN KEY (room_code) REFERENCES rooms(code) ON DELETE CASCADE,
                    FOREIGN KEY (drawer_id) REFERENCES players(id) ON DELETE CASCADE,
                    FOREIGN KEY (word_id) REFERENCES words(id)
                );

                CREATE TABLE IF NOT EXISTS guesses (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    round_id INTEGER NOT NULL,
                    player_id TEXT NOT NULL,
                    guess_text TEXT NOT NULL,
                    is_correct INTEGER NOT NULL,
                    guess_order INTEGER,
                    points_awarded INTEGER NOT NULL DEFAULT 0,
                    elapsed_ms INTEGER NOT NULL DEFAULT 0,
                    created_at REAL NOT NULL,
                    FOREIGN KEY (round_id) REFERENCES rounds(id) ON DELETE CASCADE,
                    FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS scores (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    room_code TEXT NOT NULL,
                    round_id INTEGER NOT NULL,
                    player_id TEXT NOT NULL,
                    points_delta INTEGER NOT NULL,
                    role TEXT NOT NULL,
                    created_at REAL NOT NULL,
                    FOREIGN KEY (room_code) REFERENCES rooms(code) ON DELETE CASCADE,
                    FOREIGN KEY (round_id) REFERENCES rounds(id) ON DELETE CASCADE,
                    FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE
                );
                """
            )

    def _seed_words(self) -> None:
        cur = self.conn.execute("SELECT COUNT(*) FROM words")
        count = cur.fetchone()[0]
        if count >= len(WORD_BANK):
            return
        with self.conn:
            self.conn.executemany(
                "INSERT OR IGNORE INTO words (word, difficulty, category) VALUES (?, ?, ?)",
                WORD_BANK,
            )

    # --- Room operations ---
    def create_room(self, code: str, host_player_id: str, settings: dict[str, Any]) -> None:
        now = time.time()
        with self.conn:
            self.conn.execute(
                """
                INSERT INTO rooms (code, host_player_id, status, settings_json, current_round, created_at, updated_at)
                VALUES (?, ?, 'lobby', ?, 0, ?, ?)
                """,
                (code, host_player_id, json.dumps(settings), now, now),
            )

    def get_room(self, code: str) -> dict[str, Any] | None:
        row = self.conn.execute("SELECT * FROM rooms WHERE code = ?", (code,)).fetchone()
        if not row:
            return None
        d = dict(row)
        d["settings"] = json.loads(d["settings_json"])
        return d

    def update_room_state(
        self,
        code: str,
        status: str | None = None,
        host_player_id: str | None = None,
        settings: dict[str, Any] | None = None,
        current_round: int | None = None,
    ) -> None:
        fields = ["updated_at = ?"]
        vals: list[Any] = [time.time()]
        if status is not None:
            fields.append("status = ?")
            vals.append(status)
        if host_player_id is not None:
            fields.append("host_player_id = ?")
            vals.append(host_player_id)
        if settings is not None:
            fields.append("settings_json = ?")
            vals.append(json.dumps(settings))
        if current_round is not None:
            fields.append("current_round = ?")
            vals.append(current_round)
        vals.append(code)
        with self.conn:
            self.conn.execute(f"UPDATE rooms SET {', '.join(fields)} WHERE code = ?", vals)

    # --- Player operations ---
    def upsert_player(
        self,
        player_id: str,
        room_code: str,
        username: str,
        avatar: str,
        join_order: int,
        session_token: str,
    ) -> None:
        now = time.time()
        with self.conn:
            self.conn.execute(
                """
                INSERT INTO players (id, room_code, username, avatar, score, is_ready, is_connected, join_order, session_token, last_seen)
                VALUES (?, ?, ?, ?, 0, 0, 1, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    username = excluded.username,
                    avatar = excluded.avatar,
                    is_connected = 1,
                    last_seen = excluded.last_seen
                """,
                (player_id, room_code, username, avatar, join_order, session_token, now),
            )

    def update_player(
        self,
        player_id: str,
        score: int | None = None,
        is_ready: bool | None = None,
        is_connected: bool | None = None,
    ) -> None:
        fields = ["last_seen = ?"]
        vals: list[Any] = [time.time()]
        if score is not None:
            fields.append("score = ?")
            vals.append(score)
        if is_ready is not None:
            fields.append("is_ready = ?")
            vals.append(1 if is_ready else 0)
        if is_connected is not None:
            fields.append("is_connected = ?")
            vals.append(1 if is_connected else 0)
        vals.append(player_id)
        with self.conn:
            self.conn.execute(f"UPDATE players SET {', '.join(fields)} WHERE id = ?", vals)

    def reset_room_scores_and_ready(self, room_code: str) -> None:
        with self.conn:
            self.conn.execute(
                "UPDATE players SET score = 0, is_ready = 0 WHERE room_code = ?",
                (room_code,),
            )

    def delete_player(self, player_id: str) -> None:
        with self.conn:
            self.conn.execute("DELETE FROM players WHERE id = ?", (player_id,))

    # --- Word operations ---
    def get_random_words(
        self,
        difficulty: str,
        exclude_words: set[str],
        count: int = 4,
    ) -> list[dict[str, Any]]:
        if difficulty in ("easy", "medium", "hard"):
            rows = self.conn.execute(
                "SELECT id, word, difficulty, category FROM words WHERE difficulty = ? ORDER BY RANDOM()",
                (difficulty,),
            ).fetchall()
        else:
            # Mixed: try to get balanced mix across difficulties
            easy = self.conn.execute(
                "SELECT id, word, difficulty, category FROM words WHERE difficulty = 'easy' ORDER BY RANDOM()"
            ).fetchall()
            med = self.conn.execute(
                "SELECT id, word, difficulty, category FROM words WHERE difficulty = 'medium' ORDER BY RANDOM()"
            ).fetchall()
            hard = self.conn.execute(
                "SELECT id, word, difficulty, category FROM words WHERE difficulty = 'hard' ORDER BY RANDOM()"
            ).fetchall()
            rows = []
            max_len = max(len(easy), len(med), len(hard))
            for i in range(max_len):
                if i < len(easy):
                    rows.append(easy[i])
                if i < len(med):
                    rows.append(med[i])
                if i < len(hard):
                    rows.append(hard[i])

        selected: list[dict[str, Any]] = []
        seen = set()
        for r in rows:
            w = r["word"]
            if w.lower() in exclude_words or w.lower() in seen:
                continue
            seen.add(w.lower())
            selected.append(dict(r))
            if len(selected) >= count:
                break

        # Fallback if room exhausted the entire word bank
        if len(selected) < count:
            for r in rows:
                w = r["word"]
                if w.lower() in seen:
                    continue
                seen.add(w.lower())
                selected.append(dict(r))
                if len(selected) >= count:
                    break
        return selected

    # --- Round, guess & score logging ---
    def create_round(
        self,
        room_code: str,
        round_number: int,
        turn_index: int,
        drawer_id: str,
    ) -> int:
        with self.conn:
            cur = self.conn.execute(
                """
                INSERT INTO rounds (room_code, round_number, turn_index, drawer_id, status, started_at)
                VALUES (?, ?, ?, ?, 'selecting_word', ?)
                """,
                (room_code, round_number, turn_index, drawer_id, time.time()),
            )
            return int(cur.lastrowid)

    def set_round_word(self, round_id: int, word_id: int, secret_word: str) -> None:
        with self.conn:
            self.conn.execute(
                """
                UPDATE rounds
                SET word_id = ?, secret_word = ?, status = 'drawing', started_at = ?
                WHERE id = ?
                """,
                (word_id, secret_word, time.time(), round_id),
            )

    def finish_round(
        self,
        round_id: int,
        drawer_points: int,
        reaction_count: int,
        wrong_guess_count: int,
    ) -> None:
        with self.conn:
            self.conn.execute(
                """
                UPDATE rounds
                SET status = 'finished', ended_at = ?, drawer_points = ?, reaction_count = ?, wrong_guess_count = ?
                WHERE id = ?
                """,
                (time.time(), drawer_points, reaction_count, wrong_guess_count, round_id),
            )

    def record_guess(
        self,
        round_id: int,
        player_id: str,
        guess_text: str,
        is_correct: bool,
        guess_order: int | None,
        points_awarded: int,
        elapsed_ms: int,
    ) -> None:
        with self.conn:
            self.conn.execute(
                """
                INSERT INTO guesses (round_id, player_id, guess_text, is_correct, guess_order, points_awarded, elapsed_ms, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    round_id,
                    player_id,
                    guess_text,
                    1 if is_correct else 0,
                    guess_order,
                    points_awarded,
                    elapsed_ms,
                    time.time(),
                ),
            )

    def record_score(
        self,
        room_code: str,
        round_id: int,
        player_id: str,
        points_delta: int,
        role: str,
    ) -> None:
        with self.conn:
            self.conn.execute(
                """
                INSERT INTO scores (room_code, round_id, player_id, points_delta, role, created_at)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (room_code, round_id, player_id, points_delta, role, time.time()),
            )
