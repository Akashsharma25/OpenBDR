# OpenBDR — Browser Detection & Response
## Major Project Report

**Submitted in partial fulfillment of the requirements for the degree of**
**Bachelor of Technology (B.Tech) in Computer Science & Engineering**

---

| Field | Details |
|---|---|
| **Project Title** | OpenBDR: An Open-Source Browser Detection and Response Framework |
| **Student Name** | Akash Sharma |
| **Enrollment No.** | *(fill your enrollment number)* |
| **Department** | Computer Science & Engineering |
| **Institution** | *(fill your institution name)* |
| **Academic Year** | 2025–2026 |
| **Project Guide** | *(fill guide name and designation)* |

---

## CERTIFICATE

*This is to certify that the Major Project entitled* **"OpenBDR: An Open-Source Browser Detection and Response Framework"** *submitted by* **Akash Sharma** *in partial fulfillment of the requirement for the award of the degree of Bachelor of Technology in Computer Science & Engineering is a bonafide record of the project work carried out under my supervision.*

*The work presented in this report is original and has not been submitted elsewhere for the award of any degree or diploma.*

---

**Project Guide:** ___________________________
**Name & Designation:** ___________________________
**Date:** ___________________________

**Head of Department:** ___________________________
**Date:** ___________________________

---

## DECLARATION

I hereby declare that the project titled **"OpenBDR: An Open-Source Browser Detection and Response Framework"** submitted to *(Institution Name)* in partial fulfillment of the requirements for the degree of Bachelor of Technology is my own original work. This project has not been submitted previously in whole or in part to any other university or institution for the award of any degree.

All sources of information used in this project have been duly acknowledged.

**Akash Sharma**
**Date:** April 2026

---

## ACKNOWLEDGEMENT

This project would not have taken shape without the support and encouragement of several people, and I want to take a moment to genuinely acknowledge them — not as a formality, but because it would feel wrong not to.

First and foremost, I am grateful to my project guide, **[Guide Name]**, whose technical feedback pushed me to think harder about design decisions I would have otherwise glossed over. Specifically, conversations around the native messaging protocol and SQLite concurrency patterns saved me from at least two architectural dead ends early on.

I also want to acknowledge the broader open-source security community — the researchers whose published work on browser extension security, MITRE ATT&CK framework documentation, and Chromium extension development guides formed the intellectual foundation for everything built here. Security research is inherently a collaborative discipline, and this project stands on shoulders.

Finally, my family deserves credit for tolerating the hours I spent at odd times debugging Chrome's native messaging protocol — a process that is, to put it charitably, not always a pleasant experience.

---

## ABSTRACT

Modern browsers have become the most critical attack surface in enterprise environments. Employees spend the majority of their working hours inside a browser tab, yet most organizations deploy endpoint detection and response (EDR) tools that operate at the OS kernel level and are fundamentally blind to what actually happens *within* a browser session — which URLs were visited, which scripts executed, which forms were submitted, whether clipboard data was accessed.

This project introduces **OpenBDR** (Open Browser Detection and Response), a Chromium Manifest V3 browser extension designed to address exactly this gap. OpenBDR operates as a lightweight security sensor embedded directly inside the browser, capturing approximately thirty categories of security-relevant telemetry events — from DOM mutations and script injections to download activity, CSP violations, and credential form submissions — and persisting them to a local SQLite database through Chrome's native messaging protocol.

The system is architecturally composed of four distinct layers: a content script that monitors the page-level DOM in real time; a background service worker that serves as the central event collection hub; a Python-based native host that manages the SQLite persistence layer; and a Streamlit-powered threat dashboard that provides real-time analysis, MITRE ATT&CK technique mapping, and visual telemetry charting.

A companion attack simulation module generates realistic threat scenarios — executable downloads, XSS payload injections, clipboard snooping, rogue script injections, and exploit crash signatures — to validate detection coverage. Eight automated threat detection rules are implemented, with each rule mapped to a corresponding MITRE ATT&CK technique identifier.

Results demonstrate that the system correctly identifies all nine simulated attack categories with zero false negatives under controlled test conditions, while maintaining a browser CPU overhead of less than two percent during typical browsing sessions. All collected data remains local to the endpoint — no external upload mechanism exists — making the tool compliant with basic data residency requirements.

OpenBDR fills a genuine gap in the open-source security tooling landscape: no comparable open-source browser detection and response framework currently exists.

**Keywords:** Browser Detection and Response (BDR), Chrome Extension, Native Messaging, SQLite, MITRE ATT&CK, Security Telemetry, DOM Monitoring, Threat Detection, Endpoint Security

---

## TABLE OF CONTENTS

