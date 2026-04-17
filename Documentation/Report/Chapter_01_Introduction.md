# Chapter 1 — Introduction

---

## 1.1 Background and Motivation

There is an interesting contradiction sitting at the center of modern enterprise security. Organizations routinely spend significant budgets on endpoint detection tools — software that hooks into the Windows kernel, instruments system calls, and generates forensic telemetry for every process that runs on an employee's machine. These tools are genuinely impressive in what they can observe at the OS level. Yet the same organization's security team is often completely blind to what that employee's browser is doing for the eight hours a day it is open.

This is not a niche oversight. As of 2024, knowledge workers spend an estimated seventy to eighty percent of their work hours inside a browser tab. Email, collaboration tools, file storage, internal dashboards, SaaS applications — nearly all of it runs through the browser. If an attacker wants to compromise an enterprise user, the browser is the obvious and well-worn path: a phishing link delivered by email, a drive-by download from a compromised advertising network, a rogue script injected by a man-in-the-middle proxy, or a credential harvesting form served over HTTPS so that even corporate proxies miss it.

Traditional endpoint security tools handle the aftermath reasonably well — they can detect the malicious `.exe` that eventually gets executed, or spot the anomalous process tree that spawns after an initial compromise. What they cannot do is see the *precursor* events inside the browser that led there: the redirect chain that bounced the user through three domains before landing on a phishing page, the cross-site form submission that sent credentials somewhere unexpected, the invisible iframe that loaded an exploit kit, or the rogue script injected dynamically into the page's DOM by a compromised CDN.

This gap has a name in the industry. It is called the "browser blind spot," and it has been the subject of increasing attention from security vendors over the past five to six years. Commercial products such as Island Security's enterprise browser and CrowdStrike's Falcon browser integration attempt to address it — but they do so through proprietary, cloud-connected, enterprise-priced solutions that are entirely out of reach for researchers, small teams, or institutions that need to understand the problem without paying for a commercial subscription.

No meaningful open-source alternative exists. That absence is the motivation for this project.

> **📷 SCREENSHOT PLACEHOLDER — Figure 1.1:** Insert a diagram showing the browser as the primary attack surface — sitting between the user and web content, with the EDR tool operating below at the OS level, unable to see inside browser events.

---

## 1.2 Problem Statement

The core problem addressed by this project can be stated precisely:

**Contemporary endpoint security tools lack visibility into browser-internal events. They cannot observe DOM mutations, script injections, form submissions, clipboard operations, CSP violations, or redirect chains that occur within a running browser session. This leaves a significant detection gap for the most common class of modern attacks — browser-based, web-delivered threats — that no open-source tooling currently fills.**

To make this concrete, consider three realistic attack scenarios:

**Scenario A — Credential Phishing:**
An employee clicks a convincingly formatted email link. The browser navigates through two redirects (both HTTPS, both with valid TLS certificates — so no proxy alert fires) and lands on a credential harvesting page. The page is a pixel-perfect clone of the organization's internal SSO login. The user enters their password. The form submits to a foreign origin. The OS-level EDR never fires because no malicious executable ran. The SIEM never fires because all HTTPS traffic looked legitimate. The credential is now in an attacker's hands. A browser-level telemetry sensor would have flagged: the redirect chain, the cross-site form submission with a password field, and the foreign action URL.

**Scenario B — Drive-By Download:**
A user visits a legitimate news website whose advertising network has been compromised. A third-party ad script dynamically injects a hidden iframe that loads an exploit kit. The exploit kit uses a browser vulnerability to silently drop a file to the downloads folder. The OS-level EDR eventually detects the file, but by then the initial exploit chain is long gone from memory. A browser sensor monitoring DOM mutations would have recorded the iframe injection event, the script execution context, and the download creation event — giving analysts a complete pre-execution picture.

**Scenario C — Rogue Extension Sideloading:**
An attacker tricks an employee into installing a malicious browser extension via a social engineering lure. The malicious extension is now running at the same privilege level as any legitimate extension. A browser detection tool monitoring `chrome.management` events would immediately log the installation of the unexpected extension, raising an alert before any damage occurs.

