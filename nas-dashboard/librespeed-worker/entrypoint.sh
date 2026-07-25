#!/bin/sh
# ============================================================
# LibreSpeed Worker — container entrypoint
#
# 1. Wait 30s for network readiness
# 2. Run speedtest immediately (verify full chain on startup)
# 3. Set up cron: every 4 hours at minute 15
# 4. Start crond in foreground (keeps container alive)
#
# All output goes to stdout — use docker logs to view.
# ============================================================

CRON_SCHEDULE="15 */4 * * *"

echo "============================================"
echo " LibreSpeed Auto Speedtest Worker"
echo " Schedule: ${CRON_SCHEDULE} (offset from Speedtest Tracker)"
echo " Target:   http://100.109.238.89:3002/"
echo " API:      http://100.109.238.89:3005/api/librespeed/result"
echo "============================================"

# --- Wait for network / dependent services ---
echo "[$(date '+%Y-%m-%d %H:%M:%S %Z')] Waiting 30s for network readiness..."
sleep 30

# --- First run: verify the complete chain ---
echo "[$(date '+%Y-%m-%d %H:%M:%S %Z')] First run: verifying full chain..."
/app/run-test.sh || true
echo "[$(date '+%Y-%m-%d %H:%M:%S %Z')] First run complete. Starting cron daemon..."

# --- Setup cron ---
echo "${CRON_SCHEDULE} /app/run-test.sh" | crontab -

# --- Start crond in foreground ---
exec crond -f -l 2