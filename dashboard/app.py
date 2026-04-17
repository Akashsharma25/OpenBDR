import streamlit as st
import sqlite3
import pandas as pd
import json
import os
import plotly.express as px
import plotly.graph_objects as go
from datetime import datetime

# ── Configuration ──────────────────────────────────────────────────────────────
st.set_page_config(
    page_title="OpenBDR Threat Dashboard",
    page_icon="🛡️",
    layout="wide",
    initial_sidebar_state="expanded"
)
DB_PATH = os.path.expanduser("~/.openbdr/openbdr.db")

# ── Custom CSS for a premium dark theme ────────────────────────────────────────
st.markdown("""
<style>
    .stApp { background-color: #0e1117; }
    .metric-card {
        background: linear-gradient(135deg, rgba(0,217,255,0.08), rgba(0,255,136,0.05));
        border: 1px solid rgba(0,217,255,0.15);
        border-radius: 12px; padding: 20px; text-align: center;
    }
    .metric-value { font-size: 2.2rem; font-weight: 700; color: #00d9ff; }
    .metric-label { font-size: 0.75rem; color: #888; text-transform: uppercase; letter-spacing: 1px; }
    .threat-critical { background: rgba(255,68,68,0.12); border-left: 4px solid #ff4444;
        border-radius: 8px; padding: 12px 16px; margin-bottom: 8px; }
    .threat-high { background: rgba(255,170,0,0.12); border-left: 4px solid #ffaa00;
        border-radius: 8px; padding: 12px 16px; margin-bottom: 8px; }
    .threat-medium { background: rgba(0,217,255,0.08); border-left: 4px solid #00d9ff;
        border-radius: 8px; padding: 12px 16px; margin-bottom: 8px; }
    .mitre-tag { display: inline-block; background: rgba(138,43,226,0.2); color: #bb86fc;
        padding: 2px 8px; border-radius: 4px; font-size: 0.7rem; font-family: monospace; margin-left: 6px; }
</style>
""", unsafe_allow_html=True)

# ── MITRE ATT&CK Mapping ──────────────────────────────────────────────────────
MITRE_MAP = {
    'dom.scriptInjected':       ('T1059.007', 'Command & Scripting: JavaScript', 'Critical'),
    'dom.pluginInjected':       ('T1203',     'Exploitation for Client Execution', 'Critical'),
    'dom.iframeInjected':       ('T1185',     'Browser Session Hijacking', 'High'),
    'security.documentWrite':   ('T1059.007', 'XSS via Document.Write', 'Critical'),
    'security.documentWriteln': ('T1059.007', 'XSS via Document.Writeln', 'Critical'),
    'security.formSubmit':      ('T1056.004', 'Credential API Hooking', 'High'),
    'security.clipboardCopy':   ('T1115',     'Clipboard Data Collection', 'Medium'),
    'security.clipboardPaste':  ('T1115',     'Clipboard Data Collection', 'Medium'),
    'security.clipboardCut':    ('T1115',     'Clipboard Data Collection', 'Medium'),
    'security.fileUpload':      ('T1041',     'Exfiltration Over C2 Channel', 'High'),
    'security.cspViolation':    ('T1027',     'Obfuscated Files or Information', 'Medium'),
    'security.jsError':         ('T1203',     'Exploitation for Client Execution', 'Medium'),
    'security.mixedContent':    ('T1557',     'Adversary-in-the-Middle', 'Medium'),
    'navigation.linkClick':     ('T1204.001', 'User Execution: Malicious Link', 'Medium'),
    'downloads.created':        ('T1105',     'Ingress Tool Transfer', 'High'),
}

# ── Data Loading ───────────────────────────────────────────────────────────────
@st.cache_data(ttl=5)
def load_data():
    if not os.path.exists(DB_PATH):
        return pd.DataFrame()
    conn = sqlite3.connect(DB_PATH)
    df = pd.read_sql_query(
        "SELECT timestamp, eventType, payload, metadata FROM events ORDER BY timestamp DESC", conn
    )
    conn.close()
    if not df.empty:
        df['timestamp'] = pd.to_datetime(df['timestamp'], errors='coerce')
        df = df.dropna(subset=['timestamp'])
    return df

