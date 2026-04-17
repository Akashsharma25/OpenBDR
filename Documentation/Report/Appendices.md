# Appendix A — MITRE ATT&CK Mapping Table

This appendix provides the complete mapping between OpenBDR event types and MITRE ATT&CK technique identifiers. The mapping covers fifteen event types across nine distinct technique IDs.

---

## Table A.1 — Complete MITRE ATT&CK Event Mapping

| OpenBDR Event Type | MITRE Technique ID | Technique Name | Tactic | Severity |
|---|---|---|---|---|
| `dom.scriptInjected` | T1059.007 | Command & Scripting Interpreter: JavaScript | Execution | Critical |
| `dom.pluginInjected` | T1203 | Exploitation for Client Execution | Execution | Critical |
| `dom.iframeInjected` | T1185 | Browser Session Hijacking | Collection | High |
| `security.documentWrite` | T1059.007 | XSS via Document.Write | Execution | Critical |
| `security.documentWriteln` | T1059.007 | XSS via Document.Writeln | Execution | Critical |
| `security.formSubmit` | T1056.004 | Credential API Hooking | Credential Access | High |
| `security.clipboardCopy` | T1115 | Clipboard Data | Collection | Medium |
| `security.clipboardPaste` | T1115 | Clipboard Data | Collection | Medium |
| `security.clipboardCut` | T1115 | Clipboard Data | Collection | Medium |
| `security.fileUpload` | T1041 | Exfiltration Over C2 Channel | Exfiltration | High |
| `security.cspViolation` | T1027 | Obfuscated Files or Information | Defense Evasion | Medium |
| `security.jsError` | T1203 | Exploitation for Client Execution | Execution | Medium |
| `security.mixedContent` | T1557 | Adversary-in-the-Middle | Collection | Medium |
| `navigation.linkClick` | T1204.001 | User Execution: Malicious Link | Execution | Medium |
| `downloads.created` | T1105 | Ingress Tool Transfer | Command & Control | High |

---

## ATT&CK Tactic Distribution

| Tactic | Techniques Covered | Event Types |
|---|---|---|
| Execution | T1059.007, T1203, T1204.001 | scriptInjected, documentWrite, documentWriteln, pluginInjected, jsError, linkClick |
| Collection | T1185, T1115, T1557 | iframeInjected, clipboard (3 types), mixedContent |
| Credential Access | T1056.004 | formSubmit |
| Exfiltration | T1041 | fileUpload |
| Command & Control | T1105 | downloads.created |
| Defense Evasion | T1027 | cspViolation |

---

## Detection Logic Summary

For each technique, the detection rules applied in `detect_threats()` are:

### T1059.007 — JavaScript Execution
- **Trigger:** `security.documentWrite` or `security.documentWriteln` where `contentLength > 100`
- **Rationale:** Legitimate sites seldom use `document.write` for large content blocks; this pattern is a common XSS delivery mechanism.

### T1203 — Exploitation for Client Execution (Plugin)
- **Trigger:** Any `dom.pluginInjected` event
- **Rationale:** The `<OBJECT>` and `<EMBED>` elements are almost exclusively used by legacy exploit kits on modern web pages. Any dynamic injection is worth flagging as Critical.

### T1203 — Exploitation for Client Execution (JS Error)
- **Trigger:** Any `security.jsError` event
- **Rationale:** Unexpected JavaScript exceptions can be signatures of exploit payloads that crash before or after execution. The severity is lower (Medium) as many legitimate sites trigger JS errors.

### T1185 — Browser Session Hijacking
- **Trigger:** `dom.iframeInjected` (logged, not alerted by default — can be escalated with `hidden: true` rule)
- **Rationale:** Hidden iframes are used to silently load session hijacking payloads.

### T1056.004 — Credential API Hooking
- **Trigger:** `security.formSubmit` where `hasPasswordField === true`
- **Rationale:** Any password-containing form submission is worth logging. The alert fires for all such events; cross-site submissions are additionally flagged.

### T1115 — Clipboard Data
- **Trigger:** Any of `security.clipboardCopy`, `security.clipboardPaste`, `security.clipboardCut`
- **Rationale:** Clipboard access is used in credential theft and cryptocurrency address replacement attacks. Logged for audit; alert thresholds can be configured.

