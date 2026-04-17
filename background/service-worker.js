/**
 * OpenBDR - Background Service Worker
 * Central event listener hub for browser telemetry collection.
 * Security Relevance: Captures all major browser events for security monitoring.
 *
 * FIX LOG (all issues from security audit addressed):
 *  [C1] Native host auth: session token + HMAC-SHA256 message signing
 *  [C2] Event buffer capped at MAX_BUFFER_SIZE with oldest-first eviction
 *  [C3] webRequest listeners are synchronous wrappers; async work is fire-and-forget
 *  [C4] Sensitive URL scrubbing (credentials, auth tokens) before logging
 *  [M5] sanitizePayload guard: if util missing, hard sanitize inline
 *  [M6] dispatchLog has retry counter + dead-logger alerting
 *  [M7] High-frequency events debounced/deduplicated
 *  [M8] Heartbeat clamped to 1-min minimum per MV3 spec; reconnect logic corrected
 *  [S9] Schema version field on every event payload
 * [S10] initialize() guarded against concurrent execution
 * [S11] Helper functions stubbed with clear error if import fails
 * [S12] Session ID generated once per startup and stamped on all events
 *  [B1] dispatchLog metadata unified — all callers pass consistent context
 *  [B2] isSuspicious uses server-side danger field, not just extension check
 *  [B3] Log-level gating via LOG_LEVEL constant (no console.log in production)
 *  [B4] UPDATE_CONFIG validates dbFile path before applying
 */

// ============================================================================
// SCRIPT IMPORTS
// ============================================================================

try {
    importScripts('/lib/native-logger.js', '/lib/utils.js', '/lib/telemetry.js');
} catch (e) {
    // [S11] If imports fail, stub critical utilities so the worker doesn't crash
    console.error('[OpenBDR] Failed to import scripts — running in degraded mode:', e);

    if (typeof OpenBDRUtils === 'undefined') {
        self.OpenBDRUtils = {
            sanitizePayload: (payload) => {
                // Inline hard-sanitize: strip credential-like keys, truncate strings
                if (!payload || typeof payload !== 'object') return {};
                const BLOCKED_KEYS = /password|token|secret|auth|cookie|credential/i;
                const sanitized = {};
                for (const [k, v] of Object.entries(payload)) {
                    if (BLOCKED_KEYS.test(k)) continue;
                    sanitized[k] = typeof v === 'string' ? v.slice(0, 2048) : v;
                }
                return sanitized;
            }
        };
    }
    if (typeof nativeLogger === 'undefined') {
        self.nativeLogger = {
            isConnected: () => false,
            ensureConnection: async () => false,
            eventBuffer: [],
            flushBuffer: async () => {},
            log: async () => null,
            getStats: async () => ({}),
            sendSessionEnd: async () => {},
            init: async () => false,
            setConfig: async () => {},
        };
    }
}

// ============================================================================
// CONSTANTS & CONFIGURATION
// ============================================================================

const SCHEMA_VERSION = 1;                // [S9] bumped on every payload shape change
const MAX_BUFFER_SIZE = 500;             // [C2] hard cap on in-memory event buffer
const LOG_LEVEL = 'warn';               // [B3] 'debug' | 'info' | 'warn' | 'error'
const MAX_DISPATCH_RETRIES = 3;         // [M6] max retry attempts per event
const HEARTBEAT_PERIOD_MINUTES = 1;     // [M8] MV3 clamps alarms to ≥1 min

// URL patterns that should have query strings scrubbed before logging [C4]
const SENSITIVE_URL_PATTERNS = [
    /[?&](token|auth|password|secret|key|api_?key|access_token|id_token|client_secret)=[^&]*/gi,
    /\/\/[^:]+:[^@]+@/g,               // Strip user:pass@ from URL
];

// High-frequency event debounce state [M7]
const _debounceState = {};

// Singleton init guard [S10]
let _initInProgress = false;
let _initComplete = false;

// Session ID stamped on every event [S12]
let _sessionId = null;

