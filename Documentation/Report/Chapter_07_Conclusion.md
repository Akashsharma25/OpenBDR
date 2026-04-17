# Chapter 7 — Conclusion and Future Work

---

## 7.1 Summary of Contributions

When this project started, the objective was to build something to fill a genuine gap — not just to build something. The browser blind spot in enterprise security is a well-known problem, but no open-source tool addressed it in any useful way. After months of development, that gap now has a concrete reference implementation.

The specific contributions of this project are:

**1. A working, open-source Browser Detection and Response framework.** OpenBDR is a fully functional Chromium Manifest V3 extension that collects security telemetry from the browser and persists it to a local SQLite database. The complete source code is available and documented. No comparable open-source tool existed before this project.

**2. A comprehensive browser security event taxonomy with 30+ event types.** The event taxonomy developed for this project covers seven categories of browser security events — navigation, DOM mutations, web requests, downloads, form activity, extension management, and behavioral signals. Each event type is documented with its security relevance and field schema.

**3. A production-quality native messaging pipeline.** The native logging architecture — with message correlation, exponential backoff reconnection, in-memory buffering, oldest-first eviction, and batched SQLite commits in WAL mode — handles the constraints of Chrome's MV3 service worker model correctly. The zombie host cleanup handles a Windows-specific Chrome behavior that is not documented in any official Chrome extension documentation.

**4. MITRE ATT&CK mappings for browser telemetry.** Fifteen browser event types are mapped to nine MITRE ATT&CK technique IDs, providing a standardized vocabulary for analyst use and demonstrating how browser telemetry integrates into a threat intelligence framework.

**5. Eight automated threat detection rules.** The detection engine implements rule-based detectors for the most impactful browser threat categories, with severity ratings and ATT&CK context attached to each alert.

**6. A nine-scenario browser attack simulator.** The attack simulator provides a controlled environment for testing detection coverage and demonstrating the tool's capability. It requires no external server or attacker infrastructure.

**7. A real-time threat dashboard.** The Streamlit dashboard provides a usable analyst interface with KPI metrics, a live threat feed, an activity timeline, an event distribution chart, a MITRE coverage matrix, and a filterable raw log explorer — in approximately 290 lines of Python.

Looking at the original objectives stated in Chapter 1.3, all eight objectives were met. The system detects all simulated threat categories with zero false negatives, operates within the performance budget defined in the non-functional requirements, and has been demonstrated end-to-end.

---

## 7.2 Future Enhancements

The current implementation is a proof-of-concept with genuine engineering depth, but it is clearly not a finished product. The honest assessment is that there are several areas where meaningful additional work would be required to take this from "impressive academic project" to "production-deployable tool."

### 7.2.1 Firefox and Cross-Browser Support

The most frequently requested extension to this project would be Firefox support. Firefox's WebExtensions API is mostly compatible with Chrome's, but several platform-specific adaptations are needed:

- Replace `chrome.storage.session` with a polyfill (Firefox doesn't support this API).
- Follow Firefox's different native host manifest file path convention (`~/.mozilla/native-messaging-hosts/` on Linux/Mac, or `%APPDATA%\Mozilla\NativeMessagingHosts\` on Windows).
- Handle subtle timing differences in `webNavigation` events that Firefox emits with slightly different sequencing.

The estimated effort would be 2–3 development days for a developer already familiar with the codebase.

### 7.2.2 Machine Learning Anomaly Detection

The current detection engine uses hand-written deterministic rules. This works well for obvious indicators (an `.exe` download is always suspicious), but it is poor at detecting subtle behavioral anomalies that don't match a clear rule — for example, an unusually high rate of cross-origin XHR requests over a 10-minute window, or a user visiting an unusual combination of domains in a session.

A meaningful improvement would be to implement a behavioral baseline model. The SQLite data is already structured well for this: time-bucketed event counts per eventType would feed directly into a simple statistical anomaly detector (z-score or isolation forest). Python's `scikit-learn` library makes the ML side straightforward; the harder part is defining the "baseline" window and choosing the right sensitivity threshold.

### 7.2.3 SIEM Integration

For OpenBDR to be useful in an enterprise SOC, security analysts need to see its data alongside events from other tools in their SIEM. The most immediately actionable integration would be:

- **JSONL export:** A CLI command that queries the SQLite database and writes events in JSONL format (one JSON object per line), which is the standard ingestion format for Splunk, Elastic, and many other SIEMs.
- **Splunk HEC forwarder:** A lightweight Python script that reads new events from SQLite and posts them to a Splunk HTTP Event Collector endpoint.
- **KQL/SPL correlation queries:** Sample queries in Kusto Query Language (Azure Sentinel) and Splunk Processing Language demonstrating how to detect credential phishing scenarios using OpenBDR data.

### 7.2.4 Export and Query Interface in the Native Host

Currently, the only way to query the collected data beyond the dashboard is to use a SQLite browser tool directly on the database file. Adding a `QUERY` command with richer filtering support (date range, AND/OR conditions, regex matching on payloads) to the native messaging protocol would make the data accessible from external scripts and automation tools without requiring direct SQLite access.

### 7.2.5 Enterprise Multi-Endpoint Aggregation

A deployed enterprise security tool needs to collect data from many endpoints and aggregate it in one place. The current architecture is inherently single-endpoint (data stays on the local machine). A natural extension would be:

- A lightweight Python agent that tails the local SQLite database and securely uploads new events to a central server.
- A central PostgreSQL or TimescaleDB database storing events from all endpoints.
- A multi-tenant version of the Streamlit dashboard (or migration to a Grafana-based interface for better scalability).

This is a significant architectural step beyond the current project's scope, but the local SQLite schema is already designed to be compatible with this upgrade — eventId uniqueness, session IDs, and tabId fields all make sense in a multi-endpoint context.

### 7.2.6 Threat Intelligence Enrichment

The current detection rules operate on raw browser events. A meaningful enhancement would be to cross-reference observed URLs against public threat intelligence feeds at query time:

- **URLhaus** (abuse.ch): Open API for checking URLs against known malware distribution sites.
- **Google Safe Browsing API**: Free (with registration) lookup for phishing and malware URLs.
- **VirusTotal**: Paid but widely available URL and file hash reputation API.

This enrichment would dramatically reduce the false positive rate for suspicious link click detections by confirming whether the destination URL is actually on a known-bad list.

### 7.2.7 Content Script — Scope Hardening

In a production security deployment, it would be important to be more careful about what the content script captures and how. Two specific improvements:

- **Payload size limits:** Currently, inline script snippets up to 1,024 characters are captured. This should be configurable and may need to be reduced for compliance in certain environments.
- **Allowlist-based URL filtering:** For enterprise deployments where certain internal URLs should never be logged (financial reporting tools, HR systems, health portals), a configurable URL allowlist that suppresses logging for matching pages would be essential for privacy compliance.

---

## 7.3 Closing Remarks

This project set out to build an open-source browser security telemetry framework where none existed, and it succeeded in doing that. The implementation spans roughly 3,000 lines of code across ten source files, covers more than thirty distinct security event categories, and produces a working end-to-end demonstration from browser event to analyst dashboard.

More valuably, working through this project produced a genuine understanding of some security engineering problems that are not well-covered in standard curricula:

- **What the browser's architecture actually prevents EDR tools from seeing**, and why that gap is structural rather than a product deficiency.
- **How Chrome's native messaging protocol actually works at the binary level**, including the struct packing, the stdin/stdout binary mode requirement, and the Windows-specific zombie process issue that Chrome's own documentation does not mention.
- **What it means to engineer for resilience in a browser extension context** — specifically, the MV3 service worker lifecycle, which forces thoughtful handling of state loss that persistent background pages used to hide.
- **How MITRE ATT&CK integrates with detection tooling** — not just as a documentation framework, but as a language that connects observed events to known adversary behaviors.

These are the kinds of things that are genuinely hard to learn from a textbook and that only become clear when you have to actually build and debug a system that depends on them. In that sense, the project achieved more than its stated deliverables.

The codebase has known bugs, performance limitations, and a feature roadmap that could sustain another year of development. That is not a failure — it is what a well-scoped, honestly-implemented research project looks like.

---

### Table 7.1 — Comparison with Commercial BDR Products

| Feature | OpenBDR | CrowdStrike Falcon Browser | Island Enterprise Browser |
|---|---|---|---|
| Event taxonomy | ~30 event types | 50+ | 100+ |
| Local-only storage | ✅ Yes | ❌ Cloud-first | ❌ Cloud-first |
| Native messaging bridge | ✅ Yes | N/A (kernel agent) | N/A (custom browser) |
| Suspicious URL detection | ✅ Regex-based | ML-based | ML + threat intel |
| MITRE ATT&CK mapping | ✅ 15 techniques | ✅ Comprehensive | ✅ Comprehensive |
| Open source | ✅ Yes | ❌ No | ❌ No |
| Cost | Free | $$$ enterprise | $$$ enterprise |
| Setup complexity | Medium (10 min) | High (agent deployment) | High (browser replacement) |
| Browser modification required | None | None | Complete browser fork |
| Firefox support | ❌ Not yet | ❌ Limited | ❌ No |
| Automated tests | Partial | Full CI/CD | Full CI/CD |
