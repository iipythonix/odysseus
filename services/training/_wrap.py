"""Generic exit-capturing process wrapper.

Usage: python _wrap.py <workdir> <argv...>

Runs <argv> (inheriting stdout/stderr, which the parent has already redirected
to the job log) and, in a finally, writes <workdir>/status.json with the child's
exit code. This is how a detached training/install job records its outcome in a
way that survives a server restart and works identically on Windows and POSIX —
no shell wrapper, no `tee`, no `bash -c "... ; echo $? > exit"`.
"""

import json
import os
import subprocess
import sys
import time


def main() -> int:
    if len(sys.argv) < 3:
        sys.stderr.write("usage: _wrap.py <workdir> <argv...>\n")
        return 2
    workdir = sys.argv[1]
    argv = sys.argv[2:]
    status_path = os.path.join(workdir, "status.json")
    rc = 1
    try:
        rc = subprocess.call(argv)
    except FileNotFoundError as e:
        sys.stderr.write(f"command not found: {e}\n")
        rc = 127
    except Exception as e:  # noqa: BLE001
        sys.stderr.write(f"wrapper error: {e}\n")
        rc = 1
    finally:
        try:
            with open(status_path, "w", encoding="utf-8") as f:
                json.dump(
                    {
                        "status": "done" if rc == 0 else "failed",
                        "exit_code": rc,
                        "ended_at": time.time(),
                    },
                    f,
                )
        except Exception:
            pass
    return rc


if __name__ == "__main__":
    sys.exit(main())