### T1041 — Exfiltration Over C2 Channel
- **Trigger:** `security.fileUpload`
- **Rationale:** File uploads to foreign origins are a data exfiltration vector. Logged; dedicated alert rule is a planned enhancement.

### T1027 — Obfuscated Files or Information
- **Trigger:** Any `security.cspViolation`
- **Rationale:** CSP violations indicate scripts or resources being loaded from unauthorized origins, often because an obfuscated payload tried to phone home.

### T1557 — Adversary-in-the-Middle
- **Trigger:** Any `security.mixedContent`
- **Rationale:** HTTP resources loaded on HTTPS pages can be intercepted by a network-level MITM attacker.

### T1204.001 — User Execution: Malicious Link
- **Trigger:** `navigation.linkClick` where `isSuspicious === true`
- **Suspicious conditions:** `href` starts with `javascript:`, starts with `data:`, or contains `base64`

### T1105 — Ingress Tool Transfer
- **Trigger:** `downloads.created` where filename ends in `.exe`, `.bat`, `.ps1`, `.vbs`, `.scr`, `.msi`, `.hta`, or `.cmd`
- **Rationale:** Executable file downloads from web pages are the primary dropper delivery mechanism.

---

---

# Appendix B — Source File Reference

This appendix provides a quick reference for all source files in the project, their purpose, and approximate line counts.

## Table B.1 — Source File Inventory

| File Path | Language | Lines | Primary Purpose |
|---|---|---|---|
| `manifest.json` | JSON | 53 | Extension metadata, permissions, component declarations |
| `background/service-worker.js` | JavaScript | 824 | Central event hub, Chrome API listeners, sanitization pipeline |
| `content/content-script.js` | JavaScript | 504 | DOM mutation observer, page-level event monitors |
| `lib/native-logger.js` | JavaScript | ~349 | Native messaging client, promise correlation, buffer management |
| `lib/utils.js` | JavaScript | ~262 | URL parsing, suspicious pattern detection, payload sanitization utilities |
| `lib/telemetry.js` | JavaScript | ~190 | Browser and OS environment fingerprinting |
| `popup/popup.html` | HTML | ~80 | Extension toolbar popup markup |
| `popup/popup.js` | JavaScript | ~432 | Popup UI logic — status display, stats, session clear |
| `native_host/openbdr_host.py` | Python | 405 | Native messaging receiver, SQLite writer, session management |
| `native_host/openbdr_host.bat` | Batch | 3 | Windows wrapper that Chrome spawns to launch the .py file |
| `dashboard/app.py` | Python | 290 | Streamlit threat dashboard — MITRE mapping, alerts, charts |
| `dashboard/requirements.txt` | Text | 3 | Python dependency declarations |
| `setup.ps1` | PowerShell | 98 | One-click setup, manifest generation, registry registration |
| `test_host.py` | Python | ~80 | Native host protocol unit tester |
| `simulation/attack_simulator.html` | HTML | ~374 | Nine browser attack simulation scenarios |

**Total lines of code:** approximately 3,947 across 15 source files.

---

## Table B.2 — Key Constants Reference

| Constant | File | Value | Purpose |
|---|---|---|---|
| `FLUSH_BATCH_SIZE` | `openbdr_host.py` | 10 | SQLite commit batch size |
| `MAX_BUFFER_SIZE` | `service-worker.js` | 500 | In-memory event buffer cap (service worker) |
| `MAX_BUFFER_SIZE` | `content-script.js` | 200 | In-memory event buffer cap (content script) |
| `FLUSH_INTERVAL_MS` | `content-script.js` | 2000 | Content script flush interval (2 seconds) |
| `MAX_DISPATCH_RETRIES` | `service-worker.js` | 3 | Retry attempts per dispatchLog call |
| `HEARTBEAT_PERIOD_MINUTES` | `service-worker.js` | 1 | MV3 heartbeat alarm interval |
| `LOG_LEVEL` | `service-worker.js` | `'warn'` | Minimum log level for console output |
| `SCHEMA_VERSION` | `service-worker.js` | 1 | Event schema version stamp |
| `cleanup days` | `openbdr_host.py` | 30 | Days before old events are purged |
| `DB_PATH` | `dashboard/app.py` | `~/.openbdr/openbdr.db` | SQLite file location |

