// Enhanced background.js with color picker functionality
const DEFAULT_THEMES = [
    // Original 7 colors (maintained for compatibility)
    '#ec5f67', '#f99157', '#fac863', '#99c794',
    '#5fb3b3', '#6699cc', '#c594c5',
    
    // Expanded palette - 25 additional colors for 32 total (maximum window differentiation)
    // Vibrant reds and pinks (4)
    '#ff4757', '#ff6b9d', '#e55039', '#ff7675',
    
    // Oranges and corals (3)  
    '#ffa502', '#ff7f50', '#feca57',
    
    // Yellows and golds (3)
    '#ffdd59', '#f1c40f', '#fffa65',
    
    // Greens - vibrant to pastel (6)
    '#32ff7e', '#2ed573', '#20bf6b', '#81ecec',
    '#00b894', '#26de81',
    
    // Blues and cyans (5)
    '#70a1ff', '#0abde3', '#74b9ff', '#00cec9',
    '#0984e3',
    
    // Purples and magentas (4)
    '#a55eea', '#8c7ae6', '#fd79a8', '#e84393'
];

// Marks what this run of Tint saved. A saved value with another mark was put back by Firefox from an earlier session.
const RUN = Math.random();

class ThemeManager {
    constructor() {
        this.themes = DEFAULT_THEMES.map(color => ({
            color,
            usage: 0,
            lastUsed: Math.random()
        }));
        this.windowThemes = new Map();
        this.customColors = new Map();
    }

    getNextTheme() {
        let selected = this.themes[0];
        let minUsage = selected.usage;
        
        for (const theme of this.themes) {
            if (theme.usage < minUsage || 
                (theme.usage === minUsage && theme.lastUsed < selected.lastUsed)) {
                selected = theme;
                minUsage = theme.usage;
            }
        }
        return selected;
    }

    // customColor: a colour the user picked. automaticTheme: the theme to give an automatic window back; none = the next one
    async applyTheme(windowId, customColor = null, automaticTheme = null) {
        let color;

        // The window gives back the theme it had, or that theme counts as in use for good
        this.freeTheme(windowId);
        
        if (customColor) {
            color = customColor;
            this.customColors.set(windowId, color);
        } else {
            const theme = automaticTheme ?? this.getNextTheme();
            color = theme.color;
            theme.usage++;
            theme.lastUsed = Date.now();
            this.windowThemes.set(windowId, theme);
        }

        try {
            await paintWindow(windowId, color);
        } catch (error) {
            // The window has been closed meanwhile: nothing else would give its theme back
            this.freeTheme(windowId);
            throw error;
        }

        // Persist color for this window across restarts. The mark goes first: restoreReusedWindow must never
        // take a value that is being saved right now for an old one
        await browser.sessions.setWindowValue(windowId, 'tintRun', RUN);
        await browser.sessions.setWindowValue(windowId, 'tintColor', color);
        await browser.sessions.setWindowValue(windowId, 'tintAutomatic', !customColor);
    }

    // Give a window its saved colour back, as automatic or picked, whichever it was. False if it has none.
    async restoreTheme(windowId) {
        const color = await browser.sessions.getWindowValue(windowId, 'tintColor');
        if (!color) return false;
        // Up to 5.3.1 only the colour was saved: those count as picked, which never changes a colour someone chose
        const automatic = await browser.sessions.getWindowValue(windowId, 'tintAutomatic');
        const theme = automatic ? this.themes.find(t => t.color === color) : null;
        await this.applyTheme(windowId, theme ? null : color, theme);
        return true;
    }

    // Restore Previous Session puts its first window into the one already open. Firefox then swaps the saved values
    // without a windows.onCreated, so the window would keep the colour it got at the start.
    async restoreReusedWindow(windowId) {
        const run = await browser.sessions.getWindowValue(windowId, 'tintRun');
        if (run === RUN) return;
        const picked = this.customColors.get(windowId);
        if (picked) {
            await this.applyTheme(windowId, picked);   // picked in this session: it wins, and is saved again
        } else {
            await this.restoreTheme(windowId);
        }
    }

    // The colour Tint gave this window, picked or automatic; undefined if it gave none yet
    colourOf(windowId) {
        return this.customColors.get(windowId) ?? this.windowThemes.get(windowId)?.color;
    }

    freeTheme(windowId) {
        const theme = this.windowThemes.get(windowId);
        if (theme) {
            theme.usage--;
            this.windowThemes.delete(windowId);
        }
        this.customColors.delete(windowId);
    }
}

// Initialize theme manager
const themeManager = new ThemeManager();

function paintWindow(windowId, color) {
    const textColor = ColorUtils.getAccessibleTextColor(color);
    return browser.theme.update(windowId, {
        colors: {
            frame: color,
            tab_background_text: textColor,
            toolbar: color,
            toolbar_text: textColor
            // No toolbar_field properties: keep the address bar default
        },
        properties: {
            color_scheme: "system"  // Keep popup following system dark/light preference
        }
    });
}

// Give a window its saved colour, or the next automatic one if it has none. Once, also when a new window and Tint's own
// tab that was just moved into it ask at the same time
const colouring = new Map();   // windowId -> promise
function colourWindow(windowId) {
    if (!colouring.has(windowId)) {
        colouring.set(windowId, themeManager.restoreTheme(windowId)
            .then(restored => restored || themeManager.applyTheme(windowId))
            .finally(() => colouring.delete(windowId)));
    }
    return colouring.get(windowId);
}

// Message handler for color picker (popup and full-page color picker)
browser.runtime.onMessage.addListener(async (message, sender) => {
    await started;
    if (message.action === 'setWindowColor') {
        await themeManager.applyTheme(message.windowId, message.color);
    } else if (message.action === 'resetWindowColor') {
        await themeManager.applyTheme(message.windowId);
        // Return the newly assigned color
        return { color: themeManager.colourOf(message.windowId) };
    } else if (message.action === 'getWindowColor') {
        if (!themeManager.colourOf(message.windowId)) {
            // Not coloured yet. An error must not keep the popup from opening
            await colourWindow(message.windowId).catch(console.error);
        }
        return {
            color: themeManager.colourOf(message.windowId),
            isCustom: themeManager.customColors.has(message.windowId)
        };
    }
});

// Window event handlers
browser.windows.onCreated.addListener(async window => {
    await started;
    if (themeManager.colourOf(window.id)) {
        // The start has coloured it. Its saved values can have come in after that
        await themeManager.restoreReusedWindow(window.id);
    } else {
        // A reopened window, or one from "Restore Previous Session", comes back with its saved colour
        await colourWindow(window.id);
    }
});

// A restored session shows up in an open window as a new tab, or as a new address in the tab that was there.
// One look per window and 100 ms, however many tabs come back.
const windowsToCheck = new Set();
function checkReusedWindow(windowId) {
    if (windowsToCheck.has(windowId)) return;
    windowsToCheck.add(windowId);
    setTimeout(async () => {
        await started;
        windowsToCheck.delete(windowId);
        themeManager.restoreReusedWindow(windowId).catch(() => {});   // the window can be closed by now
    }, 100);
}
browser.tabs.onCreated.addListener(tab => checkReusedWindow(tab.windowId));
// status and not url: a changed address is told only to add-ons with the tabs permission
browser.tabs.onUpdated.addListener((tabId, change, tab) => checkReusedWindow(tab.windowId), { properties: ['status'] });

browser.windows.onRemoved.addListener(windowId => {
    themeManager.freeTheme(windowId);
});

// Paint all windows again, after Firefox or macOS dropped their colours. pause: ms to wait after each window
async function reapplyAllThemes(pause = 0) {
    await started;
    for (const { id } of await browser.windows.getAll()) {
        const color = themeManager.colourOf(id);
        try {
            if (color) {
                await paintWindow(id, color);
            } else {
                await themeManager.restoreTheme(id);
            }
        } catch {
            continue;   // closed since the list was made; the windows after it still need their colour
        }
        if (pause) await new Promise(r => setTimeout(r, pause));
    }
}

// The start: runs once each time this script loads. Firefox sends no onStartup or onInstalled when Tint is switched on
// again, allowed in private windows, or started again after a crash.
// Everything that can arrive meanwhile waits for `started`. It never fails: one window's error, or a failed start, must
// not keep the other windows or the popup from working.
async function initializeAllWindows() {
    const windows = await browser.windows.getAll();
    // Saved colours first, so that a window without one does not get a colour another window is about to take back
    const restored = await Promise.allSettled(windows.map(window => themeManager.restoreTheme(window.id)));
    // Only a window that surely has no saved colour gets a new one, which is saved
    await Promise.allSettled(windows.filter((_, i) => restored[i].value === false)
        .map(window => themeManager.applyTheme(window.id)));
}
const started = initializeAllWindows().catch(console.error);

// Sleep/wake handler — reapply themes after macOS discards GPU context
browser.idle.onStateChanged.addListener((state) => {
    if (state === 'active') {
        setTimeout(() => reapplyAllThemes(200), 2000);
    }
});

// Another extension's GLOBAL theme.update/reset (e.g. Dark Reader's "Change browser
// theme", re-sent on every dark/light switch) makes Firefox drop every per-window
// theme. A global change arrives here without a windowId; our own per-window
// updates carry one, so they never retrigger this.
let globalThemeTimer = null;
browser.theme.onUpdated.addListener(({ windowId }) => {
    if (windowId) return;
    clearTimeout(globalThemeTimer);
    // No pause: every window has the other theme until its turn
    globalThemeTimer = setTimeout(() => reapplyAllThemes(), 300);
});

// Up to 5.3.4 the popup kept its state in storage.local under window ids, which Firefox gives out again after a restart:
// nobody can tell any more which window an entry belongs to
browser.runtime.onInstalled.addListener(() => browser.storage.local.clear());
