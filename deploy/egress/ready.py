"""ExecStartPost probes. Each unit's TimeoutStartSec bounds the whole startup."""

import http.client
import json
import socket
import sys
import time


def check(target):
    if target == "gate":
        with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as client:
            client.connect("/run/oh-egress/gate.sock")
        return True
    if target in ("18081", "18084"):
        with socket.create_connection(("127.0.0.1", int(target))):
            return True
    if target != "18080":
        raise ValueError("Unknown readiness target")

    client = http.client.HTTPConnection("127.0.0.1", 18080)
    try:
        client.request("GET", "/ready")
        response = client.getresponse()
        data = json.loads(response.read(1024))
        if response.status == 200 and data == {"status": "ready"}:
            return True
        if response.status == 503 and data.get("status") == "initializing":
            return False
        raise RuntimeError(f"Unexpected /ready response (HTTP {response.status})")
    finally:
        client.close()


def wait(target):
    previous = None
    while True:
        try:
            if check(target):
                return
            reason = "initializing"
        except ConnectionRefusedError:
            reason = "listener refused connection"
        except FileNotFoundError:
            if target != "gate":
                raise
            reason = "socket not created"
        if reason != previous:
            print(f"Waiting for {target} ({reason})", file=sys.stderr)
            previous = reason
        time.sleep(0.25)


if __name__ == "__main__":
    wait(sys.argv[1])
