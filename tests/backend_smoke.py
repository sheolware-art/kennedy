"""Local HTTP regression checks. Build the backend before running this script."""
import http.client
import json
import math
import struct
import os
from pathlib import Path
import queue
import secrets
import subprocess
import tempfile
import threading
import urllib.parse
import wave

ROOT = Path(__file__).resolve().parents[1]
BINARY = Path(os.environ.get('KENNEDY_TEST_BINARY', str(ROOT / 'backend' / 'target' / 'debug' / ('kennedy-hx900.exe' if os.name == 'nt' else 'kennedy-hx900'))))

def main():
    if not BINARY.is_file():
        raise SystemExit('First run: cargo build --locked --manifest-path backend/Cargo.toml')
    token = secrets.token_hex(32)
    env = dict(os.environ, KENNEDY_SESSION_TOKEN=token)
    proc = subprocess.Popen([str(BINARY), '--web', str(ROOT / 'src')], stdout=subprocess.PIPE,
                            stderr=subprocess.DEVNULL, text=True, env=env)
    lines = queue.Queue()
    def receive():
        for line in proc.stdout:
            lines.put(line)
    threading.Thread(target=receive, daemon=True).start()
    try:
        line = lines.get(timeout=15)
        assert line.startswith('KENNEDY_PORT='), line
        port = int(line.split('=')[1])
        def request(method, url, body=None, auth=True, headers=None):
            hs = {'X-Kennedy-Token': token} if auth else {}
            hs.update(headers or {})
            conn = http.client.HTTPConnection('127.0.0.1', port, timeout=10)
            try:
                conn.request(method, url, body, hs)
                response = conn.getresponse()
                return response.status, dict(response.getheaders()), response.read()
            finally:
                conn.close()
        assert request('GET', '/', auth=False)[0] == 403
        assert request('GET', '/', headers={'X-Kennedy-Token': 'wrong'})[0] == 403
        assert request('GET', '/', headers={'Origin': 'http://127.0.0.1:9999'})[0] == 403
        assert request('GET', '/', headers={'Sec-Fetch-Site': 'same-site'})[0] == 403
        code, headers, body = request('GET', '/')
        assert code == 200 and b'KENNEDY' in body
        assert headers.get('X-Content-Type-Options') == 'nosniff'
        assert request('GET', '/../backend/Cargo.toml')[0] in (403, 404)
        assert request('POST', '/cmd/load_state', '{}')[0] == 415
        assert request('POST', '/cmd/load_state', '[]', headers={'Content-Type': 'application/json'})[0] == 400
        assert request('GET', '/?u=http%3A%2F%2F127.0.0.1%2F')[0] == 403
        with tempfile.TemporaryDirectory(prefix='kennedy-check-') as tmp:
            media = Path(tmp) / 'sound.wav'
            secret = Path(tmp) / 'private.txt'
            secret.write_text('must not be served')
            with wave.open(str(media), 'wb') as out:
                out.setnchannels(1); out.setsampwidth(2); out.setframerate(8000)
                out.writeframes(b''.join(struct.pack('<h', round(16000 * math.sin(2 * math.pi * 440 * i / 8000))) for i in range(8000)))
            file_url = '/file?src=' + urllib.parse.quote(str(media), safe='')
            code, headers, body = request('GET', file_url, headers={'Range': 'bytes=0-3'})
            assert code == 206 and body == b'RIFF'
            assert headers.get('Content-Range', '').startswith('bytes 0-3/')
            assert "sandbox" in headers.get('Content-Security-Policy', '')
            assert request('GET', file_url, headers={'Range': 'bytes=999999999-'})[0] == 416
            assert request('GET', '/file?src=' + urllib.parse.quote(str(secret), safe=''))[0] == 403
            assert request('GET', '/dec?src=' + urllib.parse.quote(str(media), safe='') + '&t=NaN')[0] == 400
            args = json.dumps({'paths': [str(media)]})
            code, _, body = request('POST', '/cmd/scan_paths', args, headers={'Content-Type': 'application/json'})
            result = json.loads(body)
            assert code == 200 and len(result['tracks']) == 1 and not result['truncated']
            def command(name, arguments):
                code, _, body = request('POST', '/cmd/' + name, json.dumps(arguments), headers={'Content-Type': 'application/json'})
                assert code == 200, (name, code)
                return json.loads(body)
            probe = command('dec_probe', {'path': str(media)})
            assert probe['ok'] and probe['sampling'] == 8000
            peaks = command('wave_peaks', {'path': str(media), 'buckets': 100, 'dur': 1})
            assert len(peaks) == 100 and max(peaks) > 0
            code, _, decoded = request('GET', '/dec?src=' + urllib.parse.quote(str(media), safe='') + '&t=0&d=1')
            assert code == 200 and decoded[:4] == b'RIFF' and len(decoded) == 16044
            assert command('write_tags', {'path': str(media), 'title': 'Regression', 'artist': 'Test', 'album': 'Fixture'}) is True
            rescanned = command('scan_paths', {'paths': [str(media)]})
            assert rescanned['tracks'][0]['title'] == 'Regression'
        print('Backend HTTP, PCM decoding, waveform and atomic tag-write regression checks passed')
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill(); proc.wait()

if __name__ == '__main__':
    main()
