# Chapter 4 — System Design

---

## 4.1 High-Level Architecture

OpenBDR is structured as a four-layer system. Each layer has a single, well-defined responsibility, and the layers communicate through precisely specified interfaces. This separation was a deliberate design choice — it means that we can swap out the dashboard layer (say, replace Streamlit with a React app) or change the persistence layer (say, replace SQLite with PostgreSQL) without touching the collection layer.

The four layers are:

1. **Collection Layer** — Content scripts and Chrome extension APIs that observe browser events in real time.
2. **Aggregation Layer** — The background service worker that acts as the central message hub, applying sanitization, rate limiting, and session management.
3. **Persistence Layer** — The Python native host (`openbdr_host.py`) that receives events via Chrome's native messaging protocol and writes them to SQLite.
4. **Presentation Layer** — The Streamlit dashboard (`dashboard/app.py`) that reads from SQLite and renders threat analysis, charts, and raw logs.

```
┌─────────────────────────────────────────────────────────────┐
│                     BROWSER PROCESS                          │
│                                                              │
│  ┌──────────────────────┐   ┌──────────────────────────┐   │
│  │   CONTENT SCRIPT      │   │   CHROME EXTENSION APIs  │   │
│  │  (content-script.js)  │   │  (tabs, webRequest,      │   │
│  │                       │   │   navigation, downloads, │   │
│  │  • DOM mutations      │   │   management)            │   │
│  │  • Form submissions   │   └────────────┬─────────────┘   │
│  │  • Clipboard events   │                │                  │
│  │  • Link clicks        │   chrome.runtime.sendMessage      │
│  │  • JS errors          │                │                  │
│  │  • CSP violations     │   ┌────────────▼─────────────┐   │
│  └─────────┬─────────────┘   │   SERVICE WORKER          │   │
│            │ chrome.runtime   │  (background/service-    │   │
│            └─────────────────►│   worker.js)             │   │
│                               │                          │   │
│                               │  • Sanitization          │   │
│                               │  • Rate limiting         │   │
│                               │  • Session stamping      │   │
│                               │  • Buffer management     │   │
│                               └────────────┬─────────────┘   │
└────────────────────────────────────────────┼─────────────────┘
                                             │
                              Chrome Native Messaging
                              (stdin/stdout binary framing)
                                             │
┌────────────────────────────────────────────▼─────────────────┐
│                     SYSTEM PROCESS                            │
│                                                              │
│  ┌─────────────────────────────────┐                        │
│  │   PYTHON NATIVE HOST             │                        │
│  │  (native_host/openbdr_host.py)  │                        │
│  │                                 │                        │
│  │  • Message parsing              │                        │
│  │  • Session management           │                        │
│  │  • Auto-cleanup (30-day)        │──► SQLite INSERT        │
│  │  • WIPE / QUERY / GET_STATUS   │                        │
│  └─────────────────────────────────┘                        │
│                                                              │
│  ┌─────────────────────────────────┐                        │
│  │   SQLITE DATABASE                │                        │
│  │  (~/.openbdr/openbdr.db)        │                        │
│  │                                 │◄── Streamlit reads      │
│  │  WAL mode, indexed              │                        │
│  └─────────────────────────────────┘                        │
└──────────────────────────────────────────────────────────────┘
```

> **📷 DIAGRAM PLACEHOLDER — Figure 4.1:** Replace this ASCII diagram with a professionally drawn architecture diagram in your final report. Tools like draw.io, Lucidchart, or even PowerPoint SmartArt can produce clean vector diagrams. The diagram should show the four layers with labeled arrows indicating message direction and transport mechanism.

---

## 4.2 Component Design

### 4.2.1 Content Script (`content/content-script.js`)

The content script is injected by Chrome into the isolated world of every web page that matches the extension's URL pattern (in this case, `<all_urls>`). It runs in a JavaScript context that is separate from the page's own JavaScript — this means the page cannot access the content script's variables or functions, but the content script *can* read and observe the page's DOM.

