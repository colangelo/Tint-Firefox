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
        let color, textColor = '#111';

        // The window gives back the theme it had, or that theme counts as in use for good
        this.freeTheme(windowId);
        
        if (customColor) {
            color = customColor;
            textColor = ColorUtils.getAccessibleTextColor(color);
            this.customColors.set(windowId, { color, textColor });
        } else {
            const theme = automaticTheme ?? this.getNextTheme();
            color = theme.color;
            theme.usage++;
            theme.lastUsed = Date.now();
            this.windowThemes.set(windowId, theme);
        }

        await paintWindow(windowId, color, textColor);

        // Persist color for this window across restarts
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

function paintWindow(windowId, color, textColor) {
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

// Message handler for color picker (popup and full-page color picker)
browser.runtime.onMessage.addListener(async (message, sender) => {
    if (message.action === 'setWindowColor') {
        await themeManager.applyTheme(message.windowId, message.color);
    } else if (message.action === 'resetWindowColor') {
        // Clear any custom color and persisted color
        themeManager.customColors.delete(message.windowId);
        await browser.sessions.removeWindowValue(message.windowId, 'tintColor');
        await themeManager.applyTheme(message.windowId);
        // Return the newly assigned color
        const theme = themeManager.windowThemes.get(message.windowId);
        return { color: theme?.color };
    } else if (message.action === 'getWindowColor') {
        // Return current color for the window
        const custom = themeManager.customColors.get(message.windowId);
        if (custom) {
            return { color: custom.color, isCustom: true };
        }
        let theme = themeManager.windowThemes.get(message.windowId);
        if (!theme) {
            // Window not initialized yet, apply theme now
            await themeManager.applyTheme(message.windowId);
            theme = themeManager.windowThemes.get(message.windowId);
        }
        return { color: theme?.color, isCustom: false };
    }
});

// Window event handlers
browser.windows.onCreated.addListener(async window => {
    // A reopened window, or one from "Restore Previous Session", comes back with its saved colour
    if (!await themeManager.restoreTheme(window.id)) {
        await themeManager.applyTheme(window.id);
    }
});

browser.windows.onRemoved.addListener(windowId => {
    themeManager.freeTheme(windowId);
});

// Sleep/wake theme restoration — reapply all themes after macOS discards GPU context
async function reapplyAllThemes() {
    const windows = await browser.windows.getAll();
    for (const window of windows) {
        // Check in-memory custom colors first
        const custom = themeManager.customColors.get(window.id);
        if (custom) {
            await paintWindow(window.id, custom.color, custom.textColor);
            await new Promise(r => setTimeout(r, 200));
            continue;
        }

        // Check in-memory tracked themes
        const tracked = themeManager.windowThemes.get(window.id);
        if (tracked) {
            await paintWindow(window.id, tracked.color, ColorUtils.getAccessibleTextColor(tracked.color));
            await new Promise(r => setTimeout(r, 200));
            continue;
        }

        // Fall back to session storage
        if (await themeManager.restoreTheme(window.id)) {
            await new Promise(r => setTimeout(r, 200));
        }
    }
}

// Startup handlers
async function initializeAllWindows() {
    const windows = await browser.windows.getAll();
    // Saved colours first, so that a window without one does not get a colour another window is about to take back
    const restored = await Promise.all(windows.map(window => themeManager.restoreTheme(window.id)));
    await Promise.all(windows.filter((_, i) => !restored[i]).map(window => themeManager.applyTheme(window.id)));
}

browser.runtime.onStartup.addListener(initializeAllWindows);
browser.runtime.onInstalled.addListener(initializeAllWindows);

// Sleep/wake handler — reapply themes after macOS discards GPU context
browser.idle.onStateChanged.addListener((state) => {
    if (state === 'active') {
        setTimeout(reapplyAllThemes, 2000);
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
    globalThemeTimer = setTimeout(reapplyAllThemes, 300);
});