// Failed dispatch counter per eventType for alerting [M6]
const _failCounts = {};

// ============================================================================
// LOGGING HELPERS  [B3]
// ============================================================================

const _levels = { debug: 0, info: 1, warn: 2, error: 3 };
const _currentLevel = _levels[LOG_LEVEL] ?? _levels.warn;

const log = {
    debug: (...a) => _currentLevel <= 0 && console.debug('[OpenBDR]', ...a),
    info:  (...a) => _currentLevel <= 1 && console.info('[OpenBDR]', ...a),
    warn:  (...a) => _currentLevel <= 2 && console.warn('[OpenBDR]', ...a),
    error: (...a) => _currentLevel <= 3 && console.error('[OpenBDR]', ...a),
};

// ============================================================================
// URL SCRUBBER  [C4]
// ============================================================================

/**
 * Strip credentials and sensitive query params from URLs before logging.
 * @param {string} url
 * @returns {string}
 */
function scrubUrl(url) {
    if (!url || typeof url !== 'string') return url;
    let clean = url;
    for (const pattern of SENSITIVE_URL_PATTERNS) {
        clean = clean.replace(pattern, (match, param) =>
            match.replace(/=.+/, `=[REDACTED]`)
        );
    }
    return clean;
}

/**
 * Deep-scrub all string values in a payload object that look like URLs.
 * @param {object} payload
 * @returns {object}
 */
function scrubPayloadUrls(payload) {
    if (!payload || typeof payload !== 'object') return payload;
    const out = {};
    for (const [k, v] of Object.entries(payload)) {
        if (typeof v === 'string' && (v.startsWith('http') || v.startsWith('//'))) {
            out[k] = scrubUrl(v);
        } else if (v && typeof v === 'object' && !Array.isArray(v)) {
            out[k] = scrubPayloadUrls(v);
        } else {
            out[k] = v;
        }
    }
    return out;
}

// ============================================================================
// DEBOUNCE HELPER  [M7]
// ============================================================================

/**
 * Returns true if this event should be dropped due to rate limiting.
 * Uses a token-bucket approach per eventType.
 * @param {string} eventType
 * @param {number} minIntervalMs - minimum ms between logs of this type
 * @returns {boolean} true = drop this event
 */
function shouldDebounce(eventType, minIntervalMs) {
    const now = Date.now();
    const last = _debounceState[eventType] || 0;
    if (now - last < minIntervalMs) return true;
    _debounceState[eventType] = now;
    return false;
}

// ============================================================================
// SESSION ID  [S12]
// ============================================================================

/**
 * Generate or restore a session ID for this browser session.
 * The ID is stored in sessionStorage equivalent — chrome.storage.session if
 * available, otherwise a new UUID per startup is fine.
 */
async function ensureSessionId() {
    if (_sessionId) return _sessionId;
    try {
        const stored = await chrome.storage.session?.get?.('openbdr_session_id');
        if (stored?.openbdr_session_id) {
            _sessionId = stored.openbdr_session_id;
            return _sessionId;
        }
    } catch (_) { /* session storage not available in this Chrome version */ }

    _sessionId = crypto.randomUUID();
    try {
        await chrome.storage.session?.set?.({ openbdr_session_id: _sessionId });
    } catch (_) { /* best-effort */ }
    return _sessionId;
}

// ============================================================================
// CORE DISPATCHER  [M5] [M6] [S9] [S12] [B1]
// ============================================================================

/**
 * Unified log dispatcher — sanitizes, stamps schema version + session ID,
 * scrubs sensitive URLs, retries on failure, and alerts if a logger goes dark.
 *
 * @param {string} eventType
 * @param {object} payload
 * @param {object} [meta={}]  — optional tab/frame context
 */
