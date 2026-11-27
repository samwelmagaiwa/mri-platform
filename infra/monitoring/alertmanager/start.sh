#!/bin/sh
# Builds the Alertmanager config from environment variables (Alertmanager itself does
# not expand them) and starts it. Without ALERT_EMAIL_TO, alerts are only visible in
# the Alertmanager and Grafana UIs.
set -eu
CONFIG=/tmp/alertmanager.yml

if [ -n "${ALERT_EMAIL_TO:-}" ] && [ -n "${MAIL_HOST:-}" ]; then
  cat > "$CONFIG" <<EOF
global:
  smtp_smarthost: "${MAIL_HOST}:${MAIL_PORT:-587}"
  smtp_from: "${ALERT_EMAIL_FROM:-${MAIL_USERNAME:-noreply@mnh.go.tz}}"
  smtp_auth_username: "${MAIL_USERNAME:-}"
  smtp_auth_password: "${MAIL_PASSWORD:-}"
  smtp_require_tls: true
route:
  receiver: email
  group_by: [alertname]
  group_wait: 30s
  group_interval: 5m
  repeat_interval: 1h
  routes:
    - matchers: [ 'severity="critical"' ]
      receiver: email
      repeat_interval: 15m
receivers:
  - name: email
    email_configs:
      - to: "${ALERT_EMAIL_TO}"
        send_resolved: true
EOF
  echo "Alertmanager: emailing alerts to ${ALERT_EMAIL_TO}"
else
  cat > "$CONFIG" <<EOF
route:
  receiver: ui-only
receivers:
  - name: ui-only
EOF
  echo "Alertmanager: ALERT_EMAIL_TO or MAIL_HOST not set — alerts visible in the UI only"
fi

exec /bin/alertmanager --config.file="$CONFIG" --storage.path=/alertmanager
