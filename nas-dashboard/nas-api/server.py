"""NAS Data API — lightweight data layer for Homepage Dashboard.

Provides:
    GET  /api/uptime          — Uptime Kuma per-monitor status + uptime %
    GET  /api/librespeed/latest  — most recent LibreSpeed result
    POST /api/librespeed/result  — save new LibreSpeed result

Reads kuma.db directly (read-only mount).
Stores LibreSpeed results in local SQLite (nasapi.db).

Usage:
    python3 server.py --port 3005
"""

import json
import os
import sqlite3
import time
from datetime import datetime, timezone
from http.server import HTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs

# ---- config ----
KUMA_DB = os.environ.get("KUMA_DB_PATH", "/data/kuma.db")
NASAPI_DB = os.environ.get("NASAPI_DB_PATH", "/data/nasapi.db")
LISTEN_PORT = int(os.environ.get("PORT", "3005"))


# ---------------------------------------------------------------------------
# LibreSpeed SQLite helpers
# ---------------------------------------------------------------------------

def _init_librespeed_db():
    conn = sqlite3.connect(NASAPI_DB)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS librespeed_results (
            id        INTEGER PRIMARY KEY AUTOINCREMENT,
            timestamp TEXT    NOT NULL,
            download  REAL    NOT NULL,  -- Mbit/s
            upload    REAL    NOT NULL,  -- Mbit/s
            ping      REAL    NOT NULL   -- ms
        )
    """)
    conn.commit()
    conn.close()


def _save_librespeed_result(download: float, upload: float, ping: float):
    ts = datetime.now(timezone.utc).isoformat()
    conn = sqlite3.connect(NASAPI_DB)
    conn.execute(
        "INSERT INTO librespeed_results (timestamp, download, upload, ping) VALUES (?,?,?,?)",
        (ts, download, upload, ping),
    )
    conn.commit()
    conn.close()
    return ts


def _get_librespeed_latest():
    conn = sqlite3.connect(NASAPI_DB)
    conn.row_factory = sqlite3.Row
    row = conn.execute(
        "SELECT timestamp, download, upload, ping FROM librespeed_results ORDER BY id DESC LIMIT 1"
    ).fetchone()
    conn.close()
    if row is None:
        return None
    return {
        "timestamp": row["timestamp"],
        "download": row["download"],
        "upload": row["upload"],
        "ping": row["ping"],
    }


# ---------------------------------------------------------------------------
# Uptime Kuma SQLite helpers
# ---------------------------------------------------------------------------

def _get_heartbeats(conn: sqlite3.Connection, monitor_id: int, hours: int = 1) -> list[dict]:
    """Return heartbeat timeline for a monitor (last N hours, ordered by time ASC)."""
    rows = conn.execute(
        "SELECT status, time, ping FROM heartbeat "
        "WHERE monitor_id=? AND time > datetime('now', ?) "
        "ORDER BY time ASC",
        (monitor_id, f"-{hours} hours"),
    ).fetchall()
    return [
        {
            "time": r["time"],
            "status": "up" if r["status"] == 1 else "down",
            "ping": round(r["ping"], 1) if r["ping"] is not None else None,
        }
        for r in rows
    ]


def _get_uptime_monitors() -> list[dict]:
    """Return all active monitors with latest status and 24h uptime %."""
    if not os.path.exists(KUMA_DB):
        return []

    conn = sqlite3.connect(f"file:{KUMA_DB}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row

    # All active monitors
    monitors = conn.execute(
        "SELECT id, name, type FROM monitor WHERE active = 1 ORDER BY id"
    ).fetchall()

    results = []
    for m in monitors:
        mid = m["id"]

        # Latest heartbeat
        hb = conn.execute(
            "SELECT status, time, ping FROM heartbeat WHERE monitor_id=? ORDER BY time DESC LIMIT 1",
            (mid,),
        ).fetchone()

        # 24h uptime calculation
        stats = conn.execute(
            """
            SELECT count(*) as total,
                   sum(CASE WHEN status=1 THEN 1 ELSE 0 END) as up_count
            FROM heartbeat
            WHERE monitor_id=? AND time > datetime('now','-24 hours')
            """,
            (mid,),
        ).fetchone()

        total = stats["total"] or 0
        up_count = stats["up_count"] or 0
        uptime_pct = round(up_count / total * 100, 1) if total > 0 else 0

        # Latest ping from last successful heartbeat
        latest_ping = None
        latest_time = None
        if hb:
            latest_time = hb["time"]
            if hb["status"] == 1:
                latest_ping = round(hb["ping"], 1) if hb["ping"] is not None else None

        results.append({
            "id": mid,
            "name": m["name"],
            "type": m["type"],
            "status": "up" if (hb and hb["status"] == 1) else "down",
            "uptime_24h_pct": uptime_pct,
            "latest_ping_ms": latest_ping,
            "latest_check": latest_time,
            "total_checks_24h": total,
            "heartbeats": _get_heartbeats(conn, mid),
        })

    conn.close()

    # For future: when >5 monitors, return top + remaining count
    return results


def _get_uptime_summary(monitors: list[dict], max_display: int = 5) -> dict:
    """Return summary with top monitors + overflow count."""
    displayed = monitors[:max_display]
    remaining = len(monitors) - max_display if len(monitors) > max_display else 0
    return {
        "total": len(monitors),
        "displayed_count": len(displayed),
        "remaining_count": remaining,
        "monitors": displayed,
    }


# ---------------------------------------------------------------------------
# HTTP handler
# ---------------------------------------------------------------------------

class RequestHandler(BaseHTTPRequestHandler):

    def _send_json(self, data, status=200):
        body = json.dumps(data, ensure_ascii=False, indent=2).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(body)

    def _read_body(self) -> bytes:
        length = int(self.headers.get("Content-Length", 0))
        return self.rfile.read(length) if length else b""

    def _proxy_json(self, upstream_url: str):
        """Fetch JSON from an upstream service and relay it."""
        import urllib.request
        try:
            req = urllib.request.Request(upstream_url, headers={"User-Agent": "nas-api/1.0"})
            with urllib.request.urlopen(req, timeout=10) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                self._send_json(data)
        except Exception as e:
            self._send_json({"error": "proxy_failed", "message": str(e)}, status=502)

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/")

        # Uptime Kuma monitors
        if path == "/api/uptime" or path == "/api/uptime/monitors":
            monitors = _get_uptime_monitors()
            summary = _get_uptime_summary(monitors)
            self._send_json(summary)
            return

        # LibreSpeed latest result
        if path == "/api/librespeed/latest":
            result = _get_librespeed_latest()
            if result is None:
                self._send_json({"error": "no_results", "message": "No LibreSpeed results stored yet"}, status=404)
            else:
                self._send_json(result)
            return

        # Speedtest Tracker proxy
        if path == "/api/speedtest/latest":
            self._proxy_json("http://100.109.238.89:3003/api/speedtest/latest")
            return

        # Media Worker storage proxy
        if path == "/api/storage":
            self._proxy_json("http://100.109.238.89:8080/api/storage")
            return

        # Health check
        if path == "/api/health" or path == "/health":
            self._send_json({"status": "ok", "uptime_seconds": int(time.time() - _start_time)})
            return

        # 404
        self._send_json({"error": "not_found", "path": path}, status=404)

    def do_POST(self):
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/")

        if path == "/api/librespeed/result":
            try:
                body = self._read_body()
                data = json.loads(body)
                download = float(data.get("download", 0))
                upload = float(data.get("upload", 0))
                ping = float(data.get("ping", 0))
                if download <= 0 and upload <= 0:
                    self._send_json({"error": "invalid_data", "message": "download and upload must be positive"}, status=400)
                    return
                ts = _save_librespeed_result(download, upload, ping)
                self._send_json({"status": "saved", "timestamp": ts}, status=201)
            except (json.JSONDecodeError, ValueError, TypeError) as e:
                self._send_json({"error": "invalid_json", "message": str(e)}, status=400)
            return

        self._send_json({"error": "not_found", "path": path}, status=404)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()

    def log_message(self, format, *args):
        pass  # suppress default logging


# ---------------------------------------------------------------------------
# main
# ---------------------------------------------------------------------------

_start_time = time.time()


def main():
    _init_librespeed_db()

    server = HTTPServer(("0.0.0.0", LISTEN_PORT), RequestHandler)
    print(f"nas-api listening on :{LISTEN_PORT}")
    print(f"  kuma db: {KUMA_DB} (exists={os.path.exists(KUMA_DB)})")
    print(f"  local db: {NASAPI_DB}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        server.shutdown()


if __name__ == "__main__":
    main()