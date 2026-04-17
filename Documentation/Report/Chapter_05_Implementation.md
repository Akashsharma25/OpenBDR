# Chapter 5 — Implementation

---

## 5.1 Development Environment Setup

The development environment for OpenBDR is intentionally lean. No custom build toolchain is required — the extension loads directly into Chrome as unpacked source files, the Python host runs as a plain Python 3 script, and the dashboard runs with a single `streamlit run` command.

**Prerequisites:**
- Google Chrome (version 109 or later — MV3 support stabilized from this release)
- Python 3.9 or later (for walrus operator and `zoneinfo` compatibility)
- pip for Python package management (standard with Python 3.4+)

**Python dependencies** (declared in `dashboard/requirements.txt`):
```
streamlit
plotly
pandas
```

These three packages collectively pull in all necessary transitive dependencies including `pyarrow` for Pandas' SQLite integration.

The project directory structure is organized as follows:

```
OpenBDR/
├── manifest.json              ← Extension manifest (MV3)
├── setup.ps1                  ← One-click setup script (Windows)
├── test_host.py               ← Native host protocol tester
│
├── background/
│   └── service-worker.js      ← Central event hub (Chrome API listeners)
│
├── content/
│   └── content-script.js      ← Page-level DOM observer
│
├── lib/
│   ├── native-logger.js       ← Native messaging client
│   ├── utils.js               ← URL parsing, suspicious pattern detection
│   └── telemetry.js           ← Browser/OS fingerprinting
│
├── popup/
│   ├── popup.html             ← Extension toolbar popup UI
│   └── popup.js               ← Popup logic (status, stats, clear session)
│
├── native_host/
│   ├── openbdr_host.py        ← Python SQLite writer
│   └── openbdr_host.bat       ← .bat wrapper (Chrome spawns .bat on Windows)
│
├── dashboard/
│   ├── app.py                 ← Streamlit threat dashboard
│   └── requirements.txt
│
├── simulation/
│   └── attack_simulator.html  ← Nine-attack browser test harness
│
└── icons/
    ├── icon16.png
    ├── icon48.png
    └── icon128.png
```

> **📷 SCREENSHOT PLACEHOLDER — Figure 5.1:** Insert a screenshot of the Chrome `chrome://extensions/` page showing OpenBDR loaded as an unpacked extension with its extension ID visible.

---

## 5.2 Content Script Implementation

### 5.2.1 Initialization Guard and Execution Context

The content script begins with a simple but important guard:

```javascript
if (!window.__OPENBDR_INITIALIZED__) {
    window.__OPENBDR_INITIALIZED__ = true;
    // ... all monitoring code ...
}
```

This prevents the monitoring code from running twice if Chrome ever injects the script into the same frame more than once (which can happen with `all_frames: true` in complex page layouts). The flag lives in the page's isolated window object, not in the extension's own namespace, so it persists across injection attempts.

**Execution timing:** The script runs at `document_start` (specified in the manifest), meaning it executes before the page's own JavaScript. This matters for the `document.write` monkey-patching — we need to intercept the native `document.write` function before the page's own scripts could potentially reference or cache it.

### 5.2.2 Event Buffer and Flush Mechanism

Rather than sending each event individually to the service worker (which would cause one IPC message per browser event — potentially hundreds per second on a busy page), the content script implements a local event buffer:

```javascript
let eventBuffer = [];
const MAX_BUFFER_SIZE = 200;
const FLUSH_INTERVAL_MS = 2000;
let flushTimeout = null;
```

Events are pushed into `eventBuffer`. The buffer is flushed in one of three ways:
1. The periodic timer fires (every 2 seconds when there is pending data).
2. The buffer reaches its 200-event cap (forces immediate flush).
3. The page begins to unload (`beforeunload` event) — ensuring no events are lost when navigating away.

The flush sends a single `LOG_BATCH` message containing all buffered events as an array. Before sending, a lightweight `PULSE` message is sent first — this forces Chrome to revive the service worker if it had been suspended by the browser's idle management, ensuring the `LOG_BATCH` actually reaches an awake worker.

```javascript
chrome.runtime.sendMessage({ type: 'PULSE' }, () => {
    if (chrome.runtime.lastError) { /* swallow — wakeup only */ }
});
chrome.runtime.sendMessage({ type: 'LOG_BATCH', events: eventsToFlush });
```

> **📷 CODE SNIPPET PLACEHOLDER — Figure 5.2:** Insert a screenshot of the `flushEvents()` function from `content-script.js` (lines 23–58) here.

