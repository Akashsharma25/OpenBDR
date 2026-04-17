# 🛡️ OpenBDR - Browser Detection & Response

A comprehensive browser extension for security telemetry collection, designed for enterprise-grade detection, investigation, and response use cases. It acts like an EDR (Endpoint Detection & Response) specifically for your web browser.

---

## 📖 What does it do?

OpenBDR collects exhaustive browser-side telemetry such as:
- **Downloads**: Flags suspicious executables dropped by websites.
- **DOM & Script Signals**: Detects massive XSS payload injections or hidden IFrames.
- **Security Signals**: Tracks clipboard hijacking or Cross-Site Content violations.
- **Navigation**: Tracks tab events, URLs, and redirect chains.

Instead of hitting browser storage limits, OpenBDR tunnels all this data through a **Python Native Messaging Host** directly into a highly concurrent local **SQLite Database**. We then visualize this data using a **Streamlit Threat Dashboard**.

---

## 🚀 Quick Start Guide (For Beginners)

Follow these exact steps to start the project from scratch.

### Step 1: Prerequisites
- Ensure **Google Chrome** is installed.
- Ensure **Python 3** is installed and accessible in your command prompt.

### Step 2: Install the Chrome Extension
1. Open Chrome and navigate to `chrome://extensions/`
2. Turn on **Developer mode** (toggle switch in the top-right corner).
3. Click **Load unpacked** and select the `OpenBDR` folder.
4. **Wait!** Copy the generated Extension ID (a long string of 32 random letters like `abcdefghijklmnopqrstuvwxyz`). You will need this for Step 3.

### Step 3: Connect Chrome to the Database
Chrome extensions aren't allowed to create databases on your hard drive directly. We fix this by installing the Python Backend.
1. Open a **PowerShell** terminal and `cd` into your `OpenBDR` folder.
2. Run the secure setup script: `.\setup.ps1`
3. When prompted, paste the Extension ID you copied in Step 2.
*(This generates a secure pipe between Chrome and the Python SQLite script).*
4. **CRITICAL:** Return to Chrome (`chrome://extensions/`) and click the **Reload** arrow (🔄) on the OpenBDR card to activate the native connection.
5. Click the OpenBDR Extension icon in your Chrome toolbar. Ensure the status reads **"● SQLite (Connected)"**.

### Step 4: Start the Threat Dashboard
Now we launch the visual interface to see the data you are collecting.
1. In your terminal (still inside the `OpenBDR` folder), install the dashboard tools:
   ```bash
   pip install -r dashboard/requirements.txt
   ```
2. Start the dashboard:
   ```bash
   streamlit run dashboard/app.py
   ```
3. A beautiful new tab will open in your browser showing the Dashboard. It will say "0 Events" until you capture some data!

### Step 5: Run the Attack Simulator!
Let's give the dashboard some data to work with.
1. Inside Chrome, manually open the file: `OpenBDR/simulation/attack_simulator.html`
2. Click the malicious buttons on the screen (e.g., "Simulate .EXE Download").
3. Switch back to your Streamlit Threat Dashboard page. You will instantly see massive Red Alerts pop up showing that the extension correctly caught the hostile behavior!

### 🎓 Presentation Pro-Tip (Clear Session)
If you fill up the dashboard with too much garbage data while practicing for your Viva, **DO NOT** delete the `.db` file manually!
Instead, simply click the OpenBDR Extension icon in your Chrome toolbar, and click the red **"Clear Session"** button. The dashboard will instantly wipe itself to a clean slate while preserving all raw forensic data safely in the SQLite backend!

---

## 🧠 Architecture Overview

```mermaid
graph LR
    A["Content Script<br/>(Monitors HTML/DOM)"] -->|chrome.runtime.sendMessage| B["Service Worker<br/>(Background Hub)"]
    B -->|Native Messaging JSON| D["Python Host<br/>(openbdr_host.py)"]
    D -->|SQLite INSERT| E["openbdr.db<br/>(~/.openbdr/)"]
    E -->|Reads Data| F["Streamlit Dashboard<br/>(Threat Analysis)"]
```

## Security & Privacy Considerations
- **Local-Only Storage**: All data stays on your machine at `C:\Users\YourName\.openbdr\openbdr.db`. No data is sent to the cloud.
- **Auto-Cleaning**: To prevent taking up your entire hard drive, the SQLite database automatically deletes events older than 30 days.
- **Privacy First**: Form submissions track *which fields exist* on a page, but never steal the actual passwords or values.

## Author
**Akash Sharma**  
Email: akasharma2525@gmail.com  