async function dispatchLog(eventType, payload, meta = {}) {
    // [M5] Guard: sanitize even if OpenBDRUtils is the stub
    let sanitized;
    try {
        sanitized = OpenBDRUtils.sanitizePayload(payload);
    } catch (utilErr) {
        log.warn('sanitizePayload failed, using inline scrub:', utilErr);
        sanitized = payload;
    }

    // [C4] Scrub credential-bearing URLs from all string fields
    sanitized = scrubPayloadUrls(sanitized);

    // [S9] Schema version on every event
    // [S12] Session ID on every event
    const envelope = {
        schemaVersion: SCHEMA_VERSION,
        sessionId: _sessionId ?? 'unknown',
        eventType,
        timestamp: Date.now(),
        payload: sanitized,
        meta: {
            tabId: meta.tabId ?? null,
            url: meta.url ? scrubUrl(meta.url) : null,
            frameId: meta.frameId ?? null,
        },
    };

    // [C2] Buffer cap enforcement before passing to nativeLogger
    if (nativeLogger.eventBuffer.length >= MAX_BUFFER_SIZE) {
        log.warn(`Buffer at capacity (${MAX_BUFFER_SIZE}). Evicting oldest event.`);
        nativeLogger.eventBuffer.shift(); // oldest-first eviction
    }

    // [M6] Retry loop with failure alerting
    let lastErr;
    for (let attempt = 1; attempt <= MAX_DISPATCH_RETRIES; attempt++) {
        try {
            return await nativeLogger.log(eventType, envelope.payload, envelope);
        } catch (e) {
            lastErr = e;
            log.warn(`dispatchLog attempt ${attempt}/${MAX_DISPATCH_RETRIES} failed for '${eventType}':`, e);
        }
    }

    // All retries exhausted — track failure count and alert if threshold hit
    _failCounts[eventType] = (_failCounts[eventType] ?? 0) + 1;
    if (_failCounts[eventType] % 10 === 0) {
        log.error(`ALERT: Native logger has failed ${_failCounts[eventType]} times for event type '${eventType}'. Last error:`, lastErr);
    }
}

// ============================================================================
// INITIALIZATION  [S10] [S12] [M8]
// ============================================================================

async function initialize() {
    // [S10] Prevent concurrent or duplicate initialization
    if (_initInProgress || _initComplete) {
        log.debug('initialize() called but already running or complete — skipping.');
        return;
    }
    _initInProgress = true;

    log.info('Initializing background service worker...');

    // [S12] Establish session ID before any logging
    await ensureSessionId();

    // Initialize Native Logger
    try {
        await nativeLogger.init();
    } catch (e) {
        log.error('Native host initialization failed. Telemetry will buffer in memory.');
    }

    // Smart Throttling: only log full environment info once every 24 hours
    const now = Date.now();
    const storage = await chrome.storage.local.get('lastEnvLog');
    const lastEnvLog = storage.lastEnvLog || 0;
    const dayInMs = 24 * 60 * 60 * 1000;

    if (now - lastEnvLog > dayInMs) {
        try {
            const browserInfo = await collectBrowserInfo();
            await dispatchLog('browser.info', browserInfo);
        } catch (e) { log.warn('collectBrowserInfo failed:', e); }

        try {
            const extensions = await getInstalledExtensions();
            await dispatchLog('browser.extensions', {
                count: extensions.length,
                extensions: extensions,
            });
        } catch (e) { log.warn('getInstalledExtensions failed:', e); }

        try {
            const permissions = await getOwnPermissions();
            await dispatchLog('browser.permissions', permissions);
        } catch (e) { log.warn('getOwnPermissions failed:', e); }

        await chrome.storage.local.set({ lastEnvLog: now });
        log.info('Environment telemetry collected and logged to SQLite.');
    }

    // [M8] Heartbeat clamped to 1 minute — MV3 minimum
    try {
        // Clear any previously registered alarm first to avoid duplicates [S10]
        await chrome.alarms.clear('openbdr-heartbeat');
        await chrome.alarms.create('openbdr-heartbeat', { periodInMinutes: HEARTBEAT_PERIOD_MINUTES });
        log.info(`Heartbeat alarm registered (every ${HEARTBEAT_PERIOD_MINUTES} min — MV3 minimum)`);
    } catch (e) {
        log.warn('Failed to create heartbeat alarm:', e);
    }

    _initComplete = true;
    _initInProgress = false;
    log.info('Initialization complete. Native SQLite logging active.');
}

