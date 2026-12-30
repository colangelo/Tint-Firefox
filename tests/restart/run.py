#!/usr/bin/env -S uv run -q --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["selenium>=4.20"]
# ///
"""Regression check: picked and automatic colours survive every way Tint can start again.

In headless Firefox, two throwaway profiles side by side:
  restarts   a real Firefox restart that brings the windows back, then one followed by Restore Previous Session; also
             that the popup's own state stays with its window
  live       Tint off and on, allowed in private windows, its process killed, updated, all with windows open
After each step every window must be painted in its saved colour and be picked or automatic as before; then the toolbar
popup is opened in every window, and nothing may have changed.

Release Firefox drops an unsigned add-on when it quits, unless it runs as Mozilla's own tests do: the two settings marked
TEST RUN below. In that mode Firefox stops itself on any outside connection, so all of them go to a dead local proxy.
Exit 0 = pass, 1 = a colour was lost."""
import json, os, re, signal, sys, tempfile, time, warnings, zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
os.environ["SE_AVOID_STATS"] = "true"
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
warnings.simplefilter("ignore", DeprecationWarning)

TINT = Path(__file__).resolve().parents[2]
GUID = json.loads((TINT / "manifest.json").read_text())["browser_specific_settings"]["gecko"]["id"]
UUID = "6d1c2a52-6f7e-4d3e-9a51-7b1d2f3c4e5a"   # fixed, so the popup's address is known
PICKED = "#9b59b6"                              # a Quick Pick colour that is never given out automatically
PREFS = {
    "security.turn_off_all_security_so_that_viruses_can_take_over_this_computer": True,   # TEST RUN
    "xpinstall.signatures.required": False,
    "extensions.webextensions.uuids": json.dumps({GUID: UUID}),
    "network.proxy.type": 1, "network.dns.disabled": True,
    "network.proxy.http": "127.0.0.1", "network.proxy.http_port": 9,
    "network.proxy.ssl": "127.0.0.1", "network.proxy.ssl_port": 9,
}
CHROME = """
const GUID = args[0], arg = args[1];
const {SessionStore} = ChromeUtils.importESModule("moz-src:///browser/components/sessionstore/SessionStore.sys.mjs");
const {ExtensionParent} = ChromeUtils.importESModule("resource://gre/modules/ExtensionParent.sys.mjs");
const {AddonManager} = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
const {setTimeout} = ChromeUtils.importESModule("resource://gre/modules/Timer.sys.mjs");
const sleep = ms => new Promise(r => setTimeout(r, ms));
const windows = [...Services.wm.getEnumerator("navigator:browser")].filter(w => !w.closed);
const saved = (w, key) => JSON.parse(SessionStore.getCustomWindowValue(w, `extension:${GUID}:${key}`) || "null");
"""


def build(folder, version=None):
    """An .xpi of the working tree, with another version if given"""
    xpi = Path(folder) / f"tint-{version or 'now'}.xpi"
    manifest = json.loads((TINT / "manifest.json").read_text())
    manifest["version"] = version or manifest["version"]
    with zipfile.ZipFile(xpi, "w") as z:
        z.writestr("manifest.json", json.dumps(manifest))
        for f in [*TINT.glob("*.js"), *TINT.glob("*.html"), *TINT.glob("*.css"), *TINT.glob("icons/*.png")]:
            z.write(f, f.relative_to(TINT))
    return str(xpi)


