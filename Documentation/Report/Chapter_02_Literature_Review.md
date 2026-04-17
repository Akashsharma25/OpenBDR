# Chapter 2 — Literature Review

---

## 2.1 Browser Security — Historical Context

The story of browser security is, in many ways, the story of the web itself growing up. The first browser vulnerabilities were almost quaint by modern standards — stack overflows in HTML parsers, buffer errors when handling malformed image headers, plain-text cookie theft over unencrypted connections. The threat model was simple: an attacker had to find a bug in the browser's C++ rendering engine, craft a payload that exploited it, get the victim to visit a page hosting that payload, and hope the target's OS did not have the relevant patch.

That model started shifting noticeably around 2005–2008, driven by two forces. The first was JavaScript. The introduction of AJAX and the rise of "Web 2.0" applications meant that browsers were now running substantial applications, not just rendering static documents. JavaScript engines became a persistent source of exploitable vulnerabilities. The second force was the emergence of browser extensions. Firefox's XPIinstall system and, later, Chrome's extension API introduced an entirely new attack plane: not bugs in the browser's native code, but malicious *trusted* programs running inside the browser with privileged access to browsing state.

By 2010 the recognized threat categories had expanded significantly. Researchers and vendors were tracking cross-site scripting (XSS), clickjacking, cross-site request forgery (CSRF), man-in-the-browser (MitB) attacks via malicious extensions, drive-by downloads via exploit kits (Blackhole, Angler, Nuclear), and plugin-based exploitation through Flash and Java applets. The browser had become the dominant infection vector.

The industry's response — from Google, Mozilla, Apple, and Microsoft — was largely reactive but eventually effective in several areas. The introduction of Content Security Policy (CSP) in 2012 gave web developers a header-based mechanism to restrict which scripts could execute. The shift to HTTPS-by-default, accelerated by Let's Encrypt's free certificate issuance after 2015, eliminated the most basic form of cookie theft and session hijacking. The deprecation and eventual removal of Flash (completed by 2020) eliminated a persistent source of plugin-based exploits. Google's shift to Manifest V3 for Chrome extensions, announced in 2018 and enforced from 2023, replaced the older `webRequest.blocking` API (which had been abused by both content blockers and malicious extensions) with a more restrictive declarative model.

Despite all of this, the browser remains the most heavily targeted attack surface in enterprise environments. The threat has evolved: where 2010-era attackers exploited C++ memory corruption bugs, modern attackers rely more heavily on social engineering, credential phishing, and the abuse of legitimate browser capabilities — precisely the category of threats that OS-level security tools are least equipped to detect.

---

## 2.2 Existing EDR Tools and Browser Blind Spots

Endpoint Detection and Response (EDR) as a product category was largely defined by CrowdStrike's publication of the paper "Qualifying the Endpoint Security Space" (around 2013) and the subsequent emergence of vendors like Carbon Black, SentinelOne, and Cylance in the mid-2010s. The core value proposition of these tools is kernel-level visibility: they instrument Windows event tracing (ETW), hook system calls, and capture process creation, file system writes, registry modifications, and network connection events. This gives them excellent visibility into what programs run and what they do at the OS level.

