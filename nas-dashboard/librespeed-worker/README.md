# LibreSpeed Auto Speedtest Worker

Periodically runs a speedtest against the local LibreSpeed instance and submits results to nas-api.

## Architecture

```
cron (15 */4 * * *)
  └── run-test.sh
        ├── librespeed-cli --json → LibreSpeed :3002 (backend/garbage.php, empty.php)
        ├── jq → parse download, upload, ping
        └── curl POST → nas-api :3005/api/librespeed/result → nasapi.db
```

## Schedule

Every 4 hours, at minute 15 (offset by 15 min from Speedtest Tracker's `0 */4 * * *`):
- 00:15, 04:15, 08:15, 12:15, 16:15, 20:15

## Files

| File | Purpose |
|---|---|
| `Dockerfile` | Multi-stage build: Alpine + librespeed-cli v1.0.13 + curl/jq/coreutils |
| `docker-compose.yml` | Service definition |
| `entrypoint.sh` | Container startup: first run + cron daemon |
| `run-test.sh` | Core test script: CLI → parse → POST |
| `servers.json` | LibreSpeed backend server list |

## Deploy (on NAS)

```bash
cd /volume1/docker/librespeed-worker/
docker compose up -d --build
```

## Verify

```bash
# Check container status
docker ps | grep librespeed-worker

# View logs
docker logs -f librespeed-worker

# Manual test trigger
docker exec librespeed-worker /app/run-test.sh

# Check results in nasapi.db
sqlite3 /volume1/docker/nas-api/data/nasapi.db \
  "SELECT * FROM librespeed_results ORDER BY id DESC LIMIT 3;"
```

## Manual Test (local)

```bash
librespeed-cli \
  --local-json servers.json \
  --no-icmp \
  --json
```