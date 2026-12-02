"""Entry point to launch Doodle Doodle! multiplayer server."""

import asyncio
from server.app import run_server

if __name__ == "__main__":
    asyncio.run(run_server())