The content script's responsibilities are:
- Instantiate a `MutationObserver` to watch for new DOM elements being added.
- Intercept form submission, clipboard, file upload, link click, keyboard activity, focus change, and error events by adding event listeners to the document.
- Monkey-patch `document.write` and `document.writeln` to detect dangerous API usage.
- Buffer collected events locally (up to 200 events) and flush them in batches to the service worker every 2 seconds or on page unload.

A critical design constraint: the content script runs in every tab's renderer process, and there can be many tabs open simultaneously. Therefore, the content script must be extremely lightweight. Heavy computation, large data structures, or frequent synchronous communication would noticeably impact browser performance. The buffering and batching approach was chosen specifically to minimize the inter-process message overhead.

The content script guards against double-initialization with a flag (`window.__OPENBDR_INITIALIZED__`), ensuring it only runs once per page even if Chrome injects it multiple times. It also checks `chrome.runtime.id` before every flush to handle the case where the extension has been reloaded or uninstalled while a page was open — without this check, logging calls in an invalidated extension context throw hard errors that would interrupt the page.

**Event types generated by the content script:**

| Event Type | Trigger |
|---|---|
| `dom.scriptInjected` | A `<SCRIPT>` element is added to the DOM |
| `dom.iframeInjected` | An `<IFRAME>` element is added to the DOM |
| `dom.pluginInjected` | An `<OBJECT>` or `<EMBED>` element is added |
| `dom.formInjected` | A `<FORM>` element is added dynamically |
| `dom.attributeChanged` | `src`, `href`, `action`, or `data` attribute changed on SCRIPT/IFRAME/FORM |
| `security.formSubmit` | A form element fires the submit event |
| `security.clipboardCopy` | A copy event fires on the document |
| `security.clipboardCut` | A cut event fires on the document |
| `security.clipboardPaste` | A paste event fires on the document |
| `security.fileUpload` | A file input's change event fires with files selected |
| `navigation.linkClick` | A click event reaches an anchor (`<A>`) element with an href |
| `activity.keyboardActivity` | Aggregate keystroke count reported every 30 seconds |
| `window.focus` | Window receives focus |
| `window.blur` | Window loses focus |
| `document.visibilityChange` | Page visibility state changes |
| `security.jsError` | A JavaScript error event fires on the window |
| `security.cspViolation` | A `securitypolicyviolation` event fires |
| `security.mixedContent` | A HTTP resource is loaded on an HTTPS page (PerformanceObserver) |
| `security.documentWrite` | `document.write()` is called |
| `security.documentWriteln` | `document.writeln()` is called |
| `page.load` | Initial page load context captured |

---

### 4.2.2 Background Service Worker (`background/service-worker.js`)

The service worker is the central hub of the system. Unlike the content script which runs in the page context, the service worker runs in a dedicated background context and has access to all of Chrome's extension APIs.

Key design responsibilities:

**Session Management:** On startup, the service worker generates a unique session UUID using `crypto.randomUUID()` and stamps this ID on every event envelope. This allows analysts to group all events from a single browser session together for timeline reconstruction.

**Sanitization Pipeline:** Every event passes through a three-stage sanitization pipeline before being forwarded to the native logger:
1. `OpenBDRUtils.sanitizePayload()` — strips keys containing credential-related terms (password, token, secret, auth, key, credential).
2. `scrubPayloadUrls()` — replaces sensitive query parameters (token=, auth=, api_key=, etc.) with `[REDACTED]` in any URL-like string values.
3. Schema versioning — adds `schemaVersion` and `sessionId` fields to the event envelope.

**Rate Limiting:** High-frequency events are debounced using a `shouldDebounce()` function that implements a simple token-bucket approach per event type:
- `tab.updated` events are debounced at 250ms per tab.
- `window.focusChanged` events are debounced at 100ms.
- `navigation.beforeNavigate` events are debounced at 100ms per tab.
- `navigation.historyStateUpdated` at 500ms per tab (SPA navigation storms particularly need this).
- XHR web request events debounced at 200ms per `(tabId, type)` pair.

