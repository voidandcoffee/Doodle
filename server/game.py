"""Server-authoritative real-time game manager for Doodle Doodle!"""

import asyncio
import copy
import random
import re
import secrets
import time
import uuid
from dataclasses import dataclass, field
from typing import Any, Callable, Awaitable

from .db import Database
from .scoring import (
    build_word_mask,
    calculate_drawer_points,
    calculate_guesser_points,
    contains_secret_word,
    is_close_guess,
    is_correct_guess,
)

AVATARS = [
    "cat",
    "frog",
    "ghost",
    "bunny",
    "bear",
    "duck",
    "mushroom",
    "cloud",
    "fox",
    "axolotl",
    "panda",
    "chick",
]

DEFAULT_SETTINGS = {
    "min_players": 3,
    "max_players": 8,
    "rounds": 3,
    "draw_time": 60,
    "difficulty": "mixed",
    "guesser_base_points": 100,
    "guesser_step_points": 20,
    "guesser_min_points": 20,
}

WORD_SELECT_SECONDS = 15
ROUND_RESULTS_SECONDS = 8

ROOM_CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


def sanitize_username(name: str) -> tuple[bool, str, str]:
    if not isinstance(name, str):
        return False, "", "Username must be text."
    cleaned = re.sub(r"\s+", " ", name.strip())
    if len(cleaned) < 2:
        return False, "", "Username must be at least 2 characters."
    if len(cleaned) > 18:
        return False, "", "Username must be 18 characters or fewer."
    if not re.match(r"^[\w\s\-\.\!\?✨♡]+$", cleaned, re.UNICODE):
        return False, "", "Please use letters, numbers, spaces, or basic symbols."
    return True, cleaned, ""


def pick_round_caption(correct_count: int, total_guessers: int) -> str:
    if total_guessers == 0:
        return "A cozy solo masterpiece!"
    if correct_count == 0:
        return random.choice([
            "Nobody could crack that one!",
            "A mystery wrapped in a doodle!",
            "Even the detective frog is confused!",
        ])
    if correct_count >= total_guessers:
        return random.choice([
            "Everyone got it! Pure telepathy!",
            "A masterpiece... obviously!",
            "100% braincell alignment!",
        ])
    if correct_count == 1:
        return random.choice([
            "The doodle detective strikes again!",
            "That was a tricky one!",
            "Only one eagle-eyed guesser survived!",
        ])
    return random.choice([
        "You got it!",
        "A masterpiece... allegedly.",
        "Cozy chaos at its finest!",
        "So much artistic drama!",
    ])


@dataclass
class PlayerState:
    id: str
    room_code: str
    username: str
    avatar: str
    join_order: int
    session_token: str
    score: int = 0
    is_ready: bool = False
    is_connected: bool = True
    total_correct_guesses: int = 0
    total_drawer_points: int = 0
    total_guessed_drawings: int = 0


@dataclass
class GuesserRecord:
    player_id: str
    username: str
    avatar: str
    position: int
    points: int
    elapsed_ms: int
    timestamp: float


@dataclass
class TurnState:
    round_id: int
    round_number: int
    turn_index: int
    drawer_id: str
    word_options: list[dict[str, Any]] = field(default_factory=list)
    selected_word: dict[str, Any] | None = None
    phase: str = "selecting_word"  # selecting_word | drawing | round_results
    phase_ends_at: float = 0.0
    draw_started_at: float = 0.0
    strokes: list[dict[str, Any]] = field(default_factory=list)
    redo_stack: list[dict[str, Any]] = field(default_factory=list)
    correct_guessers: dict[str, GuesserRecord] = field(default_factory=dict)
    revealed_indices: set[int] = field(default_factory=set)
    last_hint_level: int = 0
    wrong_guess_count: int = 0
    reaction_count: int = 0
    drawer_points: int = 0
    caption: str = ""
    guess_results: list[dict[str, Any]] = field(default_factory=list)
    participant_ids: list[str] = field(default_factory=list)


@dataclass
class CompletedRoundStat:
    round_number: int
    turn_index: int
    drawer_id: str
    drawer_username: str
    drawer_avatar: str
    word: str
    drawer_points: int
    correct_count: int
    wrong_guess_count: int
    reaction_count: int
    fastest_guess: GuesserRecord | None


@dataclass
class RoomState:
    code: str
    host_player_id: str
    status: str = "lobby"  # lobby | playing | final_results
    settings: dict[str, Any] = field(default_factory=lambda: copy.deepcopy(DEFAULT_SETTINGS))
    players: dict[str, PlayerState] = field(default_factory=dict)
    next_join_order: int = 1
    current_round: int = 0
    turn_order: list[str] = field(default_factory=list)
    turn_cursor: int = 0
    current_turn: TurnState | None = None
    used_words: set[str] = field(default_factory=set)
    completed_rounds: list[CompletedRoundStat] = field(default_factory=list)
    chat_history: list[dict[str, Any]] = field(default_factory=list)
    timer_task: asyncio.Task | None = None
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)


SendFn = Callable[[str, dict[str, Any]], Awaitable[None]]


