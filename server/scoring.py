"""Server-authoritative scoring & guess validation for Doodle Doodle!"""

import re
import unicodedata


def normalize_guess(text: str) -> str:
    """Normalize guess/word by trimming, collapsing internal spaces, and lowercasing."""
    if not isinstance(text, str):
        return ""
    cleaned = unicodedata.normalize("NFKC", text).strip().lower()
    cleaned = re.sub(r"\s+", " ", cleaned)
    return cleaned


def is_correct_guess(guess: str, secret_word: str) -> bool:
    """Check if normalized guess matches normalized secret word."""
    ng = normalize_guess(guess)
    ns = normalize_guess(secret_word)
    return bool(ng) and ng == ns


def is_close_guess(guess: str, secret_word: str) -> bool:
    """Return True if guess is 1-2 edits away (for cute 'So close!' nudge without leaking)."""
    ng = normalize_guess(guess)
    ns = normalize_guess(secret_word)
    if not ng or not ns or ng == ns:
        return False
    if len(ns) < 4:
        return False
    if abs(len(ng) - len(ns)) > 1:
        return False
    # Simple Levenshtein distance <= 1 (or 2 for long words)
    dp = list(range(len(ns) + 1))
    for i, c1 in enumerate(ng, 1):
        new_dp = [i]
        for j, c2 in enumerate(ns, 1):
            cost = 0 if c1 == c2 else 1
            new_dp.append(min(new_dp[-1] + 1, dp[j] + 1, dp[j - 1] + cost))
        dp = new_dp
    dist = dp[-1]
    return dist == 1 or (len(ns) >= 8 and dist == 2)


def contains_secret_word(text: str, secret_word: str) -> bool:
    """Prevent spoilers in chat from drawer or already-guessed players."""
    nt = normalize_guess(text)
    ns = normalize_guess(secret_word)
    if not nt or not ns:
        return False
    if ns in nt:
        return True
    # Also check spaceless match
    if ns.replace(" ", "") in nt.replace(" ", ""):
        return True
    return False


def calculate_guesser_points(
    position: int,
    base_points: int = 100,
    step_points: int = 20,
    min_points: int = 20,
) -> int:
    """Calculate points for the 1-indexed guessing position.

    Default sequence:
      1st -> 100
      2nd -> 80
      3rd -> 60
      4th -> 40
      5th -> 20
      6th+ -> 20
    """
    if position < 1:
        return 0
    pts = base_points - step_points * (position - 1)
    return max(min_points, pts)


def calculate_drawer_points(total_players: int, correct_guessers: int) -> int:
    """Calculate drawer points using the exact specification:
    Let N = total_players (including drawer), G = correct_guessers.
    - If G == 0 -> 0
    - If G >= N - 1 (all guessers guessed correctly) -> 0
    - Otherwise -> G * 20
    """
    if total_players <= 1:
        return 0
    max_guessers = total_players - 1
    if correct_guessers <= 0:
        return 0
    if correct_guessers >= max_guessers:
        return 0
    return correct_guessers * 20


def build_word_mask(secret_word: str, revealed_indices: set[int] | None = None) -> str:
    """Build masked display string like '_ _ _ _ _ _ _' preserving spaces."""
    revealed = revealed_indices or set()
    chars = []
    for idx, ch in enumerate(secret_word):
        if ch == " ":
            chars.append("  ")
        elif ch in "-'":
            chars.append(ch)
        elif idx in revealed:
            chars.append(ch.upper())
        else:
            chars.append("_")
    return " ".join(chars)