### 5.2.3 MutationObserver for DOM Monitoring

The DOM MutationObserver is the most security-critical part of the content script. It is configured to observe the entire document tree (`subtree: true`) for:
- **Child list changes** (`childList: true`) — catches new elements being added.
- **Attribute changes** on specific attributes (`attributeFilter: ['src', 'href', 'action', 'data']`) — catches elements that change their target URL or data source.

When a new element node is added, the observer inspects its tag name:
- `SCRIPT` → logs `dom.scriptInjected` with the source URL, type, and a snippet of inline code (first 1024 characters)
- `IFRAME` → logs `dom.iframeInjected` with source URL, sandbox attribute, and whether the iframe is hidden
- `OBJECT` or `EMBED` → logs `dom.pluginInjected` with data/MIME type
- `FORM` → logs `dom.formInjected` with action URL and method

For attribute changes, a 5-second cooldown per unique `(element type, attribute name, new value)` combination prevents logspam from React and Angular apps that continuously re-render attributes.

The memory management for the throttle map (`attributeLogHistory`) deserves a specific mention. The map is capped at 100 entries. When this cap is reached, the entry with the **oldest timestamp** is evicted. This is important — an earlier implementation evicted the entry with the first *key* alphabetically, which is functionally wrong (it would evict frequently-used entries while keeping stale ones). The bug was corrected during development to use proper LRU-style eviction by timestamp.

> **📷 DIAGRAM PLACEHOLDER — Figure 5.2:** Insert a flow diagram showing how a new `<SCRIPT>` node being added to the DOM flows through the MutationObserver → logEvent() → eventBuffer → flush → service worker pipeline.

---

## 5.3 Background Service Worker Implementation

### 5.3.1 Import Strategy and Degraded Mode

The service worker imports three library modules at startup:

```javascript
try {
    importScripts('/lib/native-logger.js', '/lib/utils.js', '/lib/telemetry.js');
} catch (e) {
    console.error('[OpenBDR] Failed to import scripts — running in degraded mode:', e);
    // Stub implementations defined here...
}
```

If any import fails — which can happen during development when files are modified while the extension is loading — the service worker does not crash. It falls back to stub implementations of `nativeLogger` and `OpenBDRUtils` that no-op gracefully. This "degraded mode" means the extension continues running even if the logging pipeline is broken, which matters for stability during development.

### 5.3.2 Initialization Sequence

Initialization is guarded against concurrent execution with two boolean flags:

```javascript
let _initInProgress = false;
let _initComplete = false;
```

If `initialize()` is called while already running (which can happen if multiple startup events fire in rapid succession), the duplicate call returns immediately. This guard prevents race conditions during the extension's startup phase.

The initialization sequence:
1. Generate or restore the session ID from `chrome.storage.session`.
2. Initialize the native logger (attempt native host connection).
3. Check if 24 hours have passed since last environment telemetry collection; if so, collect browser info, installed extensions, and own permissions.
4. Register the heartbeat alarm at the MV3 minimum interval of 1 minute.

### 5.3.3 The `dispatchLog()` Pipeline

Every event in the system — from Chrome API listeners and from content script messages — passes through `dispatchLog()`. This is the single most important function in the service worker.

```javascript
async function dispatchLog(eventType, payload, meta = {}) {
    // Stage 1: Sanitize payload (strip credential keys)
    let sanitized = OpenBDRUtils.sanitizePayload(payload);

    // Stage 2: Scrub credential-bearing URLs
    sanitized = scrubPayloadUrls(sanitized);

    // Stage 3: Assemble envelope with schema version and session ID
    const envelope = {
        schemaVersion: SCHEMA_VERSION,
        sessionId: _sessionId ?? 'unknown',
        eventType,
        timestamp: Date.now(),
        payload: sanitized,
        meta: { tabId, url (scrubbed), frameId },
    };

    // Stage 4: Buffer cap enforcement
    if (nativeLogger.eventBuffer.length >= MAX_BUFFER_SIZE) {
        nativeLogger.eventBuffer.shift(); // oldest-first eviction
    }

    // Stage 5: Retry loop (up to MAX_DISPATCH_RETRIES attempts)
    for (let attempt = 1; attempt <= MAX_DISPATCH_RETRIES; attempt++) {
        try {
            return await nativeLogger.log(eventType, envelope.payload, envelope);
        } catch (e) { lastErr = e; }
    }

    // Stage 6: Alert on persistent failure
    _failCounts[eventType] = (_failCounts[eventType] ?? 0) + 1;
    if (_failCounts[eventType] % 10 === 0) { log.error('ALERT: ...'); }
}
```