# ── Threat Detection Engine ────────────────────────────────────────────────────
def detect_threats(df):
    threats = []
    if df.empty:
        return pd.DataFrame(threats)

    for _, row in df.iterrows():
        try:
            payload = json.loads(row['payload']) if row['payload'] else {}
            et = row['eventType']

            # Suspicious executable downloads
            if et == 'downloads.created':
                fname = payload.get('filename', '') or payload.get('url', '')
                if any(fname.lower().endswith(ext) for ext in ('.exe','.bat','.ps1','.vbs','.scr','.msi','.hta','.cmd')):
                    threats.append({
                        'Time': row['timestamp'], 'Severity': '🔴 Critical',
                        'Type': 'Malicious Download',
                        'MITRE': 'T1105', 'Detail': f'Executable dropped: {fname}'
                    })

            # XSS via document.write
            if et in ('security.documentWrite', 'security.documentWriteln'):
                cl = payload.get('contentLength', 0)
                if cl > 100:
                    threats.append({
                        'Time': row['timestamp'], 'Severity': '🔴 Critical',
                        'Type': 'XSS Payload Injection',
                        'MITRE': 'T1059.007', 'Detail': f'Payload length: {cl} chars'
                    })

            # Drive-by plugin exploit
            if et == 'dom.pluginInjected':
                data = payload.get('data', '') or ''
                threats.append({
                    'Time': row['timestamp'], 'Severity': '🔴 Critical',
                    'Type': 'Drive-by Exploit Plugin',
                    'MITRE': 'T1203', 'Detail': f'Plugin source: {data[:80]}'
                })

            # Rogue script injection
            if et == 'dom.scriptInjected' and payload.get('src'):
                threats.append({
                    'Time': row['timestamp'], 'Severity': '🔴 Critical',
                    'Type': 'Rogue Script Injection',
                    'MITRE': 'T1059.007', 'Detail': f'Script src: {payload["src"][:80]}'
                })

            # CSP violation
            if et == 'security.cspViolation':
                threats.append({
                    'Time': row['timestamp'], 'Severity': '🟡 Medium',
                    'Type': 'CSP Bypass Attempt',
                    'MITRE': 'T1027', 'Detail': f'Blocked: {payload.get("blockedURI", "Unknown")}'
                })

            # Suspicious link click
            if et == 'navigation.linkClick' and payload.get('isSuspicious'):
                threats.append({
                    'Time': row['timestamp'], 'Severity': '🟠 High',
                    'Type': 'Suspicious Link Click',
                    'MITRE': 'T1204.001', 'Detail': f'href: {payload.get("href", "")[:80]}'
                })

            # Credential harvesting form
            if et == 'security.formSubmit' and payload.get('hasPasswordField'):
                threats.append({
                    'Time': row['timestamp'], 'Severity': '🟠 High',
                    'Type': 'Credential Harvesting Form',
                    'MITRE': 'T1056.004', 'Detail': f'Cross-site: {payload.get("isCrossSite", False)}'
                })

            # JS errors (exploit crash signatures)
            if et == 'security.jsError':
                threats.append({
                    'Time': row['timestamp'], 'Severity': '🟡 Medium',
                    'Type': 'Exploit Crash Signature',
                    'MITRE': 'T1203', 'Detail': f'{payload.get("message", "Unknown error")[:80]}'
                })

        except Exception:
            continue

    return pd.DataFrame(threats)