class Firefox:
    def __init__(self, folder):
        self.folder, self.failed = folder, []

    def start(self, restore):
        opts = Options()
        for arg in ("-headless", "-profile", self.folder):
            opts.add_argument(arg)
        for key, value in {**PREFS, "browser.startup.page": 3 if restore else 1}.items():
            opts.set_preference(key, value)
        env = {**os.environ, "MOZ_DISABLE_NONLOCAL_CONNECTIONS": "1"}   # TEST RUN
        self.drv = webdriver.Firefox(options=opts, service=Service(service_args=["--allow-system-access"], env=env))

    def chrome(self, code, arg=None):
        with self.drv.context(self.drv.CONTEXT_CHROME):
            out = self.drv.execute_async_script(
                "const args = arguments, done = args[args.length - 1]; (async () => {" + CHROME + code
                + "})().then(value => done({ value }), e => done({ error: `${e}\\n${e.stack}` }));", GUID, arg)
        if "error" in out:
            raise RuntimeError(out["error"])
        return out.get("value")

    def windows(self):
        """[painted, saved, automatic] of every window, sorted"""
        found = self.chrome("""return windows.map(w => [
            w.document.documentElement.style.getPropertyValue("--lwt-accent-color"), saved(w, "tintColor"), saved(w, "tintAutomatic")]);""")
        rgb = lambda css: "#" + "".join(f"{int(n):02x}" for n in re.findall(r"\d+", css)[:3])
        return sorted([rgb(css), color, automatic] for css, color, automatic in found)

    def set_up(self):
        """Three windows, one with a colour picked in Tint's own page"""
        self.drv.install_addon(build(self.folder), temporary=False)
        for _ in range(2):
            self.drv.switch_to.new_window("window")
        self.chrome("""windows[0].gBrowser.selectedTab = windows[0].gBrowser.addTab(arg,
            { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });""", f"moz-extension://{UUID}/popup.html")
        time.sleep(1.5)
        for handle in self.drv.window_handles:
            self.drv.switch_to.window(handle)
            if self.drv.current_url.startswith("moz-extension:"):
                break
        self.drv.find_element(By.CSS_SELECTOR, f'#quickColors [data-color="{PICKED}"]').click()
        self.drv.find_element(By.ID, "applyBtn").click()
        time.sleep(0.5)
        self.drv.close()
        self.drv.switch_to.window(self.drv.window_handles[0])
        self.want = self.windows()
        kinds = [automatic for *_, automatic in self.want]
        if len(self.want) != 3 or kinds.count(False) != 1 or [PICKED, PICKED, False] not in self.want:
            raise RuntimeError(f"set-up went wrong: {self.want}")

    def popup(self, color, click=None):
        """Tint's popup page in the window of that colour, narrow as the popup is: [Selected, open sections]"""
        self.chrome("""const w = windows.find(w => saved(w, "tintColor") === arg[0]);
            const tab = w.gBrowser.selectedTab = w.gBrowser.addTab("about:blank",
                { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });
            tab.linkedBrowser.style.minWidth = tab.linkedBrowser.style.maxWidth = "380px";   // from 400 it is the tab view
            tab.linkedBrowser.fixupAndLoadURIString(arg[1],
                { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });""", [color, f"moz-extension://{UUID}/popup.html"])
        time.sleep(1)
        for handle in self.drv.window_handles:
            self.drv.switch_to.window(handle)
            if self.drv.current_url.startswith("moz-extension:"):
                break
        if click:
            self.drv.find_element(By.CSS_SELECTOR, click).click()
            time.sleep(0.5)
        shown = self.drv.execute_script("""return [document.getElementById("previewHex").textContent.toLowerCase(),
            [...document.querySelectorAll("details[open]")].map(d => d.id)];""")
        self.drv.close()
        self.drv.switch_to.window(self.drv.window_handles[0])
        return shown

    def expect(self, step, actual, expected):
        print(("ok    " if actual == expected else "FAIL  ") + step, flush=True)
        if actual != expected:
            self.failed.append(f"{step}: expected {expected}, got {actual}")

    def check(self, step):
        end = time.time() + 6
        while (now := self.windows()) != self.want and time.time() < end:
            time.sleep(0.2)
        self.expect(step, now, self.want)
        self.chrome("""
            const button = ExtensionParent.apiManager.global.browserActionFor(WebExtensionPolicy.getByID(GUID).extension);
            const popup = w => w.document.querySelector("browser[webextension-view-type=popup]");
            for (const w of windows) {
                for (let i = 0; i < 100 && !popup(w); i++) {   // a window opens a popup only when it is in front
                    if (Services.focus.activeWindow !== w) w.focus();
                    else if (i % 20 === 5) await button.openPopup(w, false);
                    await sleep(50);
                }
                if (!popup(w)) throw new Error("the popup did not open");
                await sleep(500);
                for (let i = 0; i < 40 && !saved(w, "popupState"); i++) await sleep(50);   // the last step of its start
                if (!saved(w, "popupState")) throw new Error("the popup did not start");
                for (const panel of w.document.querySelectorAll("panel")) if (panel.state === "open") panel.hidePopup();
            }""")
        now = self.windows()
        self.expect(f"{step}, popup opened", now, self.want)
        self.want = now   # so that one fault does not fail the steps after it

    def restarts(self):
        self.start(restore=True)
        self.set_up()
        state = self.popup(PICKED, click="#customSection summary")
        self.drv.quit()
        self.start(restore=True)
        self.check("Firefox restarted, windows brought back")
        self.expect("... and the popup is as it was left", self.popup(PICKED), state)
        self.drv.quit()
        self.start(restore=False)
        time.sleep(1.5)   # the new window gets a colour of its own first
        [[_, new, _]] = self.windows()
        self.expect("a new window's popup knows nothing of older windows", self.popup(new), [new, ["harmonySection"]])
        self.chrome("SessionStore.restoreLastSession();")
        self.check("Firefox restarted, Restore Previous Session")

    def live(self):
        self.start(restore=False)
        self.set_up()
        self.chrome("const tint = await AddonManager.getAddonByID(GUID); await tint.disable(); await tint.enable();")
        self.check("Tint switched off and on")
        self.chrome("""const { ExtensionPermissions } = ChromeUtils.importESModule("resource://gre/modules/ExtensionPermissions.sys.mjs");
            await ExtensionPermissions.add(GUID, { permissions: ["internal:privateBrowsingAllowed"], origins: [] });
            await (await AddonManager.getAddonByID(GUID)).reload();""")
        self.check("Tint allowed in private windows")
        self.drv.install_addon(build(self.folder, "99.0"), temporary=False)
        self.check("Tint updated")
        # Without this, Firefox quits when one of its processes dies in a test run
        pids = self.chrome("""Services.env.set("MOZ_CRASHREPORTER_SHUTDOWN", "");
            return (await ChromeUtils.requestProcInfo()).children.filter(p => p.type === "extension").map(p => p.pid);""")
        for pid in pids:
            os.kill(pid, signal.SIGKILL)
        time.sleep(1.5)
        self.check("Tint's process killed")


def run(name):
    with tempfile.TemporaryDirectory(prefix="tint-test-", ignore_cleanup_errors=True) as folder:
        firefox = Firefox(folder)
        try:
            getattr(firefox, name)()
        except Exception as error:
            firefox.failed.append(f"{name} stopped: {type(error).__name__}: {error}")
        finally:
            firefox.drv.quit()
        return firefox.failed


with ThreadPoolExecutor() as pool:
    failed = [line for lines in pool.map(run, ("restarts", "live")) for line in lines]
if failed:
    sys.exit("FAIL\n" + "\n".join(failed))
print("PASS: every window kept its colour, and its popup")
