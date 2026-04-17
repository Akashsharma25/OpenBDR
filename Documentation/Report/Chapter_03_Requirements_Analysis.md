# Chapter 3 — Requirements Analysis

---

## 3.1 Stakeholder Analysis

Before writing a single line of code, it is worth being clear about who this project is actually for. Different stakeholders have different success criteria, and a tool that optimizes for one group at the expense of another tends to satisfy nobody.

**Primary Stakeholder — Security Analysts and Researchers**
This is the core audience. A security analyst using OpenBDR needs reliable, structured telemetry data, fast enough to be actionable, rich enough to reconstruct what happened during a security incident, and organized in a way that fits existing analytical workflows (MITRE ATT&CK mapping, timeline reconstruction, filter by event type). They need trust in the data — if the tool drops events silently or garbles timestamps, it is worse than useless.

**Secondary Stakeholder — System Administrators / IT Teams**
Someone has to deploy and maintain the tool. For them, the critical requirements are: straightforward installation, minimal system impact, no network dependencies, and reliable long-term operation. A tool that requires weekly babysitting or that crashes the browser when the native host is unavailable will be uninstalled.

**Tertiary Stakeholder — Academic Evaluators**
For the purpose of this project, the academic evaluators are a relevant stakeholder group. They are looking for: clear problem framing, a defensible design with proper justification, working demonstration capability, and evidence of genuine engineering effort rather than shallow surface assembly.

---

## 3.2 Functional Requirements

The functional requirements below were derived from the problem statement and stakeholder needs. Each is assigned a priority: **Must Have (M)**, **Should Have (S)**, or **Could Have (C)**.

### Table 3.1 — Functional Requirements

| ID | Requirement | Priority | Rationale |
|---|---|---|---|
| FR-01 | The system shall collect DOM mutation events including script injection, iframe injection, plugin injection, and form injection | M | Core detection coverage for web-based attacks |
| FR-02 | The system shall monitor form submission events and capture field types (not values) | M | Credential harvesting detection |
| FR-03 | The system shall monitor clipboard copy, cut, and paste events | M | Clipboard hijacking detection |
| FR-04 | The system shall monitor navigation events including URL transitions, redirect chains, and history state updates | M | Phishing redirect chain detection |
| FR-05 | The system shall monitor web request events for security-relevant resource types | M | C2 beaconing and exfiltration detection |
| FR-06 | The system shall monitor file download events and classify files by extension danger level | M | Malware delivery detection |
| FR-07 | The system shall monitor browser extension installation, enablement, and removal events | M | Malicious extension sideloading detection |
| FR-08 | The system shall monitor CSP violation events | S | XSS and policy bypass detection |
| FR-09 | The system shall monitor JavaScript error events | S | Exploit crash signature detection |
| FR-10 | The system shall monitor mixed content (HTTP resources on HTTPS pages) | S | MITM and downgrade attack detection |
| FR-11 | The system shall monitor dangerous API usage (document.write, document.writeln) | S | XSS vector detection |
| FR-12 | The system shall persist all collected events to a local SQLite database | M | Permanent forensic record |
| FR-13 | The system shall support batch event writes with configurable commit intervals | S | Performance optimization |
| FR-14 | The system shall automatically purge events older than 30 days | S | Storage management |
| FR-15 | The system shall provide a session wipe mechanism to clear the database | M | Demo and privacy reset capability |
| FR-16 | The system shall provide a real-time visual dashboard with threat alerts | M | Analyst-facing interface |
| FR-17 | The system shall map detected events to MITRE ATT&CK technique identifiers | S | Security intelligence context |
| FR-18 | The system shall apply at least five automated threat detection rules | S | Actionable alert generation |
| FR-19 | The system shall provide a popup UI showing connection status and event statistics | M | Operator visibility |
| FR-20 | The system shall provide a setup script that automates native host registration | M | Deployment usability |
| FR-21 | The system shall provide an attack simulation module for test and demo purposes | S | Validation and demonstration |
| FR-22 | All data shall remain local — no external network transmission of telemetry | M | Privacy and data residency |

---

## 3.3 Non-Functional Requirements

Non-functional requirements define the quality attributes the system must exhibit, and they turned out to be just as challenging to satisfy as the functional ones.

### NFR-01: Performance
The extension must not measurably degrade normal browser performance. Specifically:
- CPU overhead from the extension during ordinary browsing must remain below **3% of a single CPU core** on average.
- Memory usage of the service worker and content script combined must remain below **50 MB** during a typical session.
- Page load time for an average web page must not increase by more than **50 ms** attributable to the extension.

The performance engineering decisions in the implementation (event batching, throttling, WAL mode, web request type filtering) were all driven by this requirement.

### NFR-02: Reliability
- The extension must handle service worker suspension gracefully without losing events (in-memory buffering required).
- The extension must handle native host disconnections gracefully with exponential backoff reconnection.
- Events must never be silently lost — if the buffer is full, the oldest event is explicitly evicted and a warning is logged.
- The SQLite database must survive browser crashes without corruption (WAL mode provides this guarantee).

