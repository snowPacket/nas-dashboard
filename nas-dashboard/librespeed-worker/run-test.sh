#!/bin/sh
# ============================================================
# LibreSpeed Auto Speedtest — run-test.sh
#
# Runs librespeed-cli against the local LibreSpeed backend,
# parses JSON output, and POSTs results to nas-api.
#
# Called:
#   - On container startup (by entrypoint.sh, after 30s delay)
#   - Every 4 hours (by cron: 15 */4 * * *)
#   - Manually: docker exec librespeed-worker /app/run-test.sh
#
# All output goes to stdout/stderr — view with docker logs.
# ============================================================

set -e

# --- Configuration ---
NAS_API="http://100.109.238.89:3005/api/librespeed/result"
SERVER_JSON="/app/servers.json"
CLI_TIMEOUT=120      # seconds — speedtest max duration
CURL_TIMEOUT=15      # seconds — HTTP POST timeout
MAX_RETRIES=2        # retry count for POST failures
RETRY_DELAY=10       # seconds between POST retries

log() {
    echo "[$(date '+%Y-%m-%d %H:%M:%S %Z')] $1"
}

# --- Phase 1: Run librespeed-cli ---
log "Starting LibreSpeed speedtest..."

result=$(timeout "$CLI_TIMEOUT" librespeed-cli \
    --local-json "$SERVER_JSON" \
    --no-icmp \
    --json 2>/dev/null) || {
    log "ERROR: librespeed-cli failed (timeout or network error)"
    exit 1
}

# --- Phase 2: Parse JSON ---
download=$(echo "$result" | jq -r '.download // empty')
upload=$(echo "$result"   | jq -r '.upload // empty')
ping=$(echo "$result"     | jq -r '.ping // empty')

# Validate: all three values must be non-empty and not null
if [ -z "$download" ] || [ "$download" = "null" ] || \
   [ -z "$upload" ]   || [ "$upload" = "null" ]   || \
   [ -z "$ping" ]     || [ "$ping" = "null" ]; then
    log "ERROR: parsed values incomplete — dl=${download:-null} ul=${upload:-null} ping=${ping:-null}"
    exit 1
fi

log "Speedtest complete: dl=${download} Mbit/s, ul=${upload} Mbit/s, ping=${ping} ms"

# --- Phase 3: POST to nas-api (with retry) ---
payload=$(printf '{"download":%s,"upload":%s,"ping":%s}' "$download" "$upload" "$ping")

attempt=1
while [ $attempt -le $MAX_RETRIES ]; do
    http_code=$(curl -s -o /dev/null -w '%{http_code}' \
        --max-time "$CURL_TIMEOUT" \
        -X POST "$NAS_API" \
        -H "Content-Type: application/json" \
        -d "$payload")

    case "$http_code" in
        200|201)
            log "OK: results submitted to nas-api (HTTP $http_code)"
            exit 0
            ;;
        *)
            log "WARN: POST attempt $attempt returned HTTP $http_code"
            ;;
    esac

    if [ $attempt -lt $MAX_RETRIES ]; then
        sleep "$RETRY_DELAY"
    fi
    attempt=$((attempt + 1))
done

log "ERROR: all $MAX_RETRIES POST attempts failed"
exit 1