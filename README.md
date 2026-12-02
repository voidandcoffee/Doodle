# Doodle Doodle! 🎨

A cozy, pastel-themed real-time multiplayer drawing & guessing party game.

## Run Locally

```bash
python run_doodle.py
```

Open `http://localhost:8765` (or `http://<your-lan-ip>:8765` on the same Wi-Fi).

## Run Globally (Share With Anyone Worldwide)

### Option 1: Instant Public URL From Your PC (Cloudflare Quick Tunnel)
If you install `cloudflared` (`winget install Cloudflare.cloudflared`), run:

```bash
cloudflared tunnel --url http://localhost:8765
```

Share the `https://....trycloudflare.com` URL with friends anywhere in the world.

### Option 2: Permanent Free Cloud Hosting (Render / Railway / Fly.io)
1. Push this folder to a GitHub repository.
2. Connect the repository to **Render** (uses `render.yaml`), **Railway** (uses `Procfile`), or any Docker host (uses `Dockerfile`).
3. Both HTTP and WebSockets (`/ws` -> `wss://...`) work automatically out of the box.