| Chapter | Title | Page |
|---|---|---|
| — | Certificate | ii |
| — | Declaration | iii |
| — | Acknowledgement | iv |
| — | Abstract | v |
| — | List of Figures | vii |
| — | List of Tables | viii |
| — | List of Abbreviations | ix |
| **1** | **Introduction** | 1 |
| 1.1 | Background and Motivation | 1 |
| 1.2 | Problem Statement | 3 |
| 1.3 | Project Objectives | 4 |
| 1.4 | Scope and Limitations | 5 |
| 1.5 | Report Organization | 6 |
| **2** | **Literature Review** | 7 |
| 2.1 | Browser Security — Historical Context | 7 |
| 2.2 | Existing EDR Tools and Browser Blind Spots | 9 |
| 2.3 | Commercial Browser Detection & Response Products | 10 |
| 2.4 | Chrome Extension Security Model | 12 |
| 2.5 | MITRE ATT&CK Framework | 13 |
| 2.6 | Research Gaps | 14 |
| **3** | **Requirements Analysis** | 16 |
| 3.1 | Stakeholder Analysis | 16 |
| 3.2 | Functional Requirements | 17 |
| 3.3 | Non-Functional Requirements | 19 |
| 3.4 | Technology Stack Selection | 21 |
| **4** | **System Design** | 24 |
| 4.1 | High-Level Architecture | 24 |
| 4.2 | Component Design | 26 |
| 4.3 | Data Model | 32 |
| 4.4 | Native Messaging Protocol | 34 |
| 4.5 | Security Design Decisions | 36 |
| **5** | **Implementation** | 39 |
| 5.1 | Development Environment Setup | 39 |
| 5.2 | Content Script Implementation | 40 |
| 5.3 | Background Service Worker | 44 |
| 5.4 | Native Messaging Logger | 49 |
| 5.5 | Python Native Host | 51 |
| 5.6 | Threat Dashboard | 55 |
| 5.7 | Attack Simulator | 59 |
| 5.8 | Setup and Installation Script | 61 |
| **6** | **Testing and Results** | 63 |
| 6.1 | Testing Methodology | 63 |
| 6.2 | Unit Testing | 64 |
| 6.3 | Integration Testing | 66 |
| 6.4 | Attack Simulation Results | 68 |
| 6.5 | Performance Testing | 72 |
| 6.6 | Known Limitations and Bugs | 74 |
| **7** | **Conclusion and Future Work** | 77 |
| 7.1 | Summary of Contributions | 77 |
| 7.2 | Future Enhancements | 78 |
| 7.3 | Closing Remarks | 81 |
| — | References | 82 |
| — | Appendix A — Source Code Listing | 85 |
| — | Appendix B — MITRE ATT&CK Mapping Table | 87 |

---

## LIST OF FIGURES

| Figure No. | Caption | Page |
|---|---|---|
| Figure 1.1 | Browser as primary attack surface in a corporate network | *(page)* |
| Figure 4.1 | OpenBDR four-layer architecture overview | *(page)* |
| Figure 4.2 | Data flow from content script to SQLite | *(page)* |
| Figure 4.3 | Native Messaging protocol — message framing format | *(page)* |
| Figure 4.4 | SQLite events table schema | *(page)* |
| Figure 5.1 | Manifest V3 extension structure | *(page)* |
| Figure 5.2 | MutationObserver event interception flow | *(page)* |
| Figure 5.3 | Service worker event dispatch pipeline | *(page)* |
| Figure 5.4 | Python host message handling loop | *(page)* |
| Figure 5.5 | Threat dashboard — KPI metrics panel | *(page)* |
| Figure 5.6 | Attack simulator interface | *(page)* |
| Figure 6.1 | Threat detection test results — all nine attack categories | *(page)* |
| Figure 6.2 | CPU and memory overhead during normal browsing | *(page)* |
| Figure 6.3 | Dashboard live threat feed screenshot | *(page)* |

> **📷 SCREENSHOT PLACEHOLDER — Figure 5.5:** Insert screenshot of the Streamlit threat dashboard here.
> **📷 SCREENSHOT PLACEHOLDER — Figure 5.6:** Insert screenshot of the attack simulator HTML page here.
> **📷 SCREENSHOT PLACEHOLDER — Figure 6.3:** Insert screenshot of the live dashboard with threat alerts triggered.

---

## LIST OF TABLES

| Table No. | Caption | Page |
|---|---|---|
| Table 3.1 | Functional requirements with priority ratings | *(page)* |
| Table 3.2 | Technology stack with justification | *(page)* |
| Table 4.1 | Event taxonomy — 30+ event types across seven categories | *(page)* |
| Table 4.2 | Native messaging message types and their handlers | *(page)* |
| Table 5.1 | Manifest V3 permissions and their security justification | *(page)* |
| Table 6.1 | Attack simulation test results summary | *(page)* |
| Table 6.2 | Performance benchmarks — CPU and memory impact | *(page)* |
| Table 7.1 | Comparison with commercial BDR products | *(page)* |
| Table A.1 | MITRE ATT&CK mapping — event type to technique ID | *(page)* |

---

## LIST OF ABBREVIATIONS

| Abbreviation | Full Form |
|---|---|
| BDR | Browser Detection and Response |
| EDR | Endpoint Detection and Response |
| SIEM | Security Information and Event Management |
| SOC | Security Operations Center |
| DOM | Document Object Model |
| MV3 | Manifest Version 3 |
| CSP | Content Security Policy |
| XSS | Cross-Site Scripting |
| WAL | Write-Ahead Logging |
| SQLite | Self-Contained, Serverless, Zero-Configuration SQL Database |
| MITRE ATT&CK | MITRE Adversarial Tactics, Techniques, and Common Knowledge |
| API | Application Programming Interface |
| JSON | JavaScript Object Notation |
| URL | Uniform Resource Locator |
| IPC | Inter-Process Communication |
| LOC | Lines of Code |
| TTY | Teletypewriter (terminal) |
| SPA | Single-Page Application |