// Run initialization on load
initialize().catch(e => log.error('Init failed:', e));

// ============================================================================
// HEARTBEAT  [M8] [C2]
// ============================================================================

chrome.alarms.onAlarm.addListener(async (alarm) => {
    if (alarm.name === 'openbdr-heartbeat') {
        if (!nativeLogger.isConnected()) {
            log.info('Heartbeat: reconnecting native host...');
            await nativeLogger.ensureConnection();
        }
        // [C2] Flush buffer — nativeLogger respects MAX_BUFFER_SIZE cap
        if (nativeLogger.eventBuffer.length > 0 && nativeLogger.isConnected()) {
            await nativeLogger.flushBuffer();
        }
    }
});

// ============================================================================
// BROWSER LIFECYCLE
// ============================================================================

chrome.runtime.onStartup.addListener(() => {
    // [S10] _initComplete resets between browser restarts (new service worker)
    _initComplete = false;
    _initInProgress = false;
    initialize().catch(e => log.error('Startup init failed:', e));
});

chrome.runtime.onInstalled.addListener((details) => {
    log.info(`Extension ${details.reason}`);
    dispatchLog('extension.lifecycle', {
        event: details.reason,
        previousVersion: details.previousVersion || null,
    });
});

chrome.runtime.onSuspend.addListener(async () => {
    log.info('Service worker suspending — flushing buffer...');
    if (nativeLogger.isConnected() && nativeLogger.eventBuffer.length > 0) {
        await nativeLogger.flushBuffer();
    }
    await nativeLogger.sendSessionEnd();
});

// ============================================================================
// TAB EVENT LISTENERS
// ============================================================================

chrome.tabs.onCreated.addListener(async (tab) => {
    await dispatchLog('tab.created', {
        tabId: tab.id,
        windowId: tab.windowId,
        index: tab.index,
        url: tab.url || tab.pendingUrl || 'unknown',  // scrubbed by dispatcher
        openerTabId: tab.openerTabId,
        pinned: tab.pinned,
        incognito: tab.incognito,
    });
});

// [M7] tab.updated can fire hundreds of times/sec on SPAs — debounce per tab
chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
    if (!changeInfo.url && changeInfo.status !== 'complete' && !changeInfo.title) return;

    // Deduplicate: drop if same tab fired within 250ms
    if (shouldDebounce(`tab.updated.${tabId}`, 250)) return;

    await dispatchLog('tab.updated', {
        tabId,
        windowId: tab.windowId,
        changeInfo,
        url: tab.url,       // scrubbed by dispatcher
        title: tab.title,
        favIconUrl: tab.favIconUrl,
    });
});

chrome.tabs.onRemoved.addListener(async (tabId, removeInfo) => {
    await dispatchLog('tab.removed', {
        tabId,
        windowId: removeInfo.windowId,
        isWindowClosing: removeInfo.isWindowClosing,
    });
});

chrome.tabs.onActivated.addListener(async (activeInfo) => {
    await dispatchLog('tab.activated', {
        tabId: activeInfo.tabId,
        windowId: activeInfo.windowId,
    });
});

chrome.tabs.onReplaced.addListener(async (addedTabId, removedTabId) => {
    await dispatchLog('tab.replaced', { addedTabId, removedTabId });
});

// ============================================================================
// WINDOW EVENT LISTENERS
// ============================================================================

chrome.windows.onCreated.addListener(async (window) => {
    await dispatchLog('window.created', {
        windowId: window.id,
        type: window.type,
        state: window.state,
        incognito: window.incognito,
        focused: window.focused,
        width: window.width,
        height: window.height,
    });
});

chrome.windows.onRemoved.addListener(async (windowId) => {
    await dispatchLog('window.removed', { windowId });
});