**Buffer Management:** The service worker maintains a reference to the native logger's event buffer. If the native host is disconnected, events accumulate here (capped at 500). When the host reconnects, this buffer is flushed in one batch operation.

**Heartbeat Alarm:** Chrome MV3 service workers are not persistent — Chrome terminates them when they are idle to save memory. The service worker registers a recurring Chrome alarm (the minimum interval is 1 minute per MV3 spec) which wakes it up, checks if the native host connection is alive, and flushes any buffered events.

**Chrome API event listeners:** The service worker registers listeners for: tabs (created, updated, removed, activated, replaced), windows (created, removed, focusChanged), navigation (beforeNavigate, committed, completed, error, domContentLoaded, historyStateUpdated, referenceFragmentUpdated), downloads (created, changed), web requests (beforeRequest, headersReceived, completed, error, beforeRedirect), and extension management (installed, enabled, disabled, uninstalled).

> **📷 DIAGRAM PLACEHOLDER — Figure 4.3:** Insert a flow diagram showing the sanitization pipeline — from raw event payload → sanitizePayload → scrubPayloadUrls → envelope assembly → nativeLogger.log → buffer or immediate send.

---

### 4.2.3 Native Logger (`lib/native-logger.js`)

The native logger is a JavaScript module that manages the connection to the Python native host. It sits between the service worker's `dispatchLog()` function and the actual native messaging port.

Key design elements:

**Connection lifecycle:** The native logger maintains a long-lived `chrome.runtime.connectNative()` port to the Python process. If this port disconnects (e.g., the Python process crashes or is killed), the logger catches the `onDisconnect` event and schedules a reconnect attempt with exponential backoff (2s, 4s, 6s — maximum three attempts before stopping).

**Message correlation:** Chrome's native messaging protocol does not have a built-in request/reply matching mechanism — it is a duplex stream. The native logger implements a simple correlation layer by adding a `_id` field (incrementing integer) to each outgoing message. The Python host echoes this `_id` in its response, allowing the logger to match responses to their originating promises and resolve the correct callback.

**In-memory buffer:** When the native host is disconnected, events are queued in an in-memory JavaScript array (capped at 1000). On reconnection, the buffer is flushed as a single `LOG_BATCH` operation rather than individual `LOG_EVENT` messages, dramatically reducing the number of IPC messages needed to catch up.

**Size capping and eviction:** The buffer uses oldest-first eviction. When the cap is reached, the first element in the array is removed with `Array.shift()`, and a `console.warn` is emitted so that telemetry data loss is always visible in the extension's debug log.

---

### 4.2.4 Python Native Host (`native_host/openbdr_host.py`)

The native host is a Python process that Chrome spawns on demand via the native messaging protocol. It reads JSON messages from `stdin`, processes them, writes responses to `stdout`, and persists events to SQLite.

The host is implemented as a class `OpenBDRHost` with the following state:
- `self.db_conn` — the live SQLite connection.
- `self.last_event_id` — the ID of the most recently processed event, persisted to `state.json` for crash recovery.
- `self.buffer_count` — tracks how many events have been written since the last commit, enabling batched commits.

**Message handler dispatch table:**

| Message Type | Handler Behavior |
|---|---|
| `PING` | Returns `{success: true, pong: true}` — used for connection health checks |
| `SESSION_START` | Triggers 30-day cleanup, logs session start event, returns DB file path |
| `SESSION_END` | Logs session end event, flushes all pending writes |
| `LOG_EVENT` | Writes one event to SQLite |
| `LOG_BATCH` | Writes multiple events in a loop, then flushes |
| `QUERY` | Runs a filtered SELECT on the events table, returns results as JSON |
| `GET_STATUS` | Returns event count, type breakdown, DB file path, and last event ID |
| `WIPE_DATABASE` | Executes `DELETE FROM events`, commits, resets buffer count |
| `SET_CONFIG` | Updates the DB file path, reopens SQLite connection |
| `FLUSH` | Commits current transaction |

