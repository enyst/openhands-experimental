"""Read one PR through gh, emitting JSON only after a complete, stable read."""

import json
import os
import re
import subprocess
import sys
import tempfile


def snapshot(get, repository, number):
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}", repository):
        raise ValueError("invalid repository")
    if not re.fullmatch(r"[1-9][0-9]{0,9}", number):
        raise ValueError("invalid number")
    path = f"/repos/{repository}/pulls/{number}"
    pr = get(path)
    count = pr["changed_files"]
    if (
        pr["number"] != int(number) or pr["base"]["repo"]["full_name"] != repository
        or type(count) is not int or not 0 <= count <= 3000
        or not all(re.fullmatch(r"(?:[a-f0-9]{40}|[a-f0-9]{64})", pr[side]["sha"])
                   for side in ("base", "head"))
    ):
        raise ValueError("unsupported metadata")
    files = []
    for page in range(1, (count + 99) // 100 + 1):
        batch = get(f"{path}/files?per_page=100&page={page}")
        if not isinstance(batch, list) or len(batch) != min(100, count - len(files)):
            raise ValueError("incomplete page")
        files.extend(batch)
    if len({item["filename"] for item in files}) != count:
        raise ValueError("duplicate files")
    if get(path) != pr:
        raise ValueError("PR changed")
    return {"pr": pr, "files": files}


def main():
    repository, number = sys.argv[1:]
    lease = os.environ.get("GITHUB_TOKEN", "")
    if not re.fullmatch(r"ohs1_[A-Za-z0-9_-]{43}", lease):
        raise ValueError("missing stand-in")
    # No user config, gh login, debug tracing, prompts or update checks.
    with tempfile.TemporaryDirectory() as home:
        env = {
            "HOME": home, "PATH": "/usr/bin:/bin", "GH_TOKEN": lease,
            "GH_NO_UPDATE_NOTIFIER": "1", "GH_PROMPT_DISABLED": "1",
            "SSL_CERT_FILE": "/etc/oh-github/ca.pem",
        }

        def get(path):
            result = subprocess.run(
                ["/usr/bin/gh", "api", "--hostname", "github.com", "--method", "GET", path],
                cwd=home, env=env, stdin=subprocess.DEVNULL, capture_output=True,
                check=True, timeout=100,
            )
            return json.loads(result.stdout)

        print(json.dumps(snapshot(get, repository, number)))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, TypeError, OSError, subprocess.SubprocessError):
        sys.exit("PR read failed. Check the protected repository, lease and gateway. "
                 "Retry a changed PR. Reads over 3,000 files are unsupported.")
