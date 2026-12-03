#!/bin/sh
# Backup automático: banco (pg_dump) + sessões do WhatsApp, todos os dias às ~03h e na primeira execução.
# Mantém os últimos BACKUP_KEEP_DAYS dias na pasta "backups" do computador.
set -u
KEEP="${BACKUP_KEEP_DAYS:-14}"
run_backup() {
  TS=$(date +%Y-%m-%d_%H%M)
  mkdir -p /backups/automatico
  if pg_dump -h postgres -U mv_owner -d marktvision -Fc -f "/backups/automatico/banco_$TS.dump.tmp"; then
    mv "/backups/automatico/banco_$TS.dump.tmp" "/backups/automatico/banco_$TS.dump"
    tar -czf "/backups/automatico/sessoes_whatsapp_$TS.tar.gz" -C /sessions . 2>/dev/null || true
    date -Iseconds > /backups/ultimo_backup.txt
    echo "[backup] concluído $TS"
  else
    rm -f "/backups/automatico/banco_$TS.dump.tmp"
    echo "[backup] FALHOU $TS" | tee /backups/ultimo_erro_backup.txt
  fi
  find /backups/automatico -type f -mtime +"$KEEP" -delete
}
until pg_isready -h postgres -U mv_owner -d marktvision >/dev/null 2>&1; do sleep 5; done
[ -f /backups/ultimo_backup.txt ] || run_backup
while true; do
  NOW=$(date +%H%M)
  if [ "$NOW" = "0300" ]; then run_backup; sleep 70; fi
  sleep 30
done
