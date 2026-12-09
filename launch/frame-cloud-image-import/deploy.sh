#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
app=frame-mcp-dante
machine=89599ec655dd58
baseline='registry.fly.io/frame-mcp-dante@sha256:32bb70a6f9ab7f7f092e8cdcddb2aa73d74251e074806716664c1f4e7ba36601'
expected_digest='sha256:32bb70a6f9ab7f7f092e8cdcddb2aa73d74251e074806716664c1f4e7ba36601'
check_current() {
  flyctl machine status "$machine" --app "$app" --json | node -e '
let s="";process.stdin.on("data",d=>s+=d);process.stdin.on("end",()=>{
 const m=JSON.parse(s);
 if(m.image_ref?.digest!==process.argv[1] || m.config?.mounts?.length!==1 || m.config.mounts[0].volume!=="vol_4oj39e9l3531nl9r" || m.config.mounts[0].path!=="/data") process.exit(1);
});' "$expected_digest"
}
check_current || { echo 'Hosted machine changed; export and rebase before deploying.' >&2; exit 1; }
label="native-images-$(date -u +%Y%m%d%H%M%S)"
image="registry.fly.io/$app:$label"
flyctl deploy --app "$app" --config fly.toml --remote-only --build-only --push \
  --image-label "$label" --build-arg "BASE_IMAGE=$baseline"
# Refuse to overwrite a concurrent release that landed during the build.
check_current || { echo 'Hosted machine changed during build; image was not deployed.' >&2; exit 1; }
healthy_release() {
  for attempt in 1 2 3 4 5 6; do
    if curl -fsS --max-time 5 "https://$app.fly.dev/healthz" | node -e '
let s="";process.stdin.on("data",d=>s+=d);process.stdin.on("end",()=>{
 try {const j=JSON.parse(s);process.exit(j.status==="ok" && j.version==="1.7.0-hosted.20"?0:1);} catch {process.exit(1);}
});'; then return 0; fi
    sleep 5
  done
  return 1
}
if ! flyctl machine update "$machine" --app "$app" --image "$image" --yes --wait-timeout 90 || ! healthy_release; then
  echo 'Health check failed; restoring the previous image without touching project data.' >&2
  flyctl machine update "$machine" --app "$app" --image "$baseline" --yes --wait-timeout 90
  exit 1
fi
echo 'Live: native production images 1.7.0-hosted.20. Project data was not rewritten.'