The retry mechanism deserves a note: the maximum of three retry attempts exists specifically for transient conditions like the native host being slow to start. It does not retry indefinitely because that would block the service worker's event loop. After three failures, events are effectively dropped (but counted in `_failCounts` so persistent failures are visible in the extension log).

> **📷 SCREENSHOT PLACEHOLDER — Figure 5.3:** Insert a screenshot of Chrome's extension DevTools (right-click the extension popup → "Inspect popup") showing the service worker's event log, with some tab.created and navigation events visible.

---

## 5.4 Native Messaging Logger (`lib/native-logger.js`)

The native logger module handles everything related to keeping the native host connection alive. Its most complex part is the promise correlation system.

When the service worker calls `nativeLogger.log(...)`, the logger:
1. Assigns a sequential `_messageId` to the message.
2. Stores a promise resolver in a `_pendingRequests` map keyed by `_messageId`.
3. Posts the message to the native port.
4. When the port's `onMessage` listener fires, it looks up `_messageId` in the map and resolves the appropriate promise.

This is necessary because Chrome's native messaging API does not have a built-in request-response model — it is a fire-and-forget duplex stream. The correlation layer adds request-reply semantics on top.

```javascript
sendMessage(message) {
    return new Promise((resolve, reject) => {
        const id = ++this._messageId;
        message._id = id;
        this._pendingRequests.set(id, { resolve, reject });
        this._port.postMessage(message);
        setTimeout(() => {
            if (this._pendingRequests.has(id)) {
                this._pendingRequests.delete(id);
                reject(new Error(`Message timeout: ${id}`));
            }
        }, 10000); // 10-second timeout per message
    });
}
```

A 10-second timeout is set for each message. If the Python host does not respond within 10 seconds (which would indicate a crash or hang), the promise is rejected and the retry logic in `dispatchLog()` handles the failure.

---

## 5.5 Python Native Host Implementation

### 5.5.1 Message I/O Protocol Helpers

The two lowest-level functions in the host implement the native messaging wire protocol:

```python
def read_message():
    raw_length = sys.stdin.buffer.read(4)
    if not raw_length:
        return None
    message_length = struct.unpack('I', raw_length)[0]
    message = sys.stdin.buffer.read(message_length).decode('utf-8')
    return json.loads(message)

def send_message(message):
    encoded = json.dumps(message).encode('utf-8')
    sys.stdout.buffer.write(struct.pack('I', len(encoded)))
    sys.stdout.buffer.write(encoded)
    sys.stdout.buffer.flush()
```

These must read and write to `stdin.buffer` and `stdout.buffer` (binary mode), not `stdin` and `stdout` (text mode), because the 4-byte header is binary data. Using text mode would cause Python to process the bytes through the system's text encoding, corrupting the binary header. The `struct.pack('I', len)` / `struct.unpack('I', data)` calls use the `I` format character, which means unsigned 32-bit integer in system byte order — and on x86/x64 Windows, that happens to match the little-endian requirement of Chrome's protocol.

### 5.5.2 SQLite Database Setup

The database is initialized with three distinct optimizations:

```python
self.db_conn = sqlite3.connect(self.db_file, isolation_level=None, timeout=10.0)
self.db_conn.execute('PRAGMA journal_mode=WAL')
self.db_conn.execute('PRAGMA synchronous=NORMAL')
```

- `isolation_level=None` enables autocommit mode, releasing write locks immediately after each statement. Without this, Python's sqlite3 module uses implicit transactions that hold locks open, which would block the Streamlit dashboard from reading the database.
- `timeout=10.0` makes connection attempts wait up to 10 seconds if another process holds a lock, rather than immediately raising an error. This handles the brief window during startup when both the native host and a pre-existing process might be accessing the file.
- `PRAGMA journal_mode=WAL` enables Write-Ahead Logging.
- `PRAGMA synchronous=NORMAL` reduces the number of `fsync()` calls compared to the default `FULL` mode, improving write speed at the cost of a very small risk of data loss in case of a sudden OS crash (acceptable for log data).

### 5.5.3 Batched Writes