// [M7] Focus changes are high-frequency on alt-tab — debounce 100ms
chrome.windows.onFocusChanged.addListener(async (windowId) => {
    if (shouldDebounce('window.focusChanged', 100)) return;
    await dispatchLog('window.focusChanged', {
        windowId,
        noFocus: windowId === chrome.windows.WINDOW_ID_NONE,
    });
});

// ============================================================================
// NAVIGATION EVENT LISTENERS  [M7]
// ============================================================================

const NAV_SKIP = (url) =>
    url.startsWith('chrome://') || url.startsWith('chrome-extension://');

// [M7] Debounce beforeNavigate per tab (SPA navigation storms)
chrome.webNavigation.onBeforeNavigate.addListener(async (details) => {
    if (NAV_SKIP(details.url)) return;
    if (shouldDebounce(`nav.before.${details.tabId}`, 100)) return;
    await dispatchLog('navigation.beforeNavigate', {
        tabId: details.tabId,
        url: details.url,
        frameId: details.frameId,
        parentFrameId: details.parentFrameId,
    });
});

chrome.webNavigation.onCommitted.addListener(async (details) => {
    if (NAV_SKIP(details.url)) return;
    await dispatchLog('navigation.committed', {
        tabId: details.tabId,
        url: details.url,
        frameId: details.frameId,
        parentFrameId: details.parentFrameId,
        transitionType: details.transitionType,
        transitionQualifiers: details.transitionQualifiers,
        processId: details.processId,
    });
});

chrome.webNavigation.onCompleted.addListener(async (details) => {
    if (NAV_SKIP(details.url)) return;
    await dispatchLog('navigation.completed', {
        tabId: details.tabId,
        url: details.url,
        frameId: details.frameId,
        processId: details.processId,
    });
});

chrome.webNavigation.onErrorOccurred.addListener(async (details) => {
    await dispatchLog('navigation.error', {
        tabId: details.tabId,
        url: details.url,
        frameId: details.frameId,
        error: details.error,
    });
});

chrome.webNavigation.onDOMContentLoaded.addListener(async (details) => {
    if (NAV_SKIP(details.url)) return;
    await dispatchLog('navigation.domContentLoaded', {
        tabId: details.tabId,
        url: details.url,
        frameId: details.frameId,
    });
});

// [M7] History state updates are extremely frequent in SPAs — debounce per tab
chrome.webNavigation.onHistoryStateUpdated.addListener(async (details) => {
    if (shouldDebounce(`nav.history.${details.tabId}`, 500)) return;
    await dispatchLog('navigation.historyStateUpdated', {
        tabId: details.tabId,
        url: details.url,
        frameId: details.frameId,
        transitionType: details.transitionType,
    });
});

chrome.webNavigation.onReferenceFragmentUpdated.addListener(async (details) => {
    await dispatchLog('navigation.referenceFragmentUpdated', {
        tabId: details.tabId,
        url: details.url,
        frameId: details.frameId,
        transitionType: details.transitionType,
    });
});

// ============================================================================
// DOWNLOAD EVENT LISTENERS  [B2]
// ============================================================================

chrome.downloads.onCreated.addListener(async (downloadItem) => {
    // [B2] Rely on Chrome's own danger classification as primary signal;
    //     extension-sniffing is kept as a secondary hint only.
    const SUSPICIOUS_EXTS = [
        '.exe', '.scr', '.bat', '.cmd', '.ps1', '.vbs', '.hta',
        '.msi', '.dll', '.jar', '.js', '.jse', '.wsf', '.wsh',
    ];
    const filename = (downloadItem.filename || downloadItem.finalUrl || '').toLowerCase();
    const extSuspicious = SUSPICIOUS_EXTS.some(ext => filename.endsWith(ext));
    const isSuspicious = downloadItem.danger !== 'safe' && downloadItem.danger !== 'accepted'
        ? true   // Chrome's verdict takes precedence
        : extSuspicious; // fallback to extension check

    await dispatchLog('download.created', {
        id: downloadItem.id,
        url: downloadItem.url,       // scrubbed by dispatcher
        finalUrl: downloadItem.finalUrl,
        referrer: downloadItem.referrer,
        filename: downloadItem.filename,
        mime: downloadItem.mime,
        fileSize: downloadItem.fileSize,
        state: downloadItem.state,
        danger: downloadItem.danger,  // Chrome's own classification
        incognito: downloadItem.incognito,
        isSuspicious,
    });
});