**Zombie process cleanup:** A Windows-specific issue with Chrome's native messaging protocol is that when the browser is force-killed (as opposed to cleanly closed), the Python native host process is sometimes orphaned as a zombie still holding the SQLite write lock. The native host's `kill_zombie_hosts()` function runs at startup and uses a PowerShell `Get-CimInstance` query to find and terminate any other `openbdr_host.py` processes running under the current user, before the new instance tries to open the database. This prevents the "database is locked" error that would otherwise occur on browser restart.

> **📷 CODE SNIPPET PLACEHOLDER — Figure 4.4:** Insert a formatted code block showing the `handle_message()` method's dispatch logic (lines 183–308 of openbdr_host.py).

---

## 4.3 Data Model

All events are stored in a single SQLite table named `events`. This flat schema was chosen deliberately over a normalized multi-table design. Browser security events are heterogeneous — a download event has completely different fields than a clipboard event — and trying to normalize them into typed tables would either require dozens of tables or would leave most columns null in most rows. The JSON payload approach (store structured event data as a serialized JSON string in a TEXT column) gives infinite flexibility while still supporting the most common query patterns via indexed columns.

### Events Table Schema

```sql
CREATE TABLE IF NOT EXISTS events (
    eventId  TEXT PRIMARY KEY,
    timestamp TEXT,
    eventType TEXT,
    payload  TEXT,
    metadata TEXT
);

CREATE INDEX IF NOT EXISTS idx_timestamp ON events(timestamp);
CREATE INDEX IF NOT EXISTS idx_type      ON events(eventType);
```

| Column | Type | Description |
|---|---|---|
| `eventId` | TEXT (PRIMARY KEY) | UUID generated by the service worker; collision-resistant |
| `timestamp` | TEXT | ISO 8601 timestamp (e.g., `2026-04-17T11:23:45.123456`) |
| `eventType` | TEXT | Dot-notation type string (e.g., `dom.scriptInjected`) |
| `payload` | TEXT | JSON-serialized event-specific data |
| `metadata` | TEXT | JSON-serialized context data (tabId, frameId, sessionId, URL) |

**Indexing strategy:** Two secondary indexes are created on `timestamp` and `eventType`. The `timestamp` index supports the most common dashboard query pattern (retrieve recent events ordered by time). The `eventType` index supports filtered queries like "show me all form submissions." Both are created with `IF NOT EXISTS` to be safe on re-initialization.

**Duplicate handling:** The `INSERT OR REPLACE` strategy is used rather than plain `INSERT`. This means that if an event with the same `eventId` is submitted twice (which can happen if a batch is retransmitted after a disconnect), the second submission simply overwrites the first identical record rather than raising a unique constraint error.

**Write-Ahead Logging:** The database is opened with `PRAGMA journal_mode=WAL`. In WAL mode, write operations append entries to a write-ahead log file rather than modifying the main database file directly. This has two benefits: it allows concurrent reads while a write is in progress (critical because the Streamlit dashboard reads from the same file the native host writes to), and it provides better crash resilience because an interrupted write does not corrupt the main database file.

---

## 4.4 Native Messaging Protocol

Chrome's native messaging protocol is the IPC mechanism that bridges the JavaScript extension world and the OS-level Python process. Understanding how it works is important because several of OpenBDR's design decisions were made to work around its constraints.

### Wire Format

Messages in both directions (JS → Python and Python → JS) follow a fixed framing format:

```
┌──────────────────────────────────────────────────────────┐
│  HEADER (4 bytes)         BODY (length bytes)            │
│  ┌──────────────┐         ┌────────────────────────────┐ │
│  │ uint32 LE    │         │ UTF-8 encoded JSON string  │ │
│  │ body length  │         │ (the actual message)       │ │
│  └──────────────┘         └────────────────────────────┘ │
└──────────────────────────────────────────────────────────┘
```

The 4-byte header is an unsigned 32-bit integer in **little-endian** byte order specifying the number of bytes in the following JSON string. The Python side reads this header with `struct.unpack('I', raw_length)[0]` and then reads exactly that many bytes for the message body.