---

---

# Appendix C — Setup and Deployment Guide

This appendix provides a consolidated step-by-step deployment guide intended for someone setting up OpenBDR from scratch on a Windows machine with no prior familiarity with the project.

---

## Prerequisites Checklist

Before starting, confirm the following:

- [ ] **Google Chrome** is installed (version 109 or later)
- [ ] **Python 3.9 or later** is installed. Verify: open Command Prompt and type `python --version`. If it returns `Python 3.x.x`, you are good.
- [ ] **pip** is available. Verify: `pip --version`
- [ ] You have a terminal open (PowerShell recommended) with its working directory set to the `OpenBDR` project folder.

---

## Step 1 — Load the Extension into Chrome

1. Open Chrome and navigate to `chrome://extensions/`
2. In the top-right corner, enable **Developer mode** (toggle switch).
3. Click **"Load unpacked"** and select the `OpenBDR` folder (the folder that contains `manifest.json`).
4. The extension will appear in the list with a name of **"OpenBDR - Browser Detection & Response"**.
5. **IMPORTANT:** Copy the **Extension ID** shown below the extension name. It is a 32-character string of lowercase letters (e.g., `abcdefghijklmnopqrstuvwxyzabcdef`). You will need this in Step 2.

> **📷 SCREENSHOT PLACEHOLDER:** Insert a screenshot of the `chrome://extensions/` page with the OpenBDR extension loaded and the Extension ID highlighted.

---

## Step 2 — Run the Setup Script

1. Open **PowerShell** (not Command Prompt — PowerShell is required for Registry operations).
2. Navigate to the `OpenBDR` folder: `cd D:\OpenBDR` (adjust path as needed).
3. Run the setup script:
   ```powershell
   .\setup.ps1
   ```
4. When prompted, **paste the Extension ID** you copied in Step 1 and press Enter.
5. The script will:
   - Verify Python is installed ✅
   - Create the `~/.openbdr/` configuration directory ✅
   - Generate `native_host/com.openbdr.host.json` with your Extension ID ✅
   - Register the native host in the Windows Registry for Chrome (and Edge/Brave if installed) ✅
6. You should see a green **"CONNECTION ESTABLISHED!"** banner when complete.

---

## Step 3 — Reload the Extension

After running `setup.ps1`, the extension must be reloaded so Chrome picks up the new native host registration:

1. Return to `chrome://extensions/`
2. Click the **reload icon** (circular arrow ↺) on the OpenBDR card.
3. Click the OpenBDR icon in your Chrome toolbar (puzzle piece icon → OpenBDR).
4. The popup should show **"● SQLite (Connected)"** in green.

> **📷 SCREENSHOT PLACEHOLDER:** Insert a screenshot of the extension popup showing "● SQLite (Connected)" status.

---

## Step 4 — Install Dashboard Dependencies

```powershell
pip install -r dashboard/requirements.txt
```

This installs Streamlit, Plotly, and Pandas. Depending on your connection speed, this takes 30–90 seconds.

---

## Step 5 — Launch the Dashboard

```powershell
streamlit run dashboard/app.py
```

Streamlit will automatically open the dashboard in a new browser tab at `http://localhost:8501`. The dashboard will show "No telemetry data found" until you generate some events.

> **📷 SCREENSHOT PLACEHOLDER:** Insert a screenshot of the Streamlit dashboard at first launch (empty state with the "No telemetry data" warning message).

---

## Step 6 — Generate Test Events with the Attack Simulator

1. Open `simulation/attack_simulator.html` directly in Chrome. You can do this by:
   - Pressing `Ctrl+O` in Chrome and selecting the file
   - OR dragging the file from Explorer into a Chrome tab
2. The Attack Simulator page will load with nine colored buttons.
3. Click each button to simulate an attack scenario. Observe the terminal log panel on the right side of the page.
4. Switch to the Streamlit dashboard tab. Within 5–10 seconds, threat alerts will appear.