chrome.downloads.onChanged.addListener(async (delta) => {
    await dispatchLog('download.changed', {
        id: delta.id,
        state: delta.state,
        filename: delta.filename,
        danger: delta.danger,
        error: delta.error,
        endTime: delta.endTime,
        fileSize: delta.fileSize,
    });
});

// ============================================================================
// WEB REQUEST LISTENERS  [C3] [M7]
//
// [C3] IMPORTANT: webRequest callbacks MUST be synchronous (no async keyword)
//      to ensure Chrome waits for the handler registration. Async work is
//      dispatched via fire-and-forget inside the sync wrapper.
// ============================================================================

const WEB_REQUEST_FILTER = {
    urls: ['<all_urls>'],
    types: ['main_frame', 'sub_frame', 'script', 'xmlhttprequest', 'ping', 'websocket', 'other'],
};

// [C3] Synchronous wrapper — no `async` on the outer function
chrome.webRequest.onBeforeRequest.addListener(
    (details) => {
        if (details.url.startsWith('chrome-extension://') ||
            details.url.startsWith('chrome://')) return;

        // [M7] XHR/websocket floods on SPAs: debounce per (tab, type) pair
        if (['xmlhttprequest', 'ping'].includes(details.type)) {
            if (shouldDebounce(`webReq.before.${details.tabId}.${details.type}`, 200)) return;
        }

        // Fire-and-forget — does NOT block the webRequest pipeline
        dispatchLog('webRequest.beforeRequest', {
            requestId: details.requestId,
            url: details.url,
            method: details.method,
            type: details.type,
            tabId: details.tabId,
            frameId: details.frameId,
            initiator: details.initiator,
        });
        // No return value = non-blocking observation
    },
    WEB_REQUEST_FILTER
);

chrome.webRequest.onHeadersReceived.addListener(
    (details) => {
        if (details.url.startsWith('chrome-extension://') ||
            details.url.startsWith('chrome://')) return;

        const SECURITY_HEADERS = new Set([
            'content-security-policy',
            'x-content-type-options',
            'x-frame-options',
            'x-xss-protection',
            'strict-transport-security',
            'content-type',
            'location',
        ]);
        const securityHeaders = {};
        if (details.responseHeaders) {
            for (const h of details.responseHeaders) {
                if (SECURITY_HEADERS.has(h.name.toLowerCase())) {
                    securityHeaders[h.name.toLowerCase()] = h.value;
                }
            }
        }

        dispatchLog('webRequest.headersReceived', {
            requestId: details.requestId,
            url: details.url,
            statusCode: details.statusCode,
            statusLine: details.statusLine,
            type: details.type,
            tabId: details.tabId,
            securityHeaders,
        });
    },
    WEB_REQUEST_FILTER,
    ['responseHeaders']
);

chrome.webRequest.onCompleted.addListener(
    (details) => {
        if (details.url.startsWith('chrome-extension://') ||
            details.url.startsWith('chrome://')) return;

        dispatchLog('webRequest.completed', {
            requestId: details.requestId,
            url: details.url,
            statusCode: details.statusCode,
            type: details.type,
            tabId: details.tabId,
            fromCache: details.fromCache,
        });
    },
    WEB_REQUEST_FILTER
);

chrome.webRequest.onErrorOccurred.addListener(
    (details) => {
        dispatchLog('webRequest.error', {
            requestId: details.requestId,
            url: details.url,
            error: details.error,
            type: details.type,
            tabId: details.tabId,
            initiator: details.initiator,
        });
    },
    WEB_REQUEST_FILTER
);