The blind spot is structural. EDR agents run outside the browser process in OS space. Google Chrome has a multi-process architecture: the browser process, a GPU process, a network service process, and individual renderer processes — one per tab. By design, these renderer processes run in a sandbox with minimal OS-level privileges. From the perspective of an EDR kernel driver, a renderer process looks almost identical whether it is running a banking dashboard or an XSS payload injecting a keylogger. Both read some memory, both make some network calls (indistinguishable from the OS side because they go through the browser's own network service process), and neither writes executable files to disk.

This creates several specific blind spots for EDR tools:

- **DOM-level events:** An EDR can see that chrome.exe made a network request, but not that a specific web page dynamically injected a script tag pointing to a C2 server's JavaScript payload.
- **Form submissions:** An EDR can see TLS-encrypted outbound data from chrome.exe, but not that a credential form was submitted to a foreign origin.
- **Clipboard operations:** Unless the process explicitly calls an OS clipboard API in a detectable way, clipboard read/write within a browser page is invisible to OS-level monitoring.
- **Extension sideloading:** A malicious extension installation triggers a Chrome internal event, not a Windows process creation event that an EDR would flag.
- **Redirect chains:** Multi-hop redirects through compromised ad networks happen entirely within the browser's network stack and are transparent to any OS-level network monitor that only sees the final connection.

This is not a criticism of EDR vendors — they are doing what their tools are designed to do. The gap is architectural, not a product deficiency.

---

## 2.3 Commercial Browser Detection & Response Products

The BDR product category is young. A handful of vendors have begun addressing the browser visibility gap, using fundamentally different approaches:

**Island Security (Enterprise Browser, 2020–present):** Island's approach is the most comprehensive but also the most invasive. They forked the Chromium source code to create a complete custom enterprise browser. Because they control the browser's source code, they can instrument internal events that are simply not accessible to any extension-based approach. The tradeoff is that enterprises must replace their browser outright, which is a significant operational change.

**CrowdStrike Falcon (Browser Extension Integration, 2022–present):** CrowdStrike's approach is to build a browser extension that communicates with their existing Falcon sensor agent on the endpoint. This is architecturally closer to what OpenBDR does, but the extension data is uploaded to CrowdStrike's cloud backend and shown inside the Falcon UI. It requires an active Falcon license (typically $8–$15 per endpoint per month at enterprise pricing) and internet connectivity.

**Talon Cyber Security (acquired by Palo Alto Networks, 2023):** Talon also followed the custom Chromium fork approach, similar to Island, targeting enterprises that want complete browser management alongside security telemetry.

**Seraphic Security:** A browser extension-based approach focused specifically on zero-day exploit prevention rather than telemetry collection.

The common threads in all commercial solutions are: (a) they are proprietary, (b) they require cloud connectivity and data upload, and (c) their pricing puts them firmly in the enterprise segment. None of them publish their event taxonomy, detection rules, or protocol specifications openly.

OpenBDR is not positioned to compete with these commercial products in maturity or features. What it does offer is a fully transparent, open-source reference implementation that researchers, students, and small teams can study, deploy, and extend without cost or cloud dependency.

---

## 2.4 Chrome Extension Security Model — Manifest V3

Understanding Chrome's extension security model is essential context for understanding both what OpenBDR can do and what it cannot.

Chrome extensions operate under a capability-based permission model defined in a `manifest.json` file. An extension declares the permissions it needs, the user is shown a disclosure when installing, and Chrome enforces that the extension can only access APIs corresponding to its declared permissions. This is broadly similar to Android's permission model.

**Manifest V3 (MV3)**, enforced by Chrome from mid-2023 onwards, introduced several significant changes from the earlier MV2 standard:

- **Service workers replace background pages.** MV3 extensions must use a service worker (which can be terminated by Chrome when idle) rather than a persistent background page. This has significant implications for long-running connections and state management — OpenBDR's heartbeat alarm and in-memory event buffering were designed specifically to handle this constraint.

- **`declarativeNetRequest` replaces `webRequest.blocking`.** Extensions can no longer directly inspect and block network requests in an arbitrary callback. They must use declarative filter rules. OpenBDR uses the `webRequest` API in observation-only (non-blocking) mode, which is still permitted.

- **`web_accessible_resources` requires explicit origin specification.** Declaring `<all_urls>` in `web_accessible_resources` would allow any web page to load extension resources, which is a fingerprinting vulnerability. OpenBDR's manifest was hardened to remove this declaration.

From a security research perspective, MV3's restrictions are reasonable on balance — they eliminate the most dangerous capabilities from extensions while preserving the APIs needed for legitimate security monitoring.

---

## 2.5 MITRE ATT&CK Framework

The MITRE ATT&CK (Adversarial Tactics, Techniques, and Common Knowledge) framework is a globally recognized knowledge base of adversary behaviors based on real-world threat intelligence. Published and maintained by MITRE Corporation, it organizes adversary behavior into a matrix of tactics (high-level goals, like "Initial Access" or "Credential Access") and techniques (specific methods used to achieve those goals, like "Phishing" or "Credential API Hooking").

Each technique is assigned a unique identifier (e.g., T1059.007 for "Command and Scripting Interpreter: JavaScript") along with documented detection strategies, data sources, and mitigations. The framework is widely used both by attackers (to plan operations) and defenders (to map coverage and prioritize detection efforts).

For a browser security tool, the most relevant ATT&CK techniques span several tactics:

| Tactic | Relevant Technique | Browser Event Correlation |
|---|---|---|
| Execution | T1059.007 — JavaScript | DOM script injection, document.write |
| Execution | T1203 — Exploitation for Client Execution | Plugin injection, JS crash signatures |
| Collection | T1115 — Clipboard Data | Clipboard copy/paste events |
| Collection | T1056.004 — Credential API Hooking | Password form submission |
| Exfiltration | T1041 — Exfiltration Over C2 Channel | File uploads to foreign origins |
| Command & Control | T1105 — Ingress Tool Transfer | Executable downloads |
| Defense Evasion | T1027 — Obfuscated Files or Information | CSP violations, base64 links |
| Credential Access | T1185 — Browser Session Hijacking | Hidden iframe injection |
| Initial Access | T1204.001 — User Execution: Malicious Link | Suspicious link clicks |

Mapping OpenBDR's telemetry events to ATT&CK techniques is what elevates the tool from "a log collector" to "a security detection platform" — it gives analysts a standardized vocabulary to discuss what they are seeing and cross-reference it with threat intelligence.

---

## 2.6 Research Gaps

A systematic review of available literature and open-source tooling reveals several gaps that this project addresses:

**Gap 1 — No open-source browser-native telemetry collector exists.** Tools like OSQuery (excellent for OS-level telemetry) and Zeek (network packet analysis) have no browser-side counterpart. The closest existing work is academic browser fingerprinting research, which is concerned with *covert* observation rather than transparent security monitoring.

**Gap 2 — Native Messaging for security telemetry is understudied.** Chrome's native messaging protocol is well-documented for single-use cases (password manager integrations, hardware token interfaces), but its application as a high-throughput security telemetry pipeline — with batching, buffering, WAL-mode SQLite, and session management — does not appear to have been published as a reference implementation.

**Gap 3 — MITRE ATT&CK coverage for browser events lacks tooling.** While the ATT&CK framework includes browser-relevant techniques, no open-source tool provides automated, real-time mapping of live browser events to ATT&CK identifiers. Commercial products do this, but do not publish how.

**Gap 4 — Attack simulation for browser threats is underdeveloped.** Security teams testing EDR tools have robust simulation frameworks (Atomic Red Team, MITRE Caldera). No comparable framework exists specifically for browser-based threats that can be used without requiring an actual attacker-controlled server.

OpenBDR directly addresses all four of these gaps.
