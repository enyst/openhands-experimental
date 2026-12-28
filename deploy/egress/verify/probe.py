"""Disposable guest only. A synthetic client behind the actual ingress unit."""

import http.client
import json
import os
import re
import socket
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

reference = lease = None


def require(ok):
    if not ok:
        raise RuntimeError("lab check failed")


def request(path, token=None, uds=None):
    conn = http.client.HTTPConnection("127.0.0.1", 18081, timeout=15)
    try:
        if uds:
            conn.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
            conn.sock.settimeout(15)
            conn.sock.connect("/run/oh-egress/" + uds)
        headers = {"Authorization": "Bearer " + token} if token else {}
        conn.request("POST" if path == "/mint" else "GET", path, headers=headers)
        response = conn.getresponse()
        return response.status, response.read(4096).decode()
    finally:
        conn.close()


def mint(reference):
    status, token = request("/mint", reference, "gate.sock")
    require(status == 200 and re.fullmatch(r"ohs1_[\w-]{43}", token))
    return token


def verify(token):
    status, body = request("/github/user", token)
    require(status == 200 and json.loads(body) == {"login": "synthetic"})
    require(request("/github/user?unsupported=1", token)[0] == 403)


class Probe(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.path != "/ready":
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(b'{"status":"ready"}')

    def do_POST(self):
        try:
            self.check_phase()
        except (http.client.HTTPException, OSError, RuntimeError, ValueError):
            self.send_response(503)
        else:
            self.send_response(204)
        self.end_headers()

    def check_phase(self):
        global reference, lease
        if self.path == "/initial":
            require(not os.access("/run/oh-lab-bus", os.X_OK))
            require(not os.access("/var/lib/oh-lab", os.X_OK))
            require(not os.access("/run/oh-egress", os.W_OK))
            require(not Path("/run/dbus/system_bus_socket").exists())
            require(not Path("/run/docker.sock").exists())
            require(os.listdir("/sys/class/net") == ["lo"])
            try:
                with socket.create_connection(("127.0.0.1", 18082), timeout=2):
                    raise RuntimeError("host witness reachable")
            except ConnectionRefusedError:
                pass
            status, reference = request("/fixture", uds="fixture.sock")
            require(status == 200)
            lease = mint(reference)
            verify(lease)
        elif not reference or not lease:
            raise RuntimeError("initial check required")
        elif self.path == "/offline":
            require(request("/github/user", lease)[0] in (401, 503))
            require(request("/mint", reference, "gate.sock")[0] in (401, 503))
        elif self.path == "/stopped":
            require(not Path("/run/oh-egress/gate.sock").exists())
            try:
                request("/github/user", lease)
            except (ConnectionResetError, http.client.RemoteDisconnected):
                return
            raise RuntimeError("expected a closed relay")
        elif self.path in ("/recovered", "/restarted"):
            if self.path == "/restarted":
                require(request("/github/user", lease)[0] == 401)
            fresh = mint(reference)
            require(fresh != lease)
            verify(fresh)
            lease = fresh
        else:
            raise RuntimeError("unknown test")


if __name__ == "__main__":
    require(sys.platform == "linux" and os.getuid() != 0)
    require(Path("/etc/oh-egress-lab-only").stat().st_uid == 0)
    with HTTPServer(("127.0.0.1", 18080), Probe) as server:
        server.serve_forever()