### NFR-03: Privacy
- No event payload may contain raw user-typed values (passwords, form field contents, actual keystrokes).
- Keyboard monitoring must be limited to keystroke *count* per interval, never individual key identity.
- URL logging must strip authentication credentials and sensitive query parameters (tokens, API keys) before storing.
- No telemetry data may be transmitted outside the local machine under any circumstance.

### NFR-04: Security
- The extension must not introduce XSS vulnerabilities in its own popup UI (all dynamic content must be sanitized before DOM insertion).
- The extension must not expose its internal resource files to external web pages via `web_accessible_resources`.
- The native messaging channel must be restricted to accepting messages only from the extension's own extension ID.
- The SQLite database path must be validated before use to prevent path traversal attacks.

### NFR-05: Usability
- A first-time setup should be completable by a technically literate user in under **10 minutes**, following the README.
- The dashboard should display meaningful data without requiring any manual SQL queries.
- The popup UI should show the connection status at all times — users must never be confused about whether the tool is running.

### NFR-06: Maintainability
- Each module (content script, service worker, native logger, native host, dashboard) must be independently understandable and modifiable.
- All functions must include documentation comments explaining their security relevance.
- Configuration constants must be centralized at the top of each file.

---

## 3.4 Technology Stack Selection

The technology selection for OpenBDR was not arbitrary. Each component was chosen based on concrete technical constraints and the tradeoffs between alternatives.

### Table 3.2 — Technology Stack with Justification

| Component | Technology Chosen | Alternatives Considered | Reason for Choice |
|---|---|---|---|
| Extension platform | Chrome Manifest V3 | Firefox WebExtensions MV2 | Chrome has dominant market share; MV3 is the current and future standard |
| Extension language | JavaScript (ES2022) | TypeScript | No build step needed; simpler for demonstration; Chrome's own extension APIs are JS-native |
| Persistence layer | SQLite via native messaging | Chrome's `storage.local` API; IndexedDB | `storage.local` has a 5MB default quota (too small); IndexedDB is in-browser only, invisible to external dashboards; SQLite is unlimited, queryable externally, well-understood by security analysts |
| Native host language | Python 3 | Node.js; Go; C++ | Python has excellent SQLite support (`sqlite3` stdlib), no compilation needed, easy to read and audit |
| Dashboard framework | Streamlit + Plotly | Flask + Chart.js; React | Streamlit allows a fully interactive data dashboard in ~100 LOC vs hundreds for React; Plotly integrates natively |
| IPC mechanism | Chrome Native Messaging | WebSockets; HTTP local server | Native messaging is the only IPC mechanism a Chrome extension can use to communicate with a local process without requiring network sockets or user-visible local servers |
| Database write mode | SQLite WAL mode | Default journal mode | WAL mode allows concurrent reads while writing, essential since the dashboard reads the same DB the native host writes to |
| Setup automation | PowerShell | CMD batch; Python script | PowerShell can handle Windows Registry operations, file creation, and path handling in a single script without additional dependencies |

### Rationale for SQLite over Browser Storage APIs

This particular decision deserves more explanation because it is central to the architecture. Chrome's `storage.local` API is the obvious first choice for an extension that needs to store data. It is simple, fast, and requires no additional infrastructure. However, it has a default storage quota of 5 MB (which can be raised to a higher limit with the `unlimitedStorage` permission, but is still subject to Chrome's garbage collection and is cleared when the extension is reinstalled). More critically, the data stored in `storage.local` is only accessible from within the extension itself — no external process can read it, which makes building an analytics dashboard impossible without going through additional extension-side IPC.

IndexedDB shares the same problem: it is browser-internal, not accessible from external processes.

SQLite solves both problems. It is a file on the filesystem — any process with appropriate permissions can read it. SQLite files are also the de facto standard storage format for security forensics data (mobile device forensics tools, browser history extractors, and many EDR tools all use SQLite). A security analyst who wants to run a custom SQL query against the data can do so directly with any SQLite browsing tool. It also scales without artificial quotas — a long browsing session generating fifty thousand events per day is not a problem for SQLite.

> **📷 CODE SNIPPET PLACEHOLDER:** Insert a screenshot or formatted block showing the SQLite WAL-mode initialization code from `openbdr_host.py` (lines 82–100) here.

### Rationale for Streamlit over a Web-Based Dashboard

Streamlit was chosen for the dashboard over the alternative of building a web application because it dramatically reduces implementation complexity for a data-analytics interface. With Streamlit:
- The entire dashboard, including charting, filtering, data tables, and auto-refresh is approximately 290 lines of Python.
- No HTML, CSS, or JavaScript is required beyond what Streamlit provides.
- SQLite integration requires two standard library imports (`sqlite3`, `pandas`).
- Auto-refresh can be implemented in three lines using `time.sleep()` and `st.rerun()`.

A React-based frontend with a Flask or FastAPI backend would provide more flexibility, but would require roughly four to five times as much code to produce a functionally equivalent result — an unreasonable cost for a proof-of-concept where dashboard polish is a secondary concern.