class GameManager:
    def __init__(self, db: Database) -> None:
        self.db = db
        self.rooms: dict[str, RoomState] = {}
        # connection_id -> (room_code, player_id, send_fn)
        self.connections: dict[str, tuple[str, str, SendFn]] = {}
        # player_id -> set of connection_ids
        self.player_conns: dict[str, set[str]] = {}

    def _generate_room_code(self) -> str:
        for _ in range(50):
            code = "".join(random.choice(ROOM_CODE_CHARS) for _ in range(6))
            if code not in self.rooms and not self.db.get_room(code):
                return code
        return secrets.token_hex(3).upper()

    def _validate_avatar(self, avatar: str) -> str:
        return avatar if avatar in AVATARS else AVATARS[0]

    def _ordered_players(self, room: RoomState, connected_only: bool = False) -> list[PlayerState]:
        plist = sorted(room.players.values(), key=lambda p: p.join_order)
        if connected_only:
            return [p for p in plist if p.is_connected]
        return plist

    async def send_to_conn(self, conn_id: str, payload: dict[str, Any]) -> None:
        info = self.connections.get(conn_id)
        if not info:
            return
        _, _, send_fn = info
        try:
            await send_fn(conn_id, payload)
        except Exception:
            pass

    async def send_to_player(self, player_id: str, payload: dict[str, Any]) -> None:
        for conn_id in list(self.player_conns.get(player_id, set())):
            await self.send_to_conn(conn_id, payload)

    async def broadcast_room(
        self,
        room: RoomState,
        payload_or_fn: dict[str, Any] | Callable[[PlayerState], dict[str, Any]],
        exclude_player_id: str | None = None,
    ) -> None:
        for player in list(room.players.values()):
            if not player.is_connected:
                continue
            if exclude_player_id and player.id == exclude_player_id:
                continue
            msg = payload_or_fn(player) if callable(payload_or_fn) else payload_or_fn
            await self.send_to_player(player.id, msg)

    def _serialize_players(self, room: RoomState) -> list[dict[str, Any]]:
        ordered = self._ordered_players(room)
        top_score = max((p.score for p in ordered), default=0)
        drawer_id = room.current_turn.drawer_id if room.current_turn else None
        guessed_ids = set(room.current_turn.correct_guessers.keys()) if room.current_turn else set()

        result = []
        for p in ordered:
            result.append({
                "id": p.id,
                "username": p.username,
                "avatar": p.avatar,
                "score": p.score,
                "is_ready": p.is_ready,
                "is_connected": p.is_connected,
                "is_host": p.id == room.host_player_id,
                "is_leader": top_score > 0 and p.score == top_score,
                "is_drawer": p.id == drawer_id,
                "has_guessed": p.id in guessed_ids,
            })
        return result

    def build_room_snapshot_for_player(self, room: RoomState, viewer_id: str) -> dict[str, Any]:
        """Build full room state filtered strictly so secret words never leak to guessers."""
        turn_payload = None
        if room.current_turn:
            t = room.current_turn
            is_drawer = viewer_id == t.drawer_id
            drawer = room.players.get(t.drawer_id)
            word_str = t.selected_word["word"] if t.selected_word else None

            # NEVER expose secret_word or word_options to non-drawers during selecting_word / drawing
            visible_word = None
            visible_options = None
            masked_word = None
            word_length = None
            word_parts = None
            word_category = None

            if t.phase == "selecting_word":
                if is_drawer:
                    visible_options = [
                        {"id": w["id"], "word": w["word"], "difficulty": w["difficulty"], "category": w["category"]}
                        for w in t.word_options
                    ]
            elif t.phase == "drawing" and word_str:
                word_length = len(word_str.replace(" ", ""))
                word_parts = [len(part) for part in word_str.split(" ") if part]
                word_category = t.selected_word["category"]
                masked_word = build_word_mask(word_str, t.revealed_indices)
                if is_drawer:
                    visible_word = word_str
            elif t.phase == "round_results" and word_str:
                visible_word = word_str
                masked_word = word_str
                word_length = len(word_str.replace(" ", ""))
                word_category = t.selected_word["category"]

            turn_payload = {
                "round_number": t.round_number,
                "turn_index": t.turn_index,
                "total_turns_in_round": max(1, len(room.turn_order)),
                "drawer_id": t.drawer_id,
                "drawer_username": drawer.username if drawer else "Doodler",
                "drawer_avatar": drawer.avatar if drawer else "cat",
                "phase": t.phase,
                "phase_ends_at": t.phase_ends_at,
                "server_now": time.time(),
                "word_options": visible_options,
                "secret_word": visible_word,
                "masked_word": masked_word,
                "word_length": word_length,
                "word_parts": word_parts,
                "word_category": word_category,
                "strokes": t.strokes if t.phase in ("drawing", "round_results") else [],
                "can_undo": is_drawer and len(t.strokes) > 0,
                "can_redo": is_drawer and len(t.redo_stack) > 0,
                "has_guessed": viewer_id in t.correct_guessers,
                "guessed_player_ids": list(t.correct_guessers.keys()),
                "results": (
                    {
                        "secret_word": word_str,
                        "drawer_id": t.drawer_id,
                        "drawer_username": drawer.username if drawer else "Doodler",
                        "drawer_avatar": drawer.avatar if drawer else "cat",
                        "drawer_points": t.drawer_points,
                        "caption": t.caption,
                        "guess_results": t.guess_results,
                    }
                    if t.phase == "round_results"
                    else None
                ),
            }

        final_results = self._build_final_results(room) if room.status == "final_results" else None

        return {
            "type": "room_state",
            "room": {
                "code": room.code,
                "status": room.status,
                "host_player_id": room.host_player_id,
                "settings": room.settings,
                "current_round": room.current_round,
                "players": self._serialize_players(room),
                "turn": turn_payload,
                "final_results": final_results,
                "chat_history": room.chat_history[-50:],
            },
            "you": {
                "player_id": viewer_id,
                "is_host": viewer_id == room.host_player_id,
            },
        }

    async def broadcast_room_state(self, room: RoomState) -> None:
        await self.broadcast_room(room, lambda p: self.build_room_snapshot_for_player(room, p.id))

    # --- Connection & Room Actions ---
    def register_connection(self, conn_id: str, room_code: str, player_id: str, send_fn: SendFn) -> None:
        self.connections[conn_id] = (room_code, player_id, send_fn)
        self.player_conns.setdefault(player_id, set()).add(conn_id)

    async def handle_disconnect(self, conn_id: str) -> None:
        info = self.connections.pop(conn_id, None)
        if not info:
            return
        room_code, player_id, _ = info
        conns = self.player_conns.get(player_id)
        if conns:
            conns.discard(conn_id)
            if conns:
                return  # player still has another open socket
            self.player_conns.pop(player_id, None)

        room = self.rooms.get(room_code)
        if not room:
            return

        async with room.lock:
            player = room.players.get(player_id)
            if not player:
                return
            player.is_connected = False
            self.db.update_player(player_id, is_connected=False)

            # Promote host if host disconnected
            connected = self._ordered_players(room, connected_only=True)
            if not connected:
                # Cancel active timer if everyone disconnected
                if room.timer_task and not room.timer_task.done():
                    room.timer_task.cancel()
                return

            if room.host_player_id == player_id:
                new_host = connected[0]
                room.host_player_id = new_host.id
                self.db.update_room_state(room.code, host_player_id=new_host.id)
                self._append_system_chat(room, f"{new_host.username} is now the room host!")

            self._append_system_chat(room, f"{player.username} stepped away.")

            if room.status == "playing" and room.current_turn:
                t = room.current_turn
                if player_id == t.drawer_id and t.phase in ("selecting_word", "drawing"):
                    # Drawer left mid-turn -> wrap up turn cleanly so game continues
                    self._append_system_chat(room, f"{player.username} disconnected mid-doodle! Moving on...")
                    await self._end_turn_locked(room, reason="drawer_disconnected")
                    return
                elif t.phase == "drawing":
                    # Check if all remaining connected guessers have guessed
                    active_guessers = [
                        p for p in connected if p.id != t.drawer_id
                    ]
                    if active_guessers and all(p.id in t.correct_guessers for p in active_guessers):
                        await self._end_turn_locked(room, reason="all_guessed")
                        return

            await self.broadcast_room_state(room)

    async def create_room(
        self,
        conn_id: str,
        username: str,
        avatar: str,
        send_fn: SendFn,
    ) -> None:
        ok, clean_name, err = sanitize_username(username)
        if not ok:
            await send_fn(conn_id, {"type": "error", "message": err})
            return

        code = self._generate_room_code()
        player_id = str(uuid.uuid4())
        session_token = secrets.token_urlsafe(24)
        avatar = self._validate_avatar(avatar)

        room = RoomState(
            code=code,
            host_player_id=player_id,
            status="lobby",
            settings=copy.deepcopy(DEFAULT_SETTINGS),
        )
        player = PlayerState(
            id=player_id,
            room_code=code,
            username=clean_name,
            avatar=avatar,
            join_order=1,
            session_token=session_token,
        )
        room.players[player_id] = player
        room.next_join_order = 2
        self.rooms[code] = room

        self.db.create_room(code, player_id, room.settings)
        self.db.upsert_player(player_id, code, clean_name, avatar, 1, session_token)
        self.register_connection(conn_id, code, player_id, send_fn)

        self._append_system_chat(room, f"Welcome to Doodle Doodle! {clean_name} opened room {code}.")

        await send_fn(
            conn_id,
            {
                "type": "session_established",
                "room_code": code,
                "player_id": player_id,
                "session_token": session_token,
            },
        )
        await self.broadcast_room_state(room)

    async def join_room(
        self,
        conn_id: str,
        room_code: str,
        username: str,
        avatar: str,
        send_fn: SendFn,
    ) -> None:
        code = (room_code or "").strip().upper()
        if not re.match(r"^[A-Z0-9]{4,8}$", code):
            await send_fn(conn_id, {"type": "error", "message": "Please enter a valid 6-character room code."})
            return

        room = self.rooms.get(code)
        if not room:
            await send_fn(conn_id, {"type": "error", "message": f"Room '{code}' was not found. Double-check the code!"})
            return

        ok, clean_name, err = sanitize_username(username)
        if not ok:
            await send_fn(conn_id, {"type": "error", "message": err})
            return

        async with room.lock:
            connected = self._ordered_players(room, connected_only=True)
            if len(connected) >= room.settings["max_players"]:
                await send_fn(conn_id, {"type": "error", "message": "This doodle room is full!"})
                return

            # Prevent duplicate active usernames within the same room (case-insensitive)
            lower_name = clean_name.lower()
            for existing in room.players.values():
                if existing.is_connected and existing.username.lower() == lower_name:
                    await send_fn(
                        conn_id,
                        {
                            "type": "error",
                            "message": f"Someone named '{existing.username}' is already in this room! Pick another name.",
                        },
                    )
                    return

            player_id = str(uuid.uuid4())
            session_token = secrets.token_urlsafe(24)
            avatar = self._validate_avatar(avatar)
            join_order = room.next_join_order
            room.next_join_order += 1

            player = PlayerState(
                id=player_id,
                room_code=code,
                username=clean_name,
                avatar=avatar,
                join_order=join_order,
                session_token=session_token,
            )
            room.players[player_id] = player
            if room.status == "playing" and player_id not in room.turn_order:
                room.turn_order.append(player_id)

            self.db.upsert_player(player_id, code, clean_name, avatar, join_order, session_token)
            self.register_connection(conn_id, code, player_id, send_fn)

            self._append_system_chat(room, f"{clean_name} hopped into the room!")

            await send_fn(
                conn_id,
                {
                    "type": "session_established",
                    "room_code": code,
                    "player_id": player_id,
                    "session_token": session_token,
                },
            )
            await self.broadcast_room_state(room)

    async def reconnect_player(
        self,
        conn_id: str,
        room_code: str,
        session_token: str,
        send_fn: SendFn,
    ) -> None:
        code = (room_code or "").strip().upper()
        room = self.rooms.get(code)
        if not room:
            await send_fn(conn_id, {"type": "reconnect_failed", "message": "Room no longer exists."})
            return

        async with room.lock:
            target: PlayerState | None = None
            for p in room.players.values():
                if p.session_token == session_token:
                    target = p
                    break
            if not target:
                await send_fn(conn_id, {"type": "reconnect_failed", "message": "Session expired."})
                return

            target.is_connected = True
            self.db.update_player(target.id, is_connected=True)
            self.register_connection(conn_id, code, target.id, send_fn)

            # Reclaim host if nobody else is connected
            connected = self._ordered_players(room, connected_only=True)
            if len(connected) == 1 or room.host_player_id not in [p.id for p in connected]:
                room.host_player_id = target.id
                self.db.update_room_state(room.code, host_player_id=target.id)

            self._append_system_chat(room, f"{target.username} reconnected!")
            await send_fn(
                conn_id,
                {
                    "type": "session_established",
                    "room_code": code,
                    "player_id": target.id,
                    "session_token": target.session_token,
                },
            )
            await self.broadcast_room_state(room)

    async def leave_room(self, conn_id: str) -> None:
        info = self.connections.pop(conn_id, None)
        if not info:
            return
        room_code, player_id, send_fn = info
        conns = self.player_conns.get(player_id)
        if conns:
            conns.discard(conn_id)
            if not conns:
                self.player_conns.pop(player_id, None)

        room = self.rooms.get(room_code)
        if not room:
            return

        async with room.lock:
            player = room.players.pop(player_id, None)
            if player_id in room.turn_order:
                room.turn_order = [pid for pid in room.turn_order if pid != player_id]
            self.db.delete_player(player_id)

            connected = self._ordered_players(room, connected_only=True)
            if not connected:
                if room.timer_task and not room.timer_task.done():
                    room.timer_task.cancel()
                self.rooms.pop(room_code, None)
                return

            if room.host_player_id == player_id:
                new_host = connected[0]
                room.host_player_id = new_host.id
                self.db.update_room_state(room.code, host_player_id=new_host.id)
                self._append_system_chat(room, f"{new_host.username} is now the room host!")

            if player:
                self._append_system_chat(room, f"{player.username} left the room.")

            if room.status == "playing" and room.current_turn:
                t = room.current_turn
                if player_id == t.drawer_id and t.phase in ("selecting_word", "drawing"):
                    await self._end_turn_locked(room, reason="drawer_disconnected")
                    return
                elif t.phase == "drawing":
                    active_guessers = [p for p in connected if p.id != t.drawer_id]
                    if active_guessers and all(p.id in t.correct_guessers for p in active_guessers):
                        await self._end_turn_locked(room, reason="all_guessed")
                        return

            await self.broadcast_room_state(room)

    # --- Lobby Actions ---
    async def toggle_ready(self, conn_id: str) -> None:
        info = self.connections.get(conn_id)
        if not info:
            return
        room_code, player_id, _ = info
        room = self.rooms.get(room_code)
        if not room:
            return
        async with room.lock:
            if room.status != "lobby":
                return
            player = room.players.get(player_id)
            if not player:
                return
            player.is_ready = not player.is_ready
            self.db.update_player(player_id, is_ready=player.is_ready)
            await self.broadcast_room_state(room)

    async def update_settings(self, conn_id: str, new_settings: dict[str, Any]) -> None:
        info = self.connections.get(conn_id)
        if not info:
            return
        room_code, player_id, send_fn = info
        room = self.rooms.get(room_code)
        if not room:
            return
        async with room.lock:
            if player_id != room.host_player_id:
                await send_fn(conn_id, {"type": "error", "message": "Only the host can change game settings."})
                return
            if room.status != "lobby":
                return

            s = room.settings
            if "min_players" in new_settings:
                s["min_players"] = max(2, min(6, int(new_settings["min_players"])))
            if "max_players" in new_settings:
                s["max_players"] = max(s["min_players"], min(12, int(new_settings["max_players"])))
            if "rounds" in new_settings:
                s["rounds"] = max(1, min(6, int(new_settings["rounds"])))
            if "draw_time" in new_settings:
                s["draw_time"] = max(30, min(120, int(new_settings["draw_time"])))
            if "difficulty" in new_settings and new_settings["difficulty"] in ("easy", "medium", "hard", "mixed"):
                s["difficulty"] = new_settings["difficulty"]
            if "guesser_base_points" in new_settings:
                s["guesser_base_points"] = max(60, min(200, int(new_settings["guesser_base_points"])))
            if "guesser_step_points" in new_settings:
                s["guesser_step_points"] = max(10, min(40, int(new_settings["guesser_step_points"])))
            if "guesser_min_points" in new_settings:
                s["guesser_min_points"] = max(10, min(60, int(new_settings["guesser_min_points"])))

            self.db.update_room_state(room.code, settings=s)
            await self.broadcast_room_state(room)

    async def start_game(self, conn_id: str) -> None:
        info = self.connections.get(conn_id)
        if not info:
            return
        room_code, player_id, send_fn = info
        room = self.rooms.get(room_code)
        if not room:
            return
        async with room.lock:
            if player_id != room.host_player_id:
                await send_fn(conn_id, {"type": "error", "message": "Only the host can start the game."})
                return
            connected = self._ordered_players(room, connected_only=True)
            min_p = room.settings["min_players"]
            if len(connected) < min_p:
                await send_fn(
                    conn_id,
                    {"type": "error", "message": f"Need at least {min_p} connected players to start!"},
                )
                return

            await self._begin_new_game_locked(room)

    async def _begin_new_game_locked(self, room: RoomState) -> None:
        if room.timer_task and not room.timer_task.done():
            room.timer_task.cancel()

        connected = self._ordered_players(room, connected_only=True)
        for p in room.players.values():
            p.score = 0
            p.is_ready = False
            p.total_correct_guesses = 0
            p.total_drawer_points = 0
            p.total_guessed_drawings = 0

        self.db.reset_room_scores_and_ready(room.code)
        room.status = "playing"
        room.current_round = 1
        room.turn_order = [p.id for p in connected]
        room.turn_cursor = 0
        room.completed_rounds = []
        room.used_words = set()
        room.chat_history = []
        self.db.update_room_state(room.code, status="playing", current_round=1)
        self._append_system_chat(room, "Let the doodling begin! Round 1 starts now!")
        await self._start_turn_locked(room)

    async def play_again(self, conn_id: str) -> None:
        info = self.connections.get(conn_id)
        if not info:
            return
        room_code, player_id, send_fn = info
        room = self.rooms.get(room_code)
        if not room:
            return
        async with room.lock:
            if player_id != room.host_player_id:
                await send_fn(conn_id, {"type": "error", "message": "Only the host can start a new game."})
                return
            connected = self._ordered_players(room, connected_only=True)
            if len(connected) < room.settings["min_players"]:
                await self._return_to_lobby_locked(room)
                return
            await self._begin_new_game_locked(room)

    async def return_to_lobby(self, conn_id: str) -> None:
        info = self.connections.get(conn_id)
        if not info:
            return
        room_code, player_id, send_fn = info
        room = self.rooms.get(room_code)
        if not room:
            return
        async with room.lock:
            if player_id != room.host_player_id:
                await send_fn(conn_id, {"type": "error", "message": "Only the host can return the room to lobby."})
                return
            await self._return_to_lobby_locked(room)

    async def _return_to_lobby_locked(self, room: RoomState) -> None:
        if room.timer_task and not room.timer_task.done():
            room.timer_task.cancel()
        room.status = "lobby"
        room.current_round = 0
        room.current_turn = None
        room.turn_order = []
        room.turn_cursor = 0
        for p in room.players.values():
            p.score = 0
            p.is_ready = False
            p.total_correct_guesses = 0
            p.total_drawer_points = 0
            p.total_guessed_drawings = 0
        self.db.reset_room_scores_and_ready(room.code)
        self.db.update_room_state(room.code, status="lobby", current_round=0)
        self._append_system_chat(room, "Back in the cozy lobby!")
        await self.broadcast_room_state(room)

    # --- Turn & Round Progression ---
    def _pick_next_connected_drawer(self, room: RoomState) -> str | None:
        while room.turn_cursor < len(room.turn_order):
            pid = room.turn_order[room.turn_cursor]
            p = room.players.get(pid)
            if p and p.is_connected:
                return pid
            room.turn_cursor += 1
        return None

    async def _start_turn_locked(self, room: RoomState) -> None:
        if room.timer_task and not room.timer_task.done():
            room.timer_task.cancel()

        drawer_id = self._pick_next_connected_drawer(room)
        if drawer_id is None:
            # Advance to next round
            if room.current_round < room.settings["rounds"]:
                room.current_round += 1
                room.turn_order = [p.id for p in self._ordered_players(room, connected_only=True)]
                room.turn_cursor = 0
                self.db.update_room_state(room.code, current_round=room.current_round)
                self._append_system_chat(room, f"Round {room.current_round} of {room.settings['rounds']}!")
                drawer_id = self._pick_next_connected_drawer(room)

        if drawer_id is None or len(self._ordered_players(room, connected_only=True)) < 2:
            await self._finish_game_locked(room)
            return

        turn_index = room.turn_cursor + 1
        word_options = self.db.get_random_words(
            room.settings["difficulty"],
            room.used_words,
            count=4,
        )
        round_id = self.db.create_round(room.code, room.current_round, turn_index, drawer_id)
        participant_ids = [p.id for p in self._ordered_players(room, connected_only=True)]

        turn = TurnState(
            round_id=round_id,
            round_number=room.current_round,
            turn_index=turn_index,
            drawer_id=drawer_id,
            word_options=word_options,
            phase="selecting_word",
            phase_ends_at=time.time() + WORD_SELECT_SECONDS,
            participant_ids=participant_ids,
        )
        room.current_turn = turn

        drawer = room.players[drawer_id]
        self._append_system_chat(room, f"{drawer.username} is picking a secret word...")
        await self.broadcast_room_state(room)

        room.timer_task = asyncio.create_task(
            self._run_word_select_timer(room.code, turn.round_id, WORD_SELECT_SECONDS)
        )

    async def _run_word_select_timer(self, room_code: str, round_id: int, delay: float) -> None:
        try:
            await asyncio.sleep(delay)
        except asyncio.CancelledError:
            return
        room = self.rooms.get(room_code)
        if not room:
            return
        async with room.lock:
            t = room.current_turn
            if not t or t.round_id != round_id or t.phase != "selecting_word":
                return
            # Auto-pick random option if drawer took too long
            choice = random.choice(t.word_options)
            await self._begin_drawing_locked(room, choice)

    async def select_word(self, conn_id: str, word_id: int) -> None:
        info = self.connections.get(conn_id)
        if not info:
            return
        room_code, player_id, send_fn = info
        room = self.rooms.get(room_code)
        if not room:
            return
        async with room.lock:
            t = room.current_turn
            if not t or t.phase != "selecting_word":
                return
            if player_id != t.drawer_id:
                await send_fn(conn_id, {"type": "error", "message": "Only the current drawer can pick a word."})
                return
            selected = next((w for w in t.word_options if w["id"] == word_id), None)
            if not selected:
                await send_fn(conn_id, {"type": "error", "message": "Invalid word choice."})
                return
            await self._begin_drawing_locked(room, selected)

    async def _begin_drawing_locked(self, room: RoomState, selected_word: dict[str, Any]) -> None:
        if room.timer_task and not room.timer_task.done():
            room.timer_task.cancel()
        t = room.current_turn
        if not t:
            return
        t.selected_word = selected_word
        t.phase = "drawing"
        t.draw_started_at = time.time()
        draw_time = float(room.settings["draw_time"])
        t.phase_ends_at = t.draw_started_at + draw_time
        room.used_words.add(selected_word["word"].lower())
        self.db.set_round_word(t.round_id, selected_word["id"], selected_word["word"])

        drawer = room.players.get(t.drawer_id)
        self._append_system_chat(
            room,
            f"{drawer.username if drawer else 'Doodler'} started drawing! ({len(selected_word['word'].replace(' ', ''))} letters)",
        )
        await self.broadcast_room_state(room)

        room.timer_task = asyncio.create_task(
            self._run_drawing_timer(room.code, t.round_id, draw_time)
        )

    async def _run_drawing_timer(self, room_code: str, round_id: int, draw_time: float) -> None:
        try:
            # Reveal at most 1 gentle letter hint halfway through if word length >= 5
            half = draw_time * 0.52
            await asyncio.sleep(half)
            room = self.rooms.get(room_code)
            if room:
                async with room.lock:
                    t = room.current_turn
                    if t and t.round_id == round_id and t.phase == "drawing" and t.selected_word:
                        word = t.selected_word["word"]
                        letter_positions = [i for i, ch in enumerate(word) if ch.isalpha()]
                        if len(letter_positions) >= 5 and not t.revealed_indices:
                            hint_idx = random.choice(letter_positions)
                            t.revealed_indices.add(hint_idx)
                            masked = build_word_mask(word, t.revealed_indices)
                            await self.broadcast_room(
                                room,
                                lambda p: {
                                    "type": "word_hint",
                                    "masked_word": masked,
                                    "word_category": t.selected_word["category"],
                                }
                                if p.id != t.drawer_id
                                else {"type": "noop"},
                            )

            await asyncio.sleep(max(0.1, draw_time - half))
        except asyncio.CancelledError:
            return

        room = self.rooms.get(room_code)
        if not room:
            return
        async with room.lock:
            t = room.current_turn
            if not t or t.round_id != round_id or t.phase != "drawing":
                return
            await self._end_turn_locked(room, reason="time_up")

    async def _end_turn_locked(self, room: RoomState, reason: str) -> None:
        if room.timer_task and not room.timer_task.done():
            room.timer_task.cancel()
        t = room.current_turn
        if not t or t.phase == "round_results":
            return

        t.phase = "round_results"
        t.phase_ends_at = time.time() + ROUND_RESULTS_SECONDS

        # Active players in this turn = drawer + all connected guessers (plus any guessers who already scored)
        connected = self._ordered_players(room, connected_only=True)
        guesser_pool_ids = []
        seen_ids = set()
        for p in connected:
            if p.id != t.drawer_id:
                guesser_pool_ids.append(p.id)
                seen_ids.add(p.id)
        for gid in t.correct_guessers:
            if gid not in seen_ids and gid != t.drawer_id:
                guesser_pool_ids.append(gid)
                seen_ids.add(gid)

        total_players_n = 1 + len(guesser_pool_ids)
        correct_count_g = len(t.correct_guessers)

        drawer_points = calculate_drawer_points(total_players_n, correct_count_g)
        t.drawer_points = drawer_points

        drawer = room.players.get(t.drawer_id)
        if drawer and drawer_points > 0:
            drawer.score += drawer_points
            drawer.total_drawer_points += drawer_points
            self.db.update_player(drawer.id, score=drawer.score)
            self.db.record_score(room.code, t.round_id, drawer.id, drawer_points, "drawer")
        if drawer and correct_count_g > 0:
            drawer.total_guessed_drawings += correct_count_g

        t.caption = pick_round_caption(correct_count_g, len(guesser_pool_ids))

        # Build ordered guess results
        ordered_correct = sorted(t.correct_guessers.values(), key=lambda g: g.position)
        guess_results = []
        for g in ordered_correct:
            p = room.players.get(g.player_id)
            guess_results.append({
                "player_id": g.player_id,
                "username": g.username,
                "avatar": g.avatar,
                "guessed": True,
                "position": g.position,
                "points": g.points,
                "elapsed_ms": g.elapsed_ms,
                "total_score": p.score if p else g.points,
            })
        for gid in guesser_pool_ids:
            if gid not in t.correct_guessers:
                p = room.players.get(gid)
                if p:
                    guess_results.append({
                        "player_id": p.id,
                        "username": p.username,
                        "avatar": p.avatar,
                        "guessed": False,
                        "position": None,
                        "points": 0,
                        "elapsed_ms": None,
                        "total_score": p.score,
                    })
        t.guess_results = guess_results

        secret_word = t.selected_word["word"] if t.selected_word else "(skipped)"
        self.db.finish_round(t.round_id, drawer_points, t.reaction_count, t.wrong_guess_count)

        room.completed_rounds.append(
            CompletedRoundStat(
                round_number=t.round_number,
                turn_index=t.turn_index,
                drawer_id=t.drawer_id,
                drawer_username=drawer.username if drawer else "Doodler",
                drawer_avatar=drawer.avatar if drawer else "cat",
                word=secret_word,
                drawer_points=drawer_points,
                correct_count=correct_count_g,
                wrong_guess_count=t.wrong_guess_count,
                reaction_count=t.reaction_count,
                fastest_guess=ordered_correct[0] if ordered_correct else None,
            )
        )

        self._append_system_chat(room, f"Time's up! The word was '{secret_word}'.")
        await self.broadcast_room_state(room)

        room.timer_task = asyncio.create_task(
            self._run_round_results_timer(room.code, t.round_id, ROUND_RESULTS_SECONDS)
        )

    async def _run_round_results_timer(self, room_code: str, round_id: int, delay: float) -> None:
        try:
            await asyncio.sleep(delay)
        except asyncio.CancelledError:
            return
        room = self.rooms.get(room_code)
        if not room:
            return
        async with room.lock:
            t = room.current_turn
            if not t or t.round_id != round_id or t.phase != "round_results":
                return
            await self._advance_after_results_locked(room)

    async def next_round(self, conn_id: str) -> None:
        info = self.connections.get(conn_id)
        if not info:
            return
        room_code, player_id, _ = info
        room = self.rooms.get(room_code)
        if not room:
            return
        async with room.lock:
            t = room.current_turn
            if not t or t.phase != "round_results":
                return
            if player_id != room.host_player_id and player_id != t.drawer_id:
                return
            await self._advance_after_results_locked(room)

    async def _advance_after_results_locked(self, room: RoomState) -> None:
        room.turn_cursor += 1
        await self._start_turn_locked(room)

    async def _finish_game_locked(self, room: RoomState) -> None:
        if room.timer_task and not room.timer_task.done():
            room.timer_task.cancel()
        room.status = "final_results"
        room.current_turn = None
        self.db.update_room_state(room.code, status="final_results")
        self._append_system_chat(room, "All rounds complete! Check out the final podium!")
        await self.broadcast_room_state(room)

    def _build_final_results(self, room: RoomState) -> dict[str, Any]:
        ranked = sorted(
            room.players.values(),
            key=lambda p: (-p.score, -p.total_correct_guesses, p.join_order),
        )
        leaderboard = [
            {
                "rank": idx + 1,
                "player_id": p.id,
                "username": p.username,
                "avatar": p.avatar,
                "score": p.score,
                "total_correct_guesses": p.total_correct_guesses,
                "total_drawer_points": p.total_drawer_points,
            }
            for idx, p in enumerate(ranked)
        ]

        total_correct_guesses = sum(r.correct_count for r in room.completed_rounds)

        fastest_guess = None
        for r in room.completed_rounds:
            if r.fastest_guess:
                if fastest_guess is None or r.fastest_guess.elapsed_ms < fastest_guess["elapsed_ms"]:
                    fastest_guess = {
                        "username": r.fastest_guess.username,
                        "avatar": r.fastest_guess.avatar,
                        "elapsed_ms": r.fastest_guess.elapsed_ms,
                        "word": r.word,
                    }

        drawer_candidates = [p for p in room.players.values() if p.total_drawer_points > 0]
        most_successful_drawer = None
        if drawer_candidates:
            best_d = max(drawer_candidates, key=lambda p: (p.total_drawer_points, p.total_guessed_drawings))
            most_successful_drawer = {
                "username": best_d.username,
                "avatar": best_d.avatar,
                "drawer_points": best_d.total_drawer_points,
                "guessed_drawings": best_d.total_guessed_drawings,
            }

        funniest_round = None
        if room.completed_rounds:
            funniest = max(
                room.completed_rounds,
                key=lambda r: (r.wrong_guess_count + r.reaction_count * 2, r.wrong_guess_count),
            )
            funniest_round = {
                "round_number": funniest.round_number,
                "drawer_username": funniest.drawer_username,
                "word": funniest.word,
                "wrong_guess_count": funniest.wrong_guess_count,
                "reaction_count": funniest.reaction_count,
            }

        return {
            "leaderboard": leaderboard,
            "total_correct_guesses": total_correct_guesses,
            "fastest_guess": fastest_guess,
            "most_successful_drawer": most_successful_drawer,
            "funniest_round": funniest_round,
        }

    # --- Drawing Sync ---
    async def handle_draw_event(self, conn_id: str, msg: dict[str, Any]) -> None:
        info = self.connections.get(conn_id)
        if not info:
            return
        room_code, player_id, _ = info
        room = self.rooms.get(room_code)
        if not room:
            return

        async with room.lock:
            t = room.current_turn
            if not t or t.phase != "drawing" or player_id != t.drawer_id:
                return

            action = msg.get("action")
            if action == "stroke_start":
                stroke = {
                    "id": msg.get("stroke_id") or str(uuid.uuid4()),
                    "color": str(msg.get("color", "#3E3546"))[:20],
                    "size": max(2, min(48, float(msg.get("size", 6)))),
                    "tool": "eraser" if msg.get("tool") == "eraser" else "pen",
                    "points": [self._sanitize_point(msg.get("point"))],
                }
                t.strokes.append(stroke)
                t.redo_stack.clear()
                await self.broadcast_room(
                    room,
                    {"type": "draw_event", "action": "stroke_start", "stroke": stroke},
                    exclude_player_id=player_id,
                )
            elif action == "stroke_points":
                stroke_id = msg.get("stroke_id")
                pts = [self._sanitize_point(p) for p in (msg.get("points") or [])[:40]]
                if not pts:
                    return
                for s in reversed(t.strokes):
                    if s["id"] == stroke_id:
                        s["points"].extend(pts)
                        break
                await self.broadcast_room(
                    room,
                    {"type": "draw_event", "action": "stroke_points", "stroke_id": stroke_id, "points": pts},
                    exclude_player_id=player_id,
                )
            elif action == "undo":
                if t.strokes:
                    removed = t.strokes.pop()
                    t.redo_stack.append(removed)
                    await self.broadcast_room(
                        room,
                        {
                            "type": "draw_event",
                            "action": "replace_strokes",
                            "strokes": t.strokes,
                            "can_undo": len(t.strokes) > 0,
                            "can_redo": len(t.redo_stack) > 0,
                        },
                    )
            elif action == "redo":
                if t.redo_stack:
                    restored = t.redo_stack.pop()
                    t.strokes.append(restored)
                    await self.broadcast_room(
                        room,
                        {
                            "type": "draw_event",
                            "action": "replace_strokes",
                            "strokes": t.strokes,
                            "can_undo": len(t.strokes) > 0,
                            "can_redo": len(t.redo_stack) > 0,
                        },
                    )
            elif action == "clear":
                if t.strokes:
                    t.strokes.clear()
                    t.redo_stack.clear()
                    await self.broadcast_room(
                        room,
                        {
                            "type": "draw_event",
                            "action": "replace_strokes",
                            "strokes": [],
                            "can_undo": False,
                            "can_redo": False,
                        },
                    )

    def _sanitize_point(self, pt: Any) -> list[float]:
        if not isinstance(pt, (list, tuple)) or len(pt) < 2:
            return [0.5, 0.5]
        x = max(0.0, min(1.0, float(pt[0])))
        y = max(0.0, min(1.0, float(pt[1])))
        return [round(x, 4), round(y, 4)]

    # --- Chat, Guessing & Reactions ---
    def _append_system_chat(self, room: RoomState, text: str, kind: str = "system") -> dict[str, Any]:
        entry = {
            "id": str(uuid.uuid4()),
            "kind": kind,
            "text": text,
            "timestamp": time.time(),
        }
        room.chat_history.append(entry)
        if len(room.chat_history) > 120:
            room.chat_history = room.chat_history[-120:]
        return entry

    async def handle_chat_or_guess(self, conn_id: str, text: str) -> None:
        info = self.connections.get(conn_id)
        if not info:
            return
        room_code, player_id, send_fn = info
        room = self.rooms.get(room_code)
        if not room:
            return

        cleaned = re.sub(r"\s+", " ", (text or "").strip())
        if not cleaned:
            return
        cleaned = cleaned[:140]

        async with room.lock:
            player = room.players.get(player_id)
            if not player:
                return
            t = room.current_turn

            # Active guessing round check
            if room.status == "playing" and t and t.phase == "drawing" and t.selected_word:
                secret = t.selected_word["word"]
                is_drawer = player_id == t.drawer_id
                already_guessed = player_id in t.correct_guessers

                # Prevent drawer or already-guessed players from spoiling the word in chat
                if is_drawer or already_guessed:
                    if contains_secret_word(cleaned, secret):
                        await send_fn(
                            conn_id,
                            {
                                "type": "chat_message",
                                "entry": {
                                    "id": str(uuid.uuid4()),
                                    "kind": "hint",
                                    "text": "Shh! Don't spoil the secret word for other detectives!",
                                    "timestamp": time.time(),
                                },
                            },
                        )
                        return
                    entry = {
                        "id": str(uuid.uuid4()),
                        "kind": "chat",
                        "player_id": player.id,
                        "username": player.username,
                        "avatar": player.avatar,
                        "text": cleaned,
                        "guessed_chat": already_guessed,
                        "timestamp": time.time(),
                    }
                    room.chat_history.append(entry)
                    await self.broadcast_room(room, {"type": "chat_message", "entry": entry})
                    return

                # Active guesser submitting a guess
                now = time.time()
                elapsed_ms = max(100, int((now - t.draw_started_at) * 1000))
                if is_correct_guess(cleaned, secret):
                    position = len(t.correct_guessers) + 1
                    pts = calculate_guesser_points(
                        position,
                        base_points=room.settings["guesser_base_points"],
                        step_points=room.settings["guesser_step_points"],
                        min_points=room.settings["guesser_min_points"],
                    )
                    rec = GuesserRecord(
                        player_id=player.id,
                        username=player.username,
                        avatar=player.avatar,
                        position=position,
                        points=pts,
                        elapsed_ms=elapsed_ms,
                        timestamp=now,
                    )
                    t.correct_guessers[player.id] = rec
                    player.score += pts
                    player.total_correct_guesses += 1

                    self.db.update_player(player.id, score=player.score)
                    self.db.record_guess(t.round_id, player.id, "[CORRECT]", True, position, pts, elapsed_ms)
                    self.db.record_score(room.code, t.round_id, player.id, pts, f"guesser_{position}")

                    entry = {
                        "id": str(uuid.uuid4()),
                        "kind": "correct_guess",
                        "player_id": player.id,
                        "username": player.username,
                        "avatar": player.avatar,
                        "position": position,
                        "points": pts,
                        "text": f"{player.username} guessed the word!",
                        "timestamp": now,
                    }
                    room.chat_history.append(entry)
                    await self.broadcast_room(
                        room,
                        {
                            "type": "player_guessed",
                            "entry": entry,
                            "players": self._serialize_players(room),
                            "guessed_player_ids": list(t.correct_guessers.keys()),
                        },
                    )

                    # Check if everyone except the drawer has guessed
                    connected = self._ordered_players(room, connected_only=True)
                    active_guessers = [p for p in connected if p.id != t.drawer_id]
                    if active_guessers and all(p.id in t.correct_guessers for p in active_guessers):
                        await self._end_turn_locked(room, reason="all_guessed")
                    return
                else:
                    # Wrong guess
                    t.wrong_guess_count += 1
                    self.db.record_guess(t.round_id, player.id, cleaned, False, None, 0, elapsed_ms)
                    close = is_close_guess(cleaned, secret)
                    funny_frog = (not close) and (t.wrong_guess_count % 3 == 0 or len(cleaned) > 12)
                    entry = {
                        "id": str(uuid.uuid4()),
                        "kind": "chat",
                        "player_id": player.id,
                        "username": player.username,
                        "avatar": player.avatar,
                        "text": cleaned,
                        "funny_frog": funny_frog,
                        "timestamp": now,
                    }
                    room.chat_history.append(entry)
                    await self.broadcast_room(room, {"type": "chat_message", "entry": entry})
                    if close:
                        await send_fn(
                            conn_id,
                            {
                                "type": "chat_message",
                                "entry": {
                                    "id": str(uuid.uuid4()),
                                    "kind": "hint",
                                    "text": f"'{cleaned}' is super close! Check your spelling!",
                                    "timestamp": now,
                                },
                            },
                        )
                    return

            # Outside active drawing phase -> regular cozy chat
            entry = {
                "id": str(uuid.uuid4()),
                "kind": "chat",
                "player_id": player.id,
                "username": player.username,
                "avatar": player.avatar,
                "text": cleaned,
                "timestamp": time.time(),
            }
            room.chat_history.append(entry)
            await self.broadcast_room(room, {"type": "chat_message", "entry": entry})

    async def handle_reaction(self, conn_id: str, sticker: str) -> None:
        allowed = {"heart", "laugh", "shocked", "thumbsup", "sparkle"}
        if sticker not in allowed:
            return
        info = self.connections.get(conn_id)
        if not info:
            return
        room_code, player_id, _ = info
        room = self.rooms.get(room_code)
        if not room:
            return
        async with room.lock:
            player = room.players.get(player_id)
            if not player:
                return
            if room.current_turn:
                room.current_turn.reaction_count += 1
            await self.broadcast_room(
                room,
                {
                    "type": "reaction",
                    "player_id": player.id,
                    "username": player.username,
                    "sticker": sticker,
                },
            )