```python
FLUSH_BATCH_SIZE = 10  # Number of events before commit

def write_event(self, event):
    cursor.execute("INSERT OR REPLACE INTO events ...", (...))
    self.buffer_count += 1
    if self.buffer_count >= FLUSH_BATCH_SIZE:
        self.flush()

def flush(self):
    self.db_conn.commit()
    self.buffer_count = 0
    self.save_state()
```

Each individual event is inserted immediately (the SQL statement executes right away), but the transaction is not committed to disk until 10 events have accumulated. This batching reduces the number of expensive write-ahead log checkpoints, which has a significant effect on throughput when events are arriving rapidly during an attack simulation.

> **📷 CODE SNIPPET PLACEHOLDER:** Insert a formatted code block showing the `cleanup_old_events()` method from `openbdr_host.py` here.

### 5.5.4 State Persistence for Crash Recovery

The host maintains a `state.json` file at `~/.openbdr/state.json`:

```json
{
  "dbFile": "C:\\Users\\user\\.openbdr\\openbdr.db",
  "lastEventId": "evt-1744823456789-abc123",
  "lastUpdated": "2026-04-17T11:23:45.123456"
}
```

This file is updated every time the buffer is flushed. If the host process crashes mid-session and is restarted, it can read `lastEventId` and resume from where it left off — preventing duplicate event processing from the retransmit buffer on the JavaScript side.

---

## 5.6 Threat Dashboard Implementation

The Streamlit dashboard (`dashboard/app.py`) is the analyst-facing layer of the system. It reads directly from the SQLite database file (bypassing the native messaging layer entirely — it accesses the file as a regular file system read) and renders a multi-section threat analysis interface.

### 5.6.1 MITRE ATT&CK Mapping Table

The MITRE mapping is implemented as a simple Python dictionary keyed by event type:

```python
MITRE_MAP = {
    'dom.scriptInjected':    ('T1059.007', 'Command & Scripting: JavaScript', 'Critical'),
    'dom.pluginInjected':    ('T1203',     'Exploitation for Client Execution', 'Critical'),
    'dom.iframeInjected':    ('T1185',     'Browser Session Hijacking', 'High'),
    'security.formSubmit':   ('T1056.004', 'Credential API Hooking', 'High'),
    'security.clipboardCopy':('T1115',     'Clipboard Data Collection', 'Medium'),
    'downloads.created':     ('T1105',     'Ingress Tool Transfer', 'High'),
    # ... 15 mappings total
}
```

This dictionary is used in two places: the MITRE Coverage tab (showing which techniques have been observed versus merely mapped), and the threat detection engine (providing ATT&CK context for each alert).

### 5.6.2 Threat Detection Engine

The `detect_threats()` function implements eight rule-based detectors that run over the loaded DataFrame:

1. **Suspicious executable downloads** — `downloads.created` events where the filename ends in `.exe`, `.bat`, `.ps1`, `.vbs`, `.scr`, `.msi`, `.hta`, or `.cmd`.
2. **XSS via document.write** — `security.documentWrite` events where the content length exceeds 100 characters.
3. **Drive-by plugin exploitation** — Any `dom.pluginInjected` event (all classify as Critical).
4. **Rogue script injection** — `dom.scriptInjected` events where the script has an external `src` attribute.
5. **CSP bypass attempt** — Any `security.cspViolation` event.
6. **Suspicious link click** — `navigation.linkClick` events where the payload's `isSuspicious` field is true.
7. **Credential harvesting form** — `security.formSubmit` events where `hasPasswordField` is true.
8. **Exploit crash signature** — Any `security.jsError` event.

Each detected threat carries a severity level (Critical, High, or Medium), the MITRE technique ID, and a human-readable detail string.

### 5.6.3 Dashboard Layout

The dashboard is organized as:

**Sidebar:** Shows the database file path, an auto-refresh toggle, MITRE technique count, and timestamp.

**Main area:**
- **KPI row:** Five metric boxes — total events, critical count, high count, distinct event types, session count.
- **Threat Intelligence Feed:** A color-coded DataFrame showing all detected threats sorted by time.
- **Telemetry Analysis:** Three tabs:
  - Activity Timeline — area chart of events per minute over time (Plotly).
  - Event Distribution — horizontal bar chart of top 15 event types (Plotly).
  - MITRE Coverage — table showing mapped vs. detected ATT&CK techniques.
- **Raw Telemetry Explorer:** Filterable, paginated view of the raw event log.

### 5.6.4 Auto-Refresh

The auto-refresh is implemented using Streamlit's `st.rerun()`:

```python
if auto_refresh:
    import time
    time.sleep(5)
    st.rerun()
```

This is a deliberate simplification — `time.sleep(5)` at the end of the render loop causes Streamlit to pause for 5 seconds and then trigger a full page re-render. The `@st.cache_data(ttl=5)` decorator on `load_data()` ensures that the SQLite query re-executes on each refresh, picking up any events written in the preceding 5 seconds.

> **📷 SCREENSHOT PLACEHOLDER — Figure 5.5:** Insert a full-page screenshot of the Streamlit dashboard showing the KPI row, the threat feed with at least one critical alert, and the activity timeline chart. This is the most important screenshot in the entire report.

> **📷 SCREENSHOT PLACEHOLDER — Figure 5.5b:** Insert a screenshot of the MITRE Coverage tab showing mapped vs. detected techniques.

---

## 5.7 Attack Simulator Implementation

The attack simulator is a standalone HTML file (`simulation/attack_simulator.html`) that runs entirely in the browser without requiring any server. It simulates nine threat scenarios by triggering the exact browser events that OpenBDR is configured to detect.

### Simulated Attacks

| # | Button Label | Mechanism | Expected Detection |
|---|---|---|---|
| 1 | Simulate .EXE Download | `chrome.downloads.download({url: ..., filename: 'payload.exe'})` | `download.created` → "Malicious Download" (Critical) |
| 2 | Inject Hidden iFrame | `document.createElement('iframe')` → hidden, src = external URL | `dom.iframeInjected` → "Browser Session Hijacking" (High) |
| 3 | XSS via document.write | `document.write('<script>...</script>')` with 200+ chars | `security.documentWrite` → "XSS Payload Injection" (Critical) |
| 4 | Clipboard Snooping | `document.execCommand('copy')` on data in a textarea | `security.clipboardCopy` → "Clipboard Data Collection" (Medium) |
| 5 | Phishing Form Submit | Dynamically created form with password field, submitted cross-origin | `security.formSubmit` → "Credential Harvesting Form" (High) |
| 6 | Inject Rogue Script | `document.createElement('script')` with external src | `dom.scriptInjected` → "Rogue Script Injection" (Critical) |
| 7 | Base64 Link Click | Synthesized click on an `href="data:text/html;base64,..."` anchor | `navigation.linkClick` → "Suspicious Link Click" (High) |
| 8 | File Exfiltration | `new File()` + file input change event with payload file | `security.fileUpload` logged |
| 9 | JS Error / Crash | `eval('syntax error !!!')` to trigger a JS error event | `security.jsError` → "Exploit Crash Signature" (Medium) |

The simulator page includes a hacker-style green-on-black terminal log panel that shows real-time output as each attack fires. This makes the demonstration of detection capability immediately visual and satisfying during a presentation.

> **📷 SCREENSHOT PLACEHOLDER — Figure 5.6:** Insert a screenshot of the attack simulator HTML page as it appears in Chrome, with the terminal log showing output from several completed attack simulations.

---

## 5.8 Setup and Installation Script

The `setup.ps1` PowerShell script automates the entire setup process in five steps:

1. **Environment verification:** Checks that Python is installed and accessible via `python --version`. Fails fast with a helpful error if Python is not found.

2. **Extension ID collection:** Prompts the user to paste their extension's unique ID (obtained from `chrome://extensions/`). This ID is validated for non-empty content.

3. **Storage directory creation:** Creates `~/.openbdr/` if it does not exist.

4. **Native host manifest generation:** Writes a JSON manifest file to `native_host/com.openbdr.host.json` with the correct path to `openbdr_host.bat` and the provided extension ID in the `allowed_origins` array. Uses BOM-less UTF-8 encoding (required by Chrome's manifest parser).

5. **Registry registration:** Writes the manifest path to the Windows Registry under:
   - `HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.openbdr.host`
   - `HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\com.openbdr.host`
   - `HKCU:\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\com.openbdr.host`

   The script handles the case where one or more of these browsers is not installed — it skips the corresponding registry key with a gray "skipping" message rather than failing.

The use of `HKCU` (current user) rather than `HKLM` (local machine) is a deliberate privilege design: the setup script does not require administrator elevation, making it deployable by regular users without IT intervention.

> **📷 SCREENSHOT PLACEHOLDER:** Insert a screenshot of the PowerShell terminal after `setup.ps1` completes successfully, showing the green "[+]" completion messages and the final "CONNECTION ESTABLISHED!" banner.
