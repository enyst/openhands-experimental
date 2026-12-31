"""Offline guard and unit contract tests. No sockets or services."""

import configparser
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import ready
from boundary import check
from verify import probe


class BoundaryTests(unittest.TestCase):
    def setUp(self):
        self.sample = {
            "uid": 1001,
            "owner": 1002,
            "host": "net:[100]",
            "current": "net:[101]",
            "interfaces": ["lo"],
            "status": {"NoNewPrivs": "1", "CapBnd": "0000", "CapEff": "0000"},
            "environment": {"OH_EGRESS_SOCKET": "/run/oh-egress/gate.sock"},
        }

    def test_private(self):
        check(**self.sample)

    def test_refuse_before_exec(self):
        for field, bad in (
            ("uid", 0),
            ("uid", 1002),
            ("host", "net:[101]"),
            ("host", ""),
            ("interfaces", ["lo", "eth0"]),
            ("status", {"NoNewPrivs": "1", "CapBnd": "0001", "CapEff": "0"}),
            ("status", {"NoNewPrivs": "0", "CapBnd": "0", "CapEff": "0"}),
            ("environment", {"DBUS_SESSION_BUS_ADDRESS": "fixture"}),
            ("environment", {"OH_SESSION_API_KEYS_1": "fixture"}),
            ("environment", {"GITHUB_TOKEN": "fixture"}),
            ("environment", {"OH_HOST_REPORTS": "fixture"}),
            ("environment", {"OH_DEFERRED_INIT": "1"}),
        ):
            with self.subTest(field=field), self.assertRaises(ValueError):
                check(**{**self.sample, field: bad})

    def test_probe_requires_actual_refusal_and_fresh_lease(self):
        # Drive the evidence collector offline. This does not exercise the OS.
        original = "ohs1_" + "a" * 43
        fresh = "ohs1_" + "b" * 43
        case = object.__new__(probe.Probe)
        with (
            patch.object(probe, "reference", "synthetic"),
            patch.object(probe, "lease", original),
            patch.object(probe, "request") as request,
        ):
            case.path = "/offline"
            request.return_value = (200, "")
            with self.assertRaises(RuntimeError):
                case.check_phase()
            request.side_effect = [(503, ""), (503, "")]
            case.check_phase()
            case.path = "/restarted"
            request.side_effect = [(401, ""), (200, original)]
            with self.assertRaises(RuntimeError):
                case.check_phase()
            request.side_effect = [
                (401, ""),
                (200, fresh),
                (200, '{"login":"synthetic"}'),
                (403, ""),
            ]
            case.check_phase()
            self.assertEqual(probe.lease, fresh)

    def test_stale_paths_block_start_before_cleanup(self):
        root = Path(__file__).parent
        for path, name in (
            ("systemd/oh-egress.service", "gate.sock"),
            ("verify/oh-egress.service.d/lab.conf", "fixture.sock"),
        ):
            unit = (root / path).read_text().splitlines()
            self.assertIn("AssertPathExists=!/run/oh-egress/" + name, unit)
            cleanup = next(line for line in unit if line.startswith("ExecStopPost="))
            self.assertIn('"$$SERVICE_RESULT" = success', cleanup)

    def test_server_requires_ready_response(self):
        with patch.object(ready.http.client, "HTTPConnection") as connect:
            conn = connect.return_value
            response = conn.getresponse.return_value
            for status, body, expected in (
                (503, b'{"status":"initializing"}', False),
                (200, b'{"status":"ready"}', True),
            ):
                response.status, response.read.return_value = status, body
                self.assertEqual(ready.check("18080"), expected)
                conn.request.assert_called_with("GET", "/ready")
            for status, body in (
                (401, b"{}"),
                (500, b"{}"),
                (503, b"{}"),
                (200, b"{}"),
            ):
                response.status, response.read.return_value = status, body
                with self.assertRaises(RuntimeError):
                    ready.check("18080")

    def test_proxy_ready_after_its_own_refusal(self):
        with patch.object(ready.socket, "create_connection") as connect:
            recv = connect.return_value.__enter__.return_value.recv
            recv.side_effect = [ConnectionResetError(), b"", b"HTTP/1.1 403 Forbidden"]
            self.assertEqual(
                [ready.check("18084") for _ in range(3)], [False, False, True]
            )
            recv.side_effect = [b"HTTP/1.1 502 Bad Gateway"]
            with self.assertRaises(RuntimeError):
                ready.check("18084")

    def test_retry_only_during_startup(self):
        with patch.object(ready.time, "sleep"), patch.object(ready, "check") as check:
            check.side_effect = [ConnectionRefusedError(), False, True]
            ready.wait("18080")
            self.assertEqual(check.call_count, 3)
            check.side_effect = PermissionError()
            with self.assertRaises(PermissionError):
                ready.wait("gate")

    def test_probe_ready(self):
        server = Mock()
        server.path = "/ready"
        probe.Probe.do_GET(server)
        server.send_response.assert_called_once_with(200)
        server.wfile.write.assert_called_once_with(b'{"status":"ready"}')

    def test_policy_graph(self):
        # Check the shipped unit wiring independently of the runtime probe.
        def unit(name):
            config = configparser.ConfigParser(interpolation=None)
            config.read(Path(__file__).parent / "systemd" / name)
            return config

        route = "oh-box-route.service"
        agent = unit("oh-box.service")
        ingress = unit("oh-box-api.service")
        gate = unit("oh-egress.service")["Service"]
        for item in (agent, ingress, unit(route)):
            s = item["Service"]
            self.assertTrue(s.getboolean("PrivateNetwork"))
            self.assertTrue(s.getboolean("NoNewPrivileges"))
            self.assertEqual(s["CapabilityBoundingSet"], "")
            self.assertIn("boundary.py", s["ExecStart"])
            self.assertNotEqual(s["User"], gate["User"])
        for item in (agent, ingress):
            self.assertEqual(item["Unit"]["JoinsNamespaceOf"], route)
            self.assertIn(route, item["Unit"]["After"].split())
        self.assertEqual(agent["Service"]["BindReadOnlyPaths"], "/run/oh-egress")
        self.assertTrue(agent["Service"]["RootDirectory"])
        self.assertIn("ready.py 18081", unit(route)["Service"]["ExecStartPost"])
        self.assertIn("ready.py 18080", agent["Service"]["ExecStartPost"])
        # The optional proxy entry keeps the whole hardening of the gate's.
        proxy = unit("../proxy/oh-box-proxy.service")
        self.assertEqual(proxy["Unit"]["JoinsNamespaceOf"], route)
        self.assertIn("18084", proxy["Service"]["ExecStart"])
        for key, value in unit(route)["Service"].items():
            if not key.startswith("exec") and key != "tasksmax":
                self.assertEqual(proxy["Service"][key], value)
        self.assertIn(
            "OH_EGRESS_SOCKET=/run/oh-egress/gate.sock", agent["Service"]["Environment"]
        )
        self.assertEqual(
            unit("oh-box-api.socket")["Socket"]["ListenStream"], "127.0.0.1:18083"
        )
        self.assertIn("127.0.0.1:18080", ingress["Service"]["ExecStart"])
        self.assertIn("bind=127.0.0.1", unit(route)["Service"]["ExecStart"])
        self.assertIn(
            "UNIX-CONNECT:/run/oh-egress/gate.sock", unit(route)["Service"]["ExecStart"]
        )
        self.assertIn("serve /run/oh-egress/gate.sock", gate["ExecStart"])
        self.assertIn("ready.py gate", gate["ExecStartPost"])
        for service in (gate, agent["Service"], unit(route)["Service"]):
            self.assertGreater(int(service["TimeoutStartSec"]), 0)


if __name__ == "__main__":
    unittest.main()
