#!/bin/zsh
# Weekly backup of the Gladen HR app: full database dump + all Storage files
# (payslips, employee documents) + the app's .env.local (holds the NRIC
# encryption key), packed into an AES-256 encrypted disk image (.dmg) and
# copied to this Mac and to iCloud Drive. Keeps the newest 12 in each place.
#
# Secrets come from the macOS login Keychain (never from this file):
#   gladen-hr-backup-db-url       Supabase session-pooler connection string
#   gladen-hr-backup-service-key  Supabase service_role / secret key
#   gladen-hr-backup-passphrase   passphrase that encrypts the .dmg
#
# Run by launchd (sg.gladen.hr-backup.plist). Manual run: zsh scripts/backup/backup-hr.sh
# To restore: double-click the .dmg, enter the passphrase, read RESTORE.txt.

set -euo pipefail
export PATH="/opt/homebrew/opt/libpq/bin:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"

SCRIPT_DIR="${0:A:h}"
APP_DIR="${SCRIPT_DIR:h:h}"
SUPABASE_URL="https://pbdtmillgkkdotqugfqq.supabase.co"
MAC_DIR="$HOME/Gladen Backups/HR App"
ICLOUD_DIR="$HOME/Library/Mobile Documents/com~apple~CloudDocs/Gladen Backups/HR App"
KEEP=12
STAMP="$(date +%Y-%m-%d_%H%M)"
NAME="Gladen-HR-backup-$STAMP"

notify() { osascript -e "display notification \"$1\" with title \"Gladen HR backup\"" >/dev/null 2>&1 || true; }
secret() { security find-generic-password -a gladen -s "$1" -w 2>/dev/null || { echo "Missing Keychain item: $1" >&2; notify "FAILED: Keychain item $1 missing"; exit 1; }; }

WORK="$(mktemp -d)"
MNT="$WORK/verify"
cleanup() { hdiutil detach "$MNT" -quiet >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT
trap 'notify "FAILED — see ~/Library/Logs/gladen-hr-backup.log"' ERR

echo "=== $(date) backup start"
DB_URL="$(secret gladen-hr-backup-db-url)"
SERVICE_KEY="$(secret gladen-hr-backup-service-key)"
PASSPHRASE="$(secret gladen-hr-backup-passphrase)"

DATA="$WORK/data"
mkdir -p "$DATA"

# 1. Database (custom format; restore with pg_restore). Verify it is readable.
pg_dump "$DB_URL" --format=custom --no-owner --no-privileges --file="$DATA/database.dump"
pg_restore --list "$DATA/database.dump" >/dev/null
echo "database: $(du -h "$DATA/database.dump" | cut -f1)"

# 2. Storage files.
SUPABASE_URL="$SUPABASE_URL" SUPABASE_SERVICE_KEY="$SERVICE_KEY" \
  node "$SCRIPT_DIR/download-storage.mjs" "$DATA/storage"

# 3. App secrets needed to read the data back (NRIC encryption key).
cp "$APP_DIR/.env.local" "$DATA/app-env.txt"

cat > "$DATA/RESTORE.txt" <<EOF
Gladen HR app backup — $STAMP

database.dump   Full Postgres dump of Supabase project pbdtmillgkkdotqugfqq.
                Restore into a fresh Supabase project with:
                  pg_restore --no-owner --no-privileges -d "<connection string>" database.dump
storage/        Every file from the Storage buckets, one folder per bucket.
                Upload back with the same folder paths.
app-env.txt     The app's environment settings, including NRIC_ENCRYPTION_KEY.
                Without that key the stored NRIC numbers cannot be decrypted.
EOF

# 4. Encrypt into a .dmg, then prove it opens with the passphrase.
DMG="$WORK/$NAME.dmg"
printf '%s' "$PASSPHRASE" | hdiutil create -quiet -volname "$NAME" -srcfolder "$DATA" \
  -encryption AES-256 -stdinpass -format UDZO "$DMG"
mkdir -p "$MNT"
printf '%s' "$PASSPHRASE" | hdiutil attach -quiet -readonly -nobrowse -stdinpass -mountpoint "$MNT" "$DMG"
[[ -s "$MNT/database.dump" ]]
hdiutil detach "$MNT" -quiet

# 5. Copy to Mac and iCloud Drive; keep the newest $KEEP in each.
for dest in "$MAC_DIR" "$ICLOUD_DIR"; do
  mkdir -p "$dest"
  cp "$DMG" "$dest/"
  ls -1t "$dest"/Gladen-HR-backup-*.dmg | tail -n +$((KEEP + 1)) | while read -r old; do rm -f "$old"; done
  echo "saved: $dest/$NAME.dmg"
done

echo "=== $(date) backup OK ($(du -h "$DMG" | cut -f1))"
notify "Backup saved to Mac and iCloud ($(du -h "$DMG" | cut -f1))"
