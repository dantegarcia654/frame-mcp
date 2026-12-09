#!/usr/bin/env python3
"""Build first, drain exports, compare the live release, then update only its image.

Uses existing Fly operator access. No new public admin endpoint or CPU/billing
changes. The bootstrap installs only the drain CLI on the persistent volume;
subsequent releases share its atomic startup gate with the running scheduler.
"""
import base64
import json
import pathlib
import shlex
import subprocess
import time

REPO = pathlib.Path(__file__).resolve().parents[2]
APP = 'frame-mcp-dante'
MACHINE = '89599ec655dd58'
BASE = 'sha256:816569cc7fd7f44fc58f8b635df58d6551da6c4720c885ba47e2cf327a9c8af4'
VERSION = '1.7.0-hosted.21'
PACKAGE = REPO / 'launch/frame-cloud-durable-render'

def run(args, capture=False):
    return subprocess.run(args, cwd=REPO, check=True, text=True,
                          capture_output=capture)

def remote(args):
    return run(['flyctl', 'ssh', 'console', '-a', APP, '-C', shlex.join(args)], True).stdout.strip()

def machine():
    return json.loads(run(['flyctl', 'machine', 'status', MACHINE, '-a', APP, '--json'], True).stdout)

def check(expected):
    m = machine()
    assert m['image_ref']['digest'] == expected, 'Concurrent deployment detected; refusing overwrite.'
    mounts = m['config'].get('mounts', [])
    assert len(mounts) == 1 and mounts[0]['path'] == '/data', 'Persistent volume configuration changed.'
    return m

def healthy():
    for _ in range(18):
        try:
            r = run(['curl', '-fsS', '--max-time', '5', 'https://' + APP + '.fly.dev/healthz'], True)
            value = json.loads(r.stdout)
            if value.get('status') == 'ok' and value.get('version') == VERSION:
                return True
        except (subprocess.CalledProcessError, ValueError):
            pass
        time.sleep(5)
    return False

def main():
    run(['git','diff','--exit-code','HEAD','--','launch/frame-cloud-durable-render'])
    commit=run(['git','rev-parse','HEAD'],True).stdout.strip()
    before = check(BASE)
    tag = 'durable-render-' + time.strftime('%Y%m%d%H%M%S', time.gmtime())
    image = 'registry.fly.io/' + APP + ':' + tag
    run(['flyctl', 'deploy', str(PACKAGE), '-a', APP, '--config', str(PACKAGE/'fly.toml'),
         '--dockerfile', 'Dockerfile', '--remote-only', '--build-only',
         '--push', '--image-label', tag, '--build-arg', 'SOURCE_COMMIT='+commit])
    check(BASE)
    payload = {f: base64.b64encode((PACKAGE/'payload'/f).read_bytes()).decode()
               for f in ['scripts/export-drain.mjs', 'src/deployment-gate.mjs']}
    install = "const fs=require('fs'),path=require('path'),files=" + json.dumps(payload) + ";for(const [name,b] of Object.entries(files)){const f='/data/frame/deploy-tools/'+name;fs.mkdirSync(path.dirname(f),{recursive:true,mode:448});fs.writeFileSync(f,Buffer.from(b,'base64'),{mode:384});}"
    remote(['node', '-e', install])
    cli = '/data/frame/deploy-tools/scripts/export-drain.mjs'
    token = remote(['node', cli, 'acquire', '/data/frame']).splitlines()[-1]
    updated = False
    try:
        print(remote(['node', cli, 'wait', '/data/frame', token]), flush=True)
        current=check(BASE)
        assert current['config']['guest']==before['config']['guest'] and current['config']['mounts']==before['config']['mounts'], 'Machine resources or mounts changed during build.'
        updated = True
        run(['flyctl', 'machine', 'update', MACHINE, '-a', APP, '--image', image,
             '--yes', '--wait-timeout', '120'])
        updated = True
        assert healthy(), 'New release did not become healthy.'
        after = machine()
        assert after['config']['guest'] == before['config']['guest'], 'CPU/memory allocation unexpectedly changed.'
        assert after['config']['mounts'] == before['config']['mounts'], 'Persistent mounts unexpectedly changed.'
        print('Healthy durable-render release: ' + VERSION, flush=True)
    except Exception:
        if updated and machine().get('image_ref', {}).get('tag') == tag:
            run(['flyctl', 'machine', 'update', MACHINE, '-a', APP, '--image',
                 'registry.fly.io/' + APP + '@' + BASE, '--yes', '--wait-timeout', '120'])
        raise
    finally:
        remote(['node', cli, 'release', '/data/frame', token])

if __name__ == '__main__':
    main()
