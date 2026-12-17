# Stand-in decision model in the Workers AI shape: "sk-synthetic" in the state is a secret.
import json, sys
from http.server import BaseHTTPRequestHandler, HTTPServer
class H(BaseHTTPRequestHandler):
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        ok = self.headers.get("authorization") == "Bearer stand-in-token"
        p = 0.95 if "sk-synthetic" in json.dumps(body["state"]) else 0.02
        sys.stderr.write(json.dumps({"auth_ok": ok, "p": p, "q": list(body["questions"])}) + "\n")
        out = json.dumps({"success": True, "result": {"answers": {"leak": {"type": "noul", "noul": p}}}}).encode()
        self.send_response(200 if ok else 401); self.send_header("content-type", "application/json"); self.end_headers(); self.wfile.write(out)
    def log_message(self, *a): pass
HTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
