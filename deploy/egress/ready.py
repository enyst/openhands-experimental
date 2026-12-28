"""Keep ingress waiting for the private server's loopback listener."""

import socket
import sys
import time

for _ in range(400):
    try:
        with socket.create_connection(("127.0.0.1", int(sys.argv[1])), timeout=1):
            break
    except OSError:
        time.sleep(0.25)
else:
    raise SystemExit("Private listener unavailable")