**Message size limit:** Chrome enforces a maximum message size of **1 MB** per message. This is why the native logger uses batching — large numbers of small events are batched together and sent as a single `LOG_BATCH` message, staying well under the 1 MB limit. If individual events were sent one at a time, the native messaging overhead would become significant.

**Connection lifecycle:** The connection is established by calling `chrome.runtime.connectNative('com.openbdr.host')` on the JavaScript side. Chrome looks up the string `com.openbdr.host` in the Windows Registry (under `HKCU\Software\Google\Chrome\NativeMessagingHosts\com.openbdr.host`) to find the path to a JSON manifest file, which contains the path to the executable that should be started. Chrome spawns this executable, connects its `stdin` and `stdout` to the messaging port, and the connection is ready.

### Native Host Registration Manifest

The manifest at `native_host/com.openbdr.host.json` (generated by `setup.ps1`) looks like:

```json
{
  "name": "com.openbdr.host",
  "description": "OpenBDR Native SQLite Engine",
  "path": "C:\\Users\\User\\OpenBDR\\native_host\\openbdr_host.bat",
  "type": "stdio",
  "allowed_origins": [
    "chrome-extension://abcdefghijklmnopqrstu/"
  ]
}
```

The `allowed_origins` field is the security lock — it restricts which extension (by its unique 32-character extension ID) is permitted to connect to this native host. Any other extension attempting to connect will be refused by Chrome. This is why the extension ID must be provided during setup.

---

## 4.5 Security Design Decisions

Several explicit security design choices deserve documentation because they differ from naïve first-draft approaches:

### Decision 1 — Payload Sanitization Before Storage

**Problem:** Content scripts run in page context and collect data submitted by web pages (form field metadata, link hrefs, script content snippets, etc.). Web page content is untrusted by definition. If a malicious page crafts a DOM mutation event with a payload designed to confuse the dashboard or extract data from other logged events, that payload could end up in SQLite.

**Solution:** All payloads pass through `sanitizePayload()` in the service worker before being logged. This function recursively removes any key whose name matches `/password|token|secret|auth|cookie|credential/i` from the payload object, preventing accidental credential storage. URL values are additionally processed by `scrubPayloadUrls()` which replaces sensitive query parameters with `[REDACTED]`.

### Decision 2 — XSS Guard in Popup UI

**Problem:** The popup UI shows statistics from the native host response: database file path, event type breakdown. If these values were inserted into the popup's DOM via `innerHTML` without sanitization, a malicious native host response could inject HTML/JavaScript into the extension's popup context, which operates at a highly privileged level.

**Solution:** The popup's `escapeHTML()` function converts `<`, `>`, `&`, `"`, and `'` to their HTML entity equivalents before inserting any dynamic value into the DOM. This is enforced for all values that come from external sources.

### Decision 3 — Removed `web_accessible_resources`

**Problem:** An earlier version of the manifest included a `web_accessible_resources` declaration that made `lib/*.js` loadable from any web page. This is a fingerprinting vulnerability — any page could test whether it can load `chrome-extension://[ID]/lib/utils.js` to determine whether OpenBDR is installed, revealing the monitoring tool's presence to an attacker and disclosing the extension ID.

**Solution:** The `web_accessible_resources` key was removed entirely from `manifest.json`. The `lib/utils.js` and `lib/telemetry.js` files are imported by the service worker via `importScripts()` (which is internal to the extension context) and do not need to be web-accessible.

### Decision 4 — Database Path Validation

**Problem:** The `UPDATE_CONFIG` message handler allows the popup to change the database file path. Without validation, a malicious message could set the path to `../../etc/passwd` (on a Unix-like system) or a similarly inappropriate location.

**Solution:** The `isValidDbFilename()` function in the service worker validates any incoming config update. It rejects strings containing `..`, `/`, or `\`, and requires the filename to match the pattern `/^[\w\-. ]+\.db$/` — only alphanumeric characters, hyphens, spaces, and dots, ending in `.db`. This constrains the database to a sane filename without path traversal.
