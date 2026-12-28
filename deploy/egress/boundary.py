"""Fail closed in the actual process namespace, before exec of each box service."""

import os
import re
import sys
from pathlib import Path


def check(*, uid, owner, host, current, interfaces, status, environment):
    if not uid or uid == owner:
        raise ValueError("wrong service identity")
    if not all(re.fullmatch(r"net:\[\d+\]", ns) for ns in (host, current)):
        raise ValueError("missing namespace evidence")
    if current == host or interfaces != ["lo"]:
        raise ValueError("private loopback required")
    if status["NoNewPrivs"] != "1" or any(
        int(status[key], 16) for key in ("CapBnd", "CapEff")
    ):
        raise ValueError("privileges present")
    forbidden = {
        "SESSION_API_KEY",
        "OH_DEFERRED_INIT",
        "DBUS_SESSION_BUS_ADDRESS",
        "SSH_AUTH_SOCK",
        "GITHUB_TOKEN",
        "GH_TOKEN",
        "OPENAI_API_KEY",
    }
    if forbidden.intersection(environment) or any(
        key.startswith(("OH_SESSION_API_KEYS_", "OH_HOST_")) for key in environment
    ):
        raise ValueError("unexpected service environment")


def main():
    directory = Path("/run/oh-egress")
    marker = directory / "host.net"
    status = {}
    for line in Path("/proc/self/status").read_text().splitlines():
        key, _, value = line.partition(":")
        status[key] = value.strip()
    if (
        directory.stat().st_mode & 0o027
        or os.access(directory, os.W_OK)
        or marker.stat().st_uid != directory.stat().st_uid
    ):
        raise ValueError("unsafe gate directory")
    check(
        uid=os.getuid(),
        owner=directory.stat().st_uid,
        host=marker.read_text().strip(),
        current=os.readlink("/proc/self/ns/net"),
        interfaces=os.listdir("/sys/class/net"),
        status=status,
        environment=os.environ,
    )
    if sys.argv[1] in ("probe", "agent"):
        config = Path("/etc/oh-box-config.json")
        if (
            os.environ.get("OPENHANDS_AGENT_SERVER_CONFIG_PATH") != str(config)
            or config.stat().st_uid != 0
            or os.access(config, os.W_OK)
            or config.read_text().strip() != "{}"
        ):
            raise ValueError("immutable box configuration required")
    if sys.argv[1] == "agent" and not all(
        os.environ.get(name)
        for name in (
            "OH_AUTH_PUBLIC_KEYS_0_PUBLIC_KEY",
            "OH_AUTH_PUBLIC_KEYS_0_KID",
            "OH_AUTH_PUBLIC_KEYS_0_ISSUER",
            "OH_AUTH_PUBLIC_KEYS_0_AUDIENCE",
            "OH_SECRET_KEY",
        )
    ):
        raise ValueError("member trust and server encryption required")
    os.execv(sys.argv[2], sys.argv[2:])


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, IndexError):
        sys.exit("Isolation or launch check failed. Refusing to start.")
