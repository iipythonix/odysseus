/**
 * Odysseus desktop launcher (Bun).
 *
 * Starts the Python/uvicorn backend, waits until it's ready, then opens the app
 * in a chromeless window (Edge/Chrome `--app` mode — feels native, no browser
 * chrome). On exit it shuts the server down. Compile to a standalone .exe with:
 *
 *     bun build --compile --target=bun-windows-x64 ./odysseus-desktop.ts --outfile dist/Odysseus.exe
 *
 * Flags:
 *     --check        start the server, confirm it's ready, then exit (no window)
 *     --port <n>     port to serve on (default 7000)
 *     --no-window    run the server only (headless)
 *
 * Optional native window: `bun add webview-bun` and pass --webview to use an
 * embedded WebView2 window instead of launching Edge.
 */
import { existsSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { platform } from "node:os";

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const opt = (name: string, def: string) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};

const PORT = opt("--port", process.env.ODYSSEUS_PORT || "7000");
const HOST = "127.0.0.1";
const URL = `http://${HOST}:${PORT}/app`;
const IS_WIN = platform() === "win32";

/** Find the Odysseus project directory (the one containing app.py). */
function projectDir(): string {
  const candidates = [
    process.env.ODYSSEUS_DIR,
    dirname(process.execPath),          // exe placed in the project dir
    join(dirname(process.execPath), ".."),
    dirname(process.execPath) && join(dirname(process.execPath), "..", ".."),
    join(import.meta.dir, ".."),        // running via `bun run` from desktop/
    process.cwd(),
    join(process.cwd(), ".."),
  ].filter(Boolean) as string[];
  for (const c of candidates) {
    if (existsSync(join(c, "app.py"))) return c;
  }
  throw new Error("could not locate the Odysseus project (app.py). Set ODYSSEUS_DIR.");
}

function pythonExe(dir: string): string {
  const venv = IS_WIN
    ? join(dir, "venv", "Scripts", "python.exe")
    : join(dir, "venv", "bin", "python");
  return existsSync(venv) ? venv : IS_WIN ? "python" : "python3";
}

async function waitReady(timeoutMs = 60000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://${HOST}:${PORT}/api/version`);
      if (r.ok) return true;
    } catch {
      /* not up yet */
    }
    await Bun.sleep(400);
  }
  return false;
}

/**
 * Drop the app window's HTTP/code cache before opening it. The SPA's
 * index.html can otherwise get pinned in Edge's disk cache (heuristic
 * freshness), keeping an old JS bundle loaded across rebuilds — a hard refresh
 * was the only escape. These are pure caches; re-fetching from localhost is
 * instant, so clearing them every launch is effectively free and guarantees
 * the freshly built UI always loads.
 */
function clearHttpCache(profileDir: string) {
  for (const sub of ["Default/Cache", "Default/Code Cache", "Default/GPUCache"]) {
    try {
      rmSync(join(profileDir, sub), { recursive: true, force: true });
    } catch {
      /* locked (another instance open) or absent — ignore */
    }
  }
}

function findBrowser(): { exe: string; app: boolean } | null {
  if (IS_WIN) {
    const edges = [
      "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
      "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
    ];
    const chromes = [
      "C:/Program Files/Google/Chrome/Application/chrome.exe",
      "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    ];
    for (const e of [...edges, ...chromes]) if (existsSync(e)) return { exe: e, app: true };
  } else {
    for (const e of ["/usr/bin/google-chrome", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]) {
      if (existsSync(e)) return { exe: e, app: true };
    }
  }
  return null;
}

async function main() {
  const dir = projectDir();
  const py = pythonExe(dir);
  console.log(`Odysseus: starting server from ${dir}`);
  const server = Bun.spawn(
    [py, "-X", "utf8", "-m", "uvicorn", "app:app", "--host", HOST, "--port", PORT],
    {
      cwd: dir,
      env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
      stdout: "inherit",
      stderr: "inherit",
    }
  );

  const shutdown = () => {
    try {
      server.kill();
    } catch {
      /* ignore */
    }
  };
  process.on("SIGINT", () => { shutdown(); process.exit(0); });
  process.on("SIGTERM", () => { shutdown(); process.exit(0); });
  process.on("exit", shutdown);

  const ready = await waitReady();
  if (!ready) {
    console.error("server did not become ready in time");
    shutdown();
    process.exit(1);
  }
  console.log(`Odysseus: ready at ${URL}`);

  if (flag("--check")) {
    console.log("CHECK_OK");
    shutdown();
    process.exit(0);
  }
  if (flag("--no-window")) {
    await server.exited;
    return;
  }

  // Optional embedded native window via webview-bun.
  if (flag("--webview")) {
    try {
      const { Webview } = await import("webview-bun");
      const w = new Webview();
      w.title = "Odysseus";
      w.navigate(URL);
      w.run();
      shutdown();
      return;
    } catch (e) {
      console.warn("webview-bun unavailable, falling back to a browser window:", e);
    }
  }

  const browser = findBrowser();
  const profile = join(dir, "data", "desktop-profile");
  clearHttpCache(profile);
  if (browser) {
    console.log(`Odysseus: opening app window via ${browser.exe}`);
    // Suppress Edge/Chrome first-run + account sign-in/sync promos so the app
    // window opens straight to the UI (no "we're syncing your data" dialog).
    const win = Bun.spawn(
      [
        browser.exe,
        `--app=${URL}`,
        `--user-data-dir=${profile}`,
        "--window-size=1280,860",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-sync",
        "--disable-features=msImplicitSignin,msEdgeWelcomePage,msUndersideButton,msEdgeShoppingAssist,IdentityAvailabilityForChrome",
        "--disable-background-mode",
      ],
      { stdout: "ignore", stderr: "ignore" }
    );
    await win.exited;   // when the window closes, stop the server
  } else {
    // No Chromium browser found — open the default browser and keep serving.
    console.log("Odysseus: opening default browser");
    if (IS_WIN) Bun.spawn(["cmd", "/c", "start", "", URL]);
    else Bun.spawn([platform() === "darwin" ? "open" : "xdg-open", URL]);
    await server.exited;
  }
  shutdown();
}

main();
