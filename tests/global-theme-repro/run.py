#!/usr/bin/env -S uv run -q --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["selenium>=4.20"]
# ///
"""Regression check: a global theme.update/reset from another extension
(Dark Reader's "Change browser theme") must not leave Tint windows uncoloured.

Loads Tint + fake-darkreader into a throwaway headless Firefox profile and
asserts every window's frame is a Tint colour, not Dark Reader's #111111.
Exit 0 = pass, 1 = the bug reproduces."""
import json, sys, time, urllib.parse
from pathlib import Path
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
import warnings; warnings.simplefilter("ignore", DeprecationWarning)  # install_addon(temporary=) has no replacement yet

HERE = Path(__file__).resolve().parent
TINT = HERE.parent.parent

opts = Options()
if "--headed" not in sys.argv:
    opts.add_argument("-headless")
drv = webdriver.Firefox(options=opts)
try:
    drv.install_addon(str(TINT), temporary=True)
    drv.install_addon(str(HERE / "fake-darkreader"), temporary=True)
    deadline, result = time.time() + 40, None
    while time.time() < deadline and result is None:
        for h in drv.window_handles:
            drv.switch_to.window(h)
            url = drv.current_url
            if url.startswith("moz-extension://") and "result.html#" in url:
                result = json.loads(urllib.parse.unquote(url.split("#", 1)[1]))
                break
        time.sleep(1)
finally:
    drv.quit()

if result is None:
    sys.exit("no result: helper did not report within 40s")
print(json.dumps(result, indent=2))
bad = [(phase, wid, c) for phase in ("afterUpdate", "afterReset")
       for wid, c in result[phase].items()
       if c is None or c.lower() == "#111111" or c != result["before"].get(wid)]
if bad:
    print("FAIL: windows lost their Tint colour:", bad)
    sys.exit(1)
print("PASS: every window kept its Tint colour")