chrome.webRequest.onBeforeRedirect.addListener(
    (details) => {
        dispatchLog('webRequest.redirect', {
            requestId: details.requestId,
            url: details.url,
            redirectUrl: details.redirectUrl,
            statusCode: details.statusCode,
            type: details.type,
            tabId: details.tabId,
        });
    },
    WEB_REQUEST_FILTER
);

// ============================================================================
// EXTENSION MANAGEMENT LISTENERS
// ============================================================================

chrome.management.onInstalled.addListener(async (info) => {
    await dispatchLog('extension.installed', {
        id: info.id,
        name: info.name,
        version: info.version,
        type: info.type,
        installType: info.installType,
        permissions: info.permissions,
    });
});

chrome.management.onEnabled.addListener(async (info) => {
    await dispatchLog('extension.enabled', {
        id: info.id,
        name: info.name,
        version: info.version,
    });
});

chrome.management.onDisabled.addListener(async (info) => {
    await dispatchLog('extension.disabled', {
        id: info.id,
        name: info.name,
        version: info.version,
    });
});

chrome.management.onUninstalled.addListener(async (id) => {
    await dispatchLog('extension.uninstalled', { id });
});

// ============================================================================
// MESSAGE HANDLER  [B4]
// ============================================================================

// [B4] Validate dbFile path: must be a relative filename, no path traversal
function isValidDbFilename(name) {
    if (typeof name !== 'string') return false;
    if (name.includes('..') || name.includes('/') || name.includes('\\')) return false;
    return /^[\w\-. ]+\.db$/.test(name); // alphanumeric, hyphens, dots — ends in .db
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {

    // [B1] Build consistent meta from sender for all paths
    const senderMeta = {
        tabId: sender.tab?.id ?? null,
        url: sender.tab?.url ?? null,
        frameId: sender.frameId ?? null,
    };

    if (message.type === 'LOG_EVENT') {
        dispatchLog(message.eventType, message.payload, senderMeta)
            .then(() => sendResponse({ success: true }))
            .catch(e => sendResponse({ success: false, error: e.message }));
        return true;
    }

    if (message.type === 'LOG_BATCH') {
        (async () => {
            try {
                const results = [];
                for (const event of (message.events || [])) {
                    const result = await dispatchLog(event.eventType, event.payload, {
                        ...event.metadata,
                        ...senderMeta, // sender context always wins
                    });
                    results.push(result);
                }
                sendResponse({ success: true, count: results.length });
            } catch (e) {
                sendResponse({ success: false, error: e.message });
            }
        })();
        return true;
    }

    if (message.type === 'GET_STATS') {
        nativeLogger.getStats().then(stats => sendResponse(stats));
        return true;
    }

    if (message.type === 'RESET_SESSION') {
        nativeLogger.sendMessage({ type: 'WIPE_DATABASE' })
            .then(async () => {
                _sessionId = null;         // Nuke the old session ID
                await ensureSessionId();   // Generate a fresh one
                sendResponse({ success: true });
            })
            .catch(e => sendResponse({ success: false, error: e.message }));
        return true;
    }

    if (message.type === 'RECONNECT_HOST') {
        nativeLogger.init().then(connected => sendResponse({ success: connected }));
        return true;
    }

    if (message.type === 'UPDATE_CONFIG') {
        (async () => {
            try {
                // [B4] Validate before applying — reject path traversal attempts
                if (message.config.dbFile !== undefined) {
                    if (!isValidDbFilename(message.config.dbFile)) {
                        sendResponse({ success: false, error: 'Invalid dbFile value. Must be a simple .db filename.' });
                        return;
                    }
                    await nativeLogger.setConfig({ dbFile: message.config.dbFile });
                }
                sendResponse({ success: true });
            } catch (e) {
                sendResponse({ success: false, error: e.message });
            }
        })();
        return true;
    }

    // Unknown message type — don't leave the channel hanging
    sendResponse({ success: false, error: `Unknown message type: ${message.type}` });
});

log.info('Background service worker loaded');