---

## Troubleshooting

| Symptom | Likely Cause | Fix |
|---|---|---|
| Popup shows "● Disconnected" | `setup.ps1` was not run, or extension was not reloaded after setup | Re-run `setup.ps1`, reload extension |
| Dashboard shows "No telemetry data" | Native host not running (extension disconnected) | Fix connection issue first; the DB file won't exist until a session starts |
| `streamlit: command not found` | Streamlit not installed or pip's Scripts folder not in PATH | `pip install streamlit`, then restart PowerShell |
| `setup.ps1: execution policy` error | PowerShell execution policy blocking script | Run: `Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned` |
| Popup shows Connected but no events appear | Extension was not reloaded after `setup.ps1` | Go to `chrome://extensions/` and click the reload arrow |

---

---

# Appendix D — Glossary of Technical Terms

| Term | Definition |
|---|---|
| **BDR (Browser Detection and Response)** | A security product category focused on detecting and responding to threats within browser sessions specifically, analogous to EDR but operating at the browser layer rather than OS layer. |
| **Content Script** | A JavaScript file that Chrome injects into web pages as part of an extension. It runs in the page's context and can access the DOM, but communicates with the extension's service worker via message passing. |
| **CSP (Content Security Policy)** | An HTTP response header that instructs the browser which scripts, styles, and other resources are permitted to load on a page. Violations indicate that something tried to load a resource from an unauthorized origin. |
| **DOM (Document Object Model)** | The browser's programmatic representation of a web page's HTML structure as a tree of objects. DOM mutations refer to changes to this tree — adding, removing, or modifying elements. |
| **EDR (Endpoint Detection and Response)** | A security product that monitors endpoint devices (computers) for threat indicators by collecting telemetry from the operating system layer. |
| **HMAC** | Hash-based Message Authentication Code — a cryptographic technique for verifying both the integrity and authenticity of a message. |
| **IPC (Inter-Process Communication)** | Mechanisms by which separate processes on the same machine exchange data. Chrome's native messaging uses stdin/stdout as an IPC channel. |
| **LOC (Lines of Code)** | A rough measure of software size — total count of non-blank, non-comment source lines. |
| **Manifest V3 (MV3)** | The current Chrome extension platform specification, replacing the older Manifest V2. Key changes include service workers instead of persistent background pages and declarative network request handling. |
| **MITRE ATT&CK** | A comprehensive knowledge base of adversary tactics, techniques, and procedures (TTPs) based on real-world observation. Used as a standard vocabulary for describing and categorizing cyber threats. |
| **MutationObserver** | A JavaScript Web API that watches for changes to the DOM tree and fires a callback when specified mutations (additions, deletions, attribute changes) occur. |
| **Native Messaging** | A Chrome extension API that allows an extension to communicate with a locally installed native application using a binary IPC protocol over stdin/stdout. |
| **Service Worker** | A background JavaScript worker that Chrome runs separately from any tab. In Manifest V3 extensions, the service worker replaces the persistent background page and can be terminated by Chrome when idle. |
| **SIEM (Security Information and Event Management)** | A platform that aggregates, correlates, and analyzes security events from multiple sources to detect threats across an environment. |
| **SOC (Security Operations Center)** | A team of security analysts responsible for monitoring, detecting, investigating, and responding to security incidents. |
| **SQLite** | A self-contained, serverless SQL database engine that stores data in a single file. Widely used in embedded applications, mobile devices, and development environments. |
| **Telemetry** | Automatic collection and transmission of data about a system's operation or state for analysis. In security, telemetry refers to structured event data collected from endpoints. |
| **WAL (Write-Ahead Logging)** | A SQLite performance mode where changes are written to a separate log file first, enabling concurrent reads while writes are in progress and providing better crash resilience. |
| **XSS (Cross-Site Scripting)** | A class of web vulnerability where an attacker injects malicious scripts into pages viewed by other users, typically by exploiting insufficient input sanitization. |
| **Zombie Process** | An OS process that has terminated but whose entry remains in the process table because no parent process has read its exit status. In this project's context, orphaned Python native host processes that Chris failed to properly terminate. |
