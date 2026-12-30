#!/usr/bin/env -S uv run -q --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["selenium>=4.20"]
# ///
"""Regression check of the popup: in Custom Color a hex code can be typed key by key, and only 3 or 6 digits count; the
tab view works on the window it is in, also after it was moved to another one.

Opens Tint's popup page in a tab of a throwaway headless Firefox profile. Exit 0 = pass, 1 = a check failed."""
import json, os, sys, time, warnings
from pathlib import Path
os.environ["SE_AVOID_STATS"] = "true"
from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service
from selenium.webdriver.support.wait import WebDriverWait
warnings.simplefilter("ignore", DeprecationWarning)   # install_addon(temporary=) has no replacement yet

TINT = Path(__file__).resolve().parents[2]
GUID = json.loads((TINT / "manifest.json").read_text())["browser_specific_settings"]["gecko"]["id"]
UUID = "6d1c2a52-6f7e-4d3e-9a51-7b1d2f3c4e5a"   # fixed, so the popup's address is known

opts = Options()
opts.add_argument("-headless")
opts.set_preference("extensions.webextensions.uuids", json.dumps({GUID: UUID}))
# chrome context, because WebDriver may not navigate to moz-extension:// itself
drv = webdriver.Firefox(options=opts, service=Service(service_args=["--allow-system-access"]))
failed = []


def expect(what, actual, expected):
    print("ok   " if actual == expected else "FAIL ", what)
    if actual != expected:
        failed.append(f"{what}: expected {expected}, got {actual}")


def shown():
    """What the popup shows: [Custom Color field, colour picker, Selected]"""
    return [drv.find_element(By.ID, "colorValue").get_property("value"),
            drv.find_element(By.ID, "colorPicker").get_property("value"),
            drv.find_element(By.ID, "previewHex").get_property("textContent").lower()]


def type_code(code):
    field = drv.find_element(By.ID, "colorValue")
    drv.execute_script("arguments[0].select()", field)
    for key in code:
        field.send_keys(key)


def window_colour(window_id=None):
    """Painted colour of a window; none given = the one the page is in"""
    return drv.execute_async_script("""const [id, done] = arguments;
        browser.windows.getCurrent().then(w => browser.theme.getCurrent(id ?? w.id)).then(t => done(t.colors.frame));""", window_id)


try:
    drv.install_addon(str(TINT), temporary=True)
    with drv.context(drv.CONTEXT_CHROME):
        drv.execute_script("""gBrowser.selectedTab = gBrowser.addTab(arguments[0],
            { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });""", f"moz-extension://{UUID}/popup.html")
    WebDriverWait(drv, 10).until(lambda d: len(d.window_handles) > 1)
    drv.switch_to.window(drv.window_handles[-1])
    WebDriverWait(drv, 10).until(lambda d: d.find_elements(By.CSS_SELECTOR, "#harmonyColors > *"))   # the last step of its start

    type_code("#12a45F")
    expect("a typed code with 6 digits is selected", shown(), ["#12a45F", "#12a45f", "#12a45f"])
    drv.find_element(By.ID, "applyBtn").click()
    time.sleep(0.5)
    expect("Apply colours the window", window_colour(), "#12a45f")

    type_code("#1b3")
    expect("a typed code with 3 digits is selected", shown(), ["#1b3", "#11bb33", "#11bb33"])
    drv.find_element(By.ID, "colorValue").send_keys("4")
    expect("a code with 4 digits is not", shown(), ["#1b34", "#11bb33", "#11bb33"])
    drv.find_element(By.ID, "colorValue").send_keys("5")
    expect("nor one with 5 digits", shown(), ["#1b345", "#11bb33", "#11bb33"])

    drv.find_element(By.CSS_SELECTOR, '#quickColors [data-color="#6699cc"]').click()
    expect("a click on a colour fills the field", shown(), ["#6699cc", "#6699cc", "#6699cc"])

    old = drv.execute_async_script("const done = arguments[0]; browser.windows.getCurrent().then(w => done(w.id));")
    before = window_colour()
    with drv.context(drv.CONTEXT_CHROME):
        drv.execute_script("gBrowser.replaceTabWithWindow(gBrowser.selectedTab);")
    time.sleep(1.5)
    current = lambda: drv.find_element(By.ID, "currentHex").get_property("textContent").lower()
    expect("a tab view moved to a new window shows that window's colour", [current(), current() != before], [window_colour(), True])
    drv.find_element(By.CSS_SELECTOR, '#quickColors [data-color="#3498db"]').click()
    drv.find_element(By.ID, "applyBtn").click()
    time.sleep(0.5)
    expect("Apply colours the new window and not the old one", [window_colour(), window_colour(old)], ["#3498db", before])
    drv.find_element(By.ID, "randomBtn").click()
    time.sleep(0.5)
    expect("Random gives it another colour and shows it", [current(), current() != "#3498db"], [window_colour(), True])
finally:
    drv.quit()
if failed:
    sys.exit("FAIL\n" + "\n".join(failed))
print("PASS: hex codes can be typed, and the tab view works on the window it is in")
