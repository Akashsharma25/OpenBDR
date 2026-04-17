# OpenBDR — Deep Technical Analysis

> **Project**: OpenBDR (Open Browser Detection & Response)  
> **Author**: Ishan Patel  
> **Repo**: [ishan3299/OpenBDR](https://github.com/ishan3299/OpenBDR)  
> **Stack**: Chrome MV3 Extension (JS) + Python Native Host + SQLite  
> **Total LOC**: ~2,450 across 10 source files  
> **Git History**: 12 commits — shows genuine iterative development

---

## 1. Executive Summary

OpenBDR is a **Manifest V3 Chromium browser extension** that acts as a security telemetry sensor. It collects browser-side security events (navigation, DOM mutations, downloads, form submissions, clipboard access, etc.) and persists them to a **local SQLite database** via Chrome's **Native Messaging** protocol. The concept positions it as an open-source equivalent of commercial BDR (Browser Detection & Response) tools like Island Security or Talon Cyber Security.

### Verdict: **Solid foundational project with genuine security engineering merit**

| Dimension | Score | Notes |
|---|---|---|
| **Architecture** | ⭐⭐⭐⭐ | Clean 3-tier pipeline with proper separation |
| **Code Quality** | ⭐⭐⭐⭐ | Well-documented, consistent patterns, good error handling |
| **Security Coverage** | ⭐⭐⭐⭐ | Comprehensive event taxonomy (~30 event types) |
| **Performance Engineering** | ⭐⭐⭐⭐ | Thoughtful throttling, batching, WAL mode |
| **Production Readiness** | ⭐⭐½ | No tests, no CI, some edge cases unhandled |
| **Academic Presentation Value** | ⭐⭐⭐⭐⭐ | Excellent scope for a final-year project |

---

## 2. Architecture Review

### Data Flow Pipeline

```mermaid
graph LR
    A["Content Script<br/>(Page Context)"] -->|chrome.runtime.sendMessage| B["Service Worker<br/>(Background Hub)"]
    B -->|nativeLogger.log| C["Native Logger<br/>(JS Client)"]
    C -->|chrome.runtime.connectNative| D["Python Host<br/>(openbdr_host.py)"]
    D -->|SQLite INSERT| E["openbdr.db<br/>(~/.openbdr/)"]
    B -->|dispatchLog| C
    F["Chrome APIs<br/>(tabs, webRequest, etc.)"] --> B
```

### Component Breakdown

| Component | File | LOC | Role |
|---|---|---|---|
| **Service Worker** | [service-worker.js](file:///d:/OpenBDR/background/service-worker.js) | 653 | Central event hub — listens to all Chrome API events |
| **Content Script** | [content-script.js](file:///d:/OpenBDR/content/content-script.js) | 491 | DOM-level monitoring injected into every page |
| **Native Logger** | [native-logger.js](file:///d:/OpenBDR/lib/native-logger.js) | 349 | JS client for the Native Messaging bridge |
| **Telemetry** | [telemetry.js](file:///d:/OpenBDR/lib/telemetry.js) | 190 | Browser/OS fingerprinting |
| **Utilities** | [utils.js](file:///d:/OpenBDR/lib/utils.js) | 262 | URL parsing, suspicious pattern detection, sanitization |
| **Python Host** | [openbdr_host.py](file:///d:/OpenBDR/native_host/openbdr_host.py) | 323 | Native messaging receiver → SQLite writer |
| **Popup UI** | [popup.html](file:///d:/OpenBDR/popup/popup.html) + [popup.js](file:///d:/OpenBDR/popup/popup.js) | 512 | Dashboard popup for stats & settings |
| **Setup** | [setup.ps1](file:///d:/OpenBDR/setup.ps1) + [install.ps1](file:///d:/OpenBDR/native_host/install.ps1) | 202 | Windows registry + native host registration |

---

## 3. What's Done Well

### 3.1 Mature Event Taxonomy (~30 Event Types)
The project captures a genuinely comprehensive set of security-relevant browser events:

| Category | Events Captured | Security Value |
|---|---|---|
| **Navigation** | `beforeNavigate`, `committed`, `completed`, `error`, `domContentLoaded`, `historyStateUpdated`, `referenceFragmentUpdated`, `linkClick` | Phishing redirect chains, SPA URL spoofing |
| **Web Requests** | `beforeRequest`, `headersReceived`, `completed`, `error`, `redirect` | C2 beaconing, suspicious outbound calls |
| **DOM Mutations** | `scriptInjected`, `iframeInjected`, `pluginInjected`, `formInjected`, `attributeChanged` | XSS payload injection, cryptomining |
| **Security** | `formSubmit`, `clipboardCopy/Paste`, `fileUpload`, `cspViolation`, `mixedContent`, `jsError`, `documentWrite` | Credential harvesting, data exfiltration |
| **Downloads** | `created`, `changed` | Malware delivery, drive-by downloads |
| **Extensions** | `installed`, `enabled`, `disabled`, `uninstalled` | Malicious extension sideloading |
| **Activity** | `keyboardActivity`, `focus/blur`, `visibilityChange` | Behavioral anomaly detection |

> [!TIP]
> This event coverage is on par with commercial BDR products. For an academic project, it's exceptional.

### 3.2 Smart Performance Engineering

The codebase shows deliberate thought about **not destroying browser performance**:

1. **Content Script Buffering** — Events are batched (max 20) and flushed every 2 seconds or on page unload. Not fire-and-forget per event.
2. **Attribute Change Throttling** — A 5-second cooldown prevents logging identical DOM attribute mutations repeatedly (common in React/Angular apps).
3. **Web Request Type Filtering** — Only security-relevant types are captured (`main_frame`, `sub_frame`, `script`, `xmlhttprequest`, `ping`, `websocket`), ignoring `image`, `stylesheet`, `font`.
4. **24-hour Environment Throttle** — Full browser/OS fingerprinting runs once per day, not on every service worker wake.
5. **SQLite WAL Mode** — The Python host enables Write-Ahead Logging for better write concurrency.
6. **Batched Commits** — Events are committed in groups of 10, not per-INSERT.

### 3.3 Robust Error Handling & Resilience

- **Extension Context Invalidation** — Content script checks `chrome.runtime.id` before messaging and gracefully handles `Extension context invalidated` errors.
- **Native Host Reconnection** — Exponential backoff reconnect (2s, 4s, 6s) with a max of 3 attempts.
- **In-Memory Buffering** — When the native host is disconnected, events are buffered in JS memory (capped at 1000) and flushed on reconnect.
- **Crash Recovery** — State file (`~/.openbdr/state.json`) persists `lastEventId` for recovery.

### 3.4 Privacy-Conscious Design

- **Payload Sanitization** — `sanitizePayload()` recursively redacts any key containing `password`, `token`, `secret`, `key`, `auth`, `credential`.
- **No Keystroke Logging** — Keyboard monitoring only counts keypresses per 30-second interval, never captures actual keys.
- **Form Field Types Only** — Form submissions log field types and names, never values.
- **Local-Only Storage** — No network exfiltration; all data stays in `~/.openbdr/openbdr.db`.

### 3.5 Clean Code Quality

- **Consistent documentation** — Every function has JSDoc comments explaining *security relevance*.
- **Section separators** — The `========` block comments make the massive service worker navigable.
- **Single-responsibility modules** — Utils, telemetry, logging, and event handling are properly separated.

---

## 4. Issues & Weaknesses

### 4.1 Critical Issues

> [!CAUTION]
> **XSS via innerHTML in popup.js** — The popup renders `stats.dbFile` and `stats.eventTypes` directly into innerHTML without sanitization. If a malicious native host response contained `<img src=x onerror=alert(1)>` in the `dbFile` field, it would execute in the extension's popup context.

```javascript
// popup.js:65 — Unsanitized template literal injection
contentEl.innerHTML = `
    <div class="path">${stats.dbFile || '~/.openbdr/openbdr.db'}</div>
`;
```

> [!WARNING]
> **Duplicate setup scripts** — Both `setup.ps1` (root) and `native_host/install.ps1` do nearly the same thing (check Python, ask for Extension ID, create manifest, register in Windows Registry). The `install.ps1` is legacy and uses `.py` as the path while `setup.ps1` correctly uses `.bat`. This will confuse users.

> [!WARNING]
> **`web_accessible_resources` exposing lib scripts** — The manifest makes `lib/*.js` accessible to all web pages. This means any page can load `utils.js` and inspect your `SUSPICIOUS_PATTERNS` and `SUSPICIOUS_TLDS` lists, or probe for the extension's presence via resource timing attacks.

### 4.2 Design Gaps

| Gap | Impact | Difficulty to Fix |
|---|---|---|
| **No log rotation / DB size management** | SQLite will grow unbounded; a heavy browsing session can produce 50K+ events/day | Medium — add time-based partitioning or VACUUM/DELETE policies |
| **No export/query mechanism** | Users can't extract data without directly querying SQLite | Low — add a JSONL export command to the native host |
| **No SIEM integration pipeline** | README claims "SIEM-ready" but there's no actual forwarder, syslog output, or Splunk/KQL templates | High — would need a companion service |
| **No automated tests** | Zero unit or integration tests | Medium |
| **No Firefox support** | Manifest V3 is Chrome-only; Firefox uses MV2-compatible WebExtensions | High — significant manifest & API changes |
| **`extractDomain()` is naive** | Doesn't handle ccTLDs like `.co.uk`, `.com.au` | Low — use a Public Suffix List library |
| **No rate limiting on webRequest logging** | A page loading 200 XHRs will generate 600+ events (beforeRequest + headersReceived + completed) | Medium |

### 4.3 Minor Issues

- **`openbdr_host.py` line 99** uses `log_error()` for a success message ("SQLite database initialized") — semantic mismatch.
- **`native-logger.js:252`** — Buffer truncation uses `slice(-500)` which silently drops the first 500 events without any log or alert.
- **`content-script.js` memory leak potential** — `attributeLogHistory` Map caps at 100 entries but uses FIFO deletion of the oldest *key*, not the oldest *timestamp*. Under heavy mutation, it could thrash.
- **Git history** shows a flip-flop between IndexedDB and Native Messaging approaches (commit `046c99c` → `52f20f7`), which is normal development but means some dead code paths may linger.

---

## 5. Codebase Statistics

```
File Type      Files    Lines    Bytes
─────────────────────────────────────
JavaScript       6     2,043   74,318
Python           1       323   11,424
HTML             1       374    9,342
PowerShell       2       202    7,424
JSON/Config      2       118    1,899
─────────────────────────────────────
TOTAL           12     3,060  104,407
```

---

## 6. How It Compares

| Feature | OpenBDR | CrowdStrike Falcon Browser | Island Enterprise Browser |
|---|---|---|---|
| Event taxonomy | ~30 types ✅ | 50+ types | 100+ types |
| Local storage | SQLite ✅ | Cloud-first | Cloud-first |
| Native messaging bridge | ✅ | N/A (kernel agent) | N/A (custom Chromium) |
| Suspicious URL detection | Regex-based ✅ | ML-based | ML + threat intel |
| Data exfiltration | None (local-only) ✅ | Cloud upload | Cloud upload |
| Extension install tracking | ✅ | ✅ | ✅ |
| DOM mutation monitoring | ✅ | Limited | ✅ |
| CSP violation tracking | ✅ | ✅ | ✅ |
| Open source | ✅ | ❌ | ❌ |
| Cost | Free | $$$ | $$$ |

> [!NOTE]
> OpenBDR won't compete with commercial tools, but it fills a real gap: **there is no popular open-source BDR tool**. The closest is [AbuseHelper](https://github.com/abusesa/abusehelper) which is server-side only. OpenBDR's positioning is unique.

---

## 7. Strategic Recommendations

### For Academic Submission

1. **Add sample KQL/Splunk queries** that demonstrate how the JSONL data would be used in a real SOC. Even 5-10 detection rules would massively strengthen the "enterprise-grade" claim.
2. **Include a threat scenario walkthrough** — e.g., "Here's how OpenBDR would detect a credential phishing attack" with actual log output.
3. **Add a system architecture diagram** to the README or report (the Mermaid diagram above would work).
4. **Fix the innerHTML XSS** — evaluators familiar with security will spot this immediately.

### For Production Viability

1. **Database rotation** — Implement daily/weekly partitioning or a configurable retention policy (DELETE where timestamp < X).
2. **Query API** — Add a `QUERY` message type to the native host so the popup (or a future dashboard) can run filtered searches.
3. **Event enrichment** — Cross-reference URLs against public threat intel feeds (VirusTotal, URLhaus) at query time.
4. **CI/CD pipeline** — Add ESLint, a basic test suite, and GitHub Actions for linting + extension zipping.
5. **Chrome Web Store publishing** — The manifest and permissions are CWS-compatible. Publishing would validate the extension against Google's security review.

---

## 8. Bottom Line

OpenBDR is a **well-engineered, well-scoped academic project** that demonstrates genuine understanding of:
- Browser security architecture (MV3, content scripts, service workers)
- Native messaging protocol design (stdin/stdout binary framing)
- Performance-conscious telemetry collection (batching, throttling, WAL)
- Privacy engineering (redaction, no keystroke capture, local-only)

The git history (12 commits) shows real iterative problem-solving — fighting with storage quotas, service worker lifecycle, IndexedDB vs SQLite tradeoffs — which is exactly what evaluators want to see.

The main gap is **the "last mile"** — turning collected data into actionable security insights. Right now, data goes into SQLite but there's no built-in way to query, alert, or visualize it. Adding even a basic "recent suspicious events" panel to the popup would close this loop significantly.

**For a final-year project: this is strong.** The concept is novel (no other open-source BDR exists), the implementation is clean, and the security engineering decisions are defensible.