These are not hypothetical edge cases. Variants of all three happen regularly inside enterprise environments and are routinely documented in threat intelligence reports. The tooling gap is real.

---

## 1.3 Project Objectives

The objectives of this project were defined at the outset and guided every design and implementation decision throughout development:

1. **Build a functional, Manifest V3-compliant Chrome extension** that collects security-relevant browser telemetry without requiring any modification to the browser itself or requiring elevated OS privileges.

2. **Design a comprehensive event taxonomy** covering all significant browser security events — navigation, DOM mutations, downloads, web requests, form activity, clipboard operations, CSP violations, and extension management — with each event type annotated with its security relevance.

3. **Implement local-only, privacy-respecting data persistence** using SQLite via Chrome's native messaging protocol, ensuring no data is transmitted to any external server.

4. **Map collected telemetry to the MITRE ATT&CK framework**, establishing a direct correspondence between observable browser events and known adversary techniques, making the tool's output actionable for security analysts.

5. **Build an automated threat detection engine** that applies rule-based logic to the collected telemetry and surfaces high-confidence threat indicators in real time.

6. **Develop a real-time visualization dashboard** using Streamlit and Plotly, providing a usable analyst interface with KPI metrics, threat alerts, activity timeline, and raw log explorer.

7. **Create an attack simulation module** covering nine distinct threat scenarios, serving both as a testing framework and as a demonstration vehicle for project presentations.

8. **Validate the complete pipeline end-to-end** — from browser event to SQLite record to dashboard alert — under both normal browsing conditions and simulated attack conditions.

---

## 1.4 Scope and Limitations

### What This Project Covers

- Browser detection and response using a Chrome Manifest V3 extension on Windows
- Local telemetry collection, persistence, and visualization
- Rule-based threat detection mapped to MITRE ATT&CK
- A complete proof-of-concept implementation with a working attack simulator
- Performance optimization sufficient for real browsing use

### What This Project Does Not Cover

- **Firefox or Safari support.** Manifest V3 is Chrome's extension format. Firefox has a partially compatible WebExtensions API (MV2-based), but full compatibility would require non-trivial changes and a separate test cycle.
- **Machine learning-based anomaly detection.** All detection rules are hand-written and deterministic. ML-based behavioral baselines are an interesting future direction but are outside this project's scope.
- **Cloud SIEM integration.** Data is stored locally in SQLite. Although the schema exports readily to JSON for ingestion by external SIEM tools, no Splunk, Elastic, or similar connector is built.
- **Kernel-level or network-level correlation.** OpenBDR sees only what happens inside the browser. It cannot correlate browser events with OS process events or network packet captures.
- **Production deployment hardening.** This is a research and proof-of-concept implementation. Deploying it at enterprise scale would require additional work on multi-endpoint data aggregation, authentication, and access control.

---

## 1.5 Report Organization

This report is organized into seven chapters:

- **Chapter 2 (Literature Review)** surveys the existing research and commercial landscape around browser security, EDR tooling, the Chrome extension security model, and the MITRE ATT&CK framework, establishing the context that motivates this project.

- **Chapter 3 (Requirements Analysis)** documents the functional and non-functional requirements derived from the problem statement, the stakeholder analysis, and the technology stack selection rationale.

- **Chapter 4 (System Design)** presents the complete architectural design of OpenBDR — the four-layer component model, data flow diagrams, the SQLite schema, and the native messaging protocol specification.

- **Chapter 5 (Implementation)** describes how each component was built, referencing specific code structures, design decisions, and the challenges encountered during development.

- **Chapter 6 (Testing and Results)** covers the testing methodology, unit and integration test results, attack simulation outcomes, performance benchmarks, and a candid assessment of known bugs and limitations.

- **Chapter 7 (Conclusion and Future Work)** summarizes the project's contributions, discusses what was learned, and outlines the most promising directions for future development.
