#!/usr/bin/env sh
# Container smoke test (CI and local): start Azurite and the app image side by
# side, then check that /api/health answers 200. In emulator mode the first
# request creates the blob container and reads it back, so this proves the
# image starts and can write and read blobs. The Azurite account key is random
# per run; no storage key is stored anywhere.
#   sh scripts/smoke-container.sh [image]      (default orion-seats:local)
set -eu
IMAGE="${1:-orion-seats:local}"
NET="seats-smoke-$$"
KEY="$(head -c 32 /dev/urandom | base64 | tr -d '\n')"
cleanup() { docker rm -f "$NET-app" "$NET-azurite" >/dev/null 2>&1 || true; docker network rm "$NET" >/dev/null 2>&1 || true; }
trap cleanup EXIT

docker network create "$NET" >/dev/null
docker run -d --name "$NET-azurite" --network "$NET" -e "AZURITE_ACCOUNTS=seats:$KEY" \
  mcr.microsoft.com/azure-storage/azurite azurite-blob --blobHost 0.0.0.0 --skipApiVersionCheck --inMemoryPersistence >/dev/null
docker run -d --name "$NET-app" --network "$NET" -p 127.0.0.1:3999:3000 \
  -e STORAGE_EMULATOR=true -e AUTH_TRUST_HOST=true -e "AUTH_SECRET=$(head -c 32 /dev/urandom | base64)" \
  -e "AZURITE_CONNECTION_STRING=DefaultEndpointsProtocol=http;AccountName=seats;AccountKey=$KEY;BlobEndpoint=http://$NET-azurite:10000/seats" \
  "$IMAGE" >/dev/null

for i in $(seq 1 30); do
  code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3999/api/health || true)
  if [ "$code" = "200" ]; then
    user=$(docker exec "$NET-app" whoami)
    [ "$user" = "node" ] || { echo "container runs as $user, expected node"; exit 1; }
    signedOut=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3999/api/events)
    [ "$signedOut" = "401" ] || { echo "/api/events signed out returned $signedOut"; exit 1; }
    echo "Container smoke test passed: health 200, non-root, signed-out API 401."
    exit 0
  fi
  sleep 2
done
echo "Health never returned 200 (last: $code). App logs:"; docker logs "$NET-app" 2>&1 | tail -20
exit 1