# ── Main Dashboard ─────────────────────────────────────────────────────────────
def main():
    # Sidebar
    with st.sidebar:
        st.image("https://img.icons8.com/fluency/96/security-shield-green.png", width=64)
        st.title("OpenBDR")
        st.caption("Browser Detection & Response")
        st.divider()
        st.markdown(f"**Database:** `{DB_PATH}`")
        auto_refresh = st.toggle("Auto-Refresh (5s)", value=True)
        if auto_refresh:
            st.markdown("🟢 Live monitoring active")
        st.divider()
        st.markdown("**MITRE ATT&CK Coverage**")
        st.markdown(f"`{len(MITRE_MAP)}` techniques mapped")
        st.divider()
        st.caption(f"Dashboard loaded: {datetime.now().strftime('%H:%M:%S')}")

    # Header
    st.markdown("# 🛡️ OpenBDR Threat Dashboard")
    st.markdown("Real-time Browser Detection & Response — powered by SQLite telemetry")

    df = load_data()

    if df.empty:
        st.warning(f"No telemetry data found. Ensure OpenBDR is running and connected to SQLite at `{DB_PATH}`")
        st.info("💡 **Tip:** Open the Attack Simulator (`simulation/attack_simulator.html`) in Chrome to generate test data.")
        return

    # ── KPI Metrics ────────────────────────────────────────────────────────────
    threat_df = detect_threats(df)
    critical_count = len(threat_df[threat_df['Severity'].str.contains('Critical')]) if not threat_df.empty else 0
    high_count = len(threat_df[threat_df['Severity'].str.contains('High')]) if not threat_df.empty else 0

    c1, c2, c3, c4, c5 = st.columns(5)
    c1.metric("Total Events", f"{len(df):,}")
    c2.metric("🔴 Critical", critical_count)
    c3.metric("🟠 High", high_count)
    c4.metric("Event Types", df['eventType'].nunique())
    c5.metric("Sessions", len(df[df['eventType'] == 'session.start']))

    st.divider()

    # ── Threat Alerts ──────────────────────────────────────────────────────────
    st.subheader("🚨 Threat Intelligence Feed")

    if not threat_df.empty:
        st.error(f"**{len(threat_df)} threat indicators** detected across {threat_df['Type'].nunique()} categories")
        st.dataframe(
            threat_df.sort_values('Time', ascending=False),
            use_container_width=True,
            column_config={
                'Time': st.column_config.DatetimeColumn(format='YYYY-MM-DD HH:mm:ss'),
                'MITRE': st.column_config.TextColumn(width='small'),
            }
        )
    else:
        st.success("✅ No active threats detected. System nominal.")

    st.divider()

    # ── Charts ─────────────────────────────────────────────────────────────────
    st.subheader("📊 Telemetry Analysis")
    tab1, tab2, tab3 = st.tabs(["⏱️ Activity Timeline", "📋 Event Distribution", "🎯 MITRE Coverage"])

    with tab1:
        timeline = df.copy()
        timeline['minute'] = timeline['timestamp'].dt.floor('Min')
        grouped = timeline.groupby('minute').size().reset_index(name='count')
        fig = px.area(grouped, x='minute', y='count',
                      title='Telemetry Events Over Time',
                      color_discrete_sequence=['#00d9ff'])
        fig.update_layout(
            plot_bgcolor='rgba(0,0,0,0)', paper_bgcolor='rgba(0,0,0,0)',
            font_color='#888', xaxis_title='Time', yaxis_title='Events/Min',
            xaxis=dict(gridcolor='rgba(255,255,255,0.05)'),
            yaxis=dict(gridcolor='rgba(255,255,255,0.05)'),
        )
        st.plotly_chart(fig, use_container_width=True)

    with tab2:
        dist = df['eventType'].value_counts().head(15).reset_index()
        dist.columns = ['Event Type', 'Count']
        fig2 = px.bar(dist, x='Count', y='Event Type', orientation='h',
                      title='Top 15 Event Types', color='Count',
                      color_continuous_scale='Tealgrn')
        fig2.update_layout(
            plot_bgcolor='rgba(0,0,0,0)', paper_bgcolor='rgba(0,0,0,0)',
            font_color='#888', yaxis={'categoryorder': 'total ascending'},
            coloraxis_showscale=False,
        )
        st.plotly_chart(fig2, use_container_width=True)

    with tab3:
        # Show which MITRE techniques we have actual data for
        detected_types = set(df['eventType'].unique())
        mitre_data = []
        for et, (tid, name, sev) in MITRE_MAP.items():
            mitre_data.append({
                'Technique ID': tid, 'Name': name, 'Severity': sev,
                'Event Type': et, 'Detected': '✅ Yes' if et in detected_types else '—'
            })
        mitre_df = pd.DataFrame(mitre_data)
        st.dataframe(mitre_df, use_container_width=True, hide_index=True)

    st.divider()

    # ── Raw Log Explorer ───────────────────────────────────────────────────────
    st.subheader("🔍 Raw Telemetry Explorer")
    col_filter, col_limit = st.columns([3, 1])
    with col_filter:
        type_filter = st.multiselect("Filter by Event Type", options=sorted(df['eventType'].unique()))
    with col_limit:
        row_limit = st.number_input("Max rows", min_value=10, max_value=1000, value=100, step=50)

    filtered = df if not type_filter else df[df['eventType'].isin(type_filter)]
    display_df = filtered.head(row_limit).copy()
    display_df['payload'] = display_df['payload'].apply(
        lambda x: x[:120] + '...' if isinstance(x, str) and len(x) > 120 else x
    )
    st.dataframe(display_df, use_container_width=True)

    # ── Auto-refresh mechanism ─────────────────────────────────────────────────
    if auto_refresh:
        import time
        time.sleep(5)
        st.rerun()

if __name__ == "__main__":
    main()
