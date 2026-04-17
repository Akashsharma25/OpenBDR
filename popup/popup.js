/**
 * OpenBDR - Popup Script
 * Handles popup UI for telemetry statistics and settings.
 */

document.addEventListener('DOMContentLoaded', async () => {
    const contentEl = document.getElementById('content');

    try {
        // Get stats from background
        const stats = await chrome.runtime.sendMessage({ type: 'GET_STATS' });

        if (!stats) {
            throw new Error('Could not retrieve stats');
        }

        // Render the stats UI
        renderStats(stats);
    } catch (error) {
        contentEl.innerHTML = `
      <div class="error">
        <strong>Error</strong><br>
        Failed to load telemetry data
      </div>
    `;
        console.error('[OpenBDR Popup] Error:', error);
    }
});

/**
 * Render stats UI
 */
function escapeHTML(str) {
    if (typeof str !== 'string') return String(str);
    return str.replace(/[&<>'"]/g, 
        tag => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            "'": '&#39;',
            '"': '&quot;'
        }[tag] || tag)
    );
}

function renderStats(stats) {
    const contentEl = document.getElementById('content');

    // Format event types
    const eventTypesHtml = Object.entries(stats.eventTypes || {})
        .sort((a, b) => b[1] - a[1])
        .map(([type, count]) => `
      <div class="event-type-row">
        <span class="event-type-name">${escapeHTML(type)}</span>
        <span class="event-type-count">${count}</span>
      </div>
    `)
        .join('') || '<div class="event-type-row"><span class="event-type-name">No events yet</span></div>';

    const connectedClass = stats.connected ? 'status-connected' : 'status-fallback';
    const statusText = stats.connected ? '● SQLite (Connected)' : '● Offline (Buffering)';
    const safeDbFile = escapeHTML(stats.dbFile || '~/.openbdr/openbdr.db');

    contentEl.innerHTML = `
    <div class="connection-status">
      <span class="${connectedClass}">${statusText}</span>
      <span class="status-size">${stats.bufferedEvents || 0} buffered</span>
    </div>
    
    <div class="stats-grid">
      <div class="stat-card full">
        <div class="stat-value">${stats.totalEvents || 0}</div>
        <div class="stat-label">Total Events in SQLite</div>
      </div>
    </div>
    
    <div class="partition-info">
      <div class="label">Database Location</div>
      <div class="path">${safeDbFile}</div>
    </div>
    
    <div class="settings-section">
      <h3>Settings</h3>
      <div class="setting-row">
        <span class="setting-label">Database Path</span>
        <input type="text" id="dbFile" class="setting-input" 
               value="${safeDbFile}" 
               placeholder="~/.openbdr/openbdr.db">
      </div>
    </div>
    
    <div class="event-types">
      <h3>Session Breakdown</h3>
      ${eventTypesHtml}
    </div>
    
    <div class="actions">
      <button id="btn-reconnect" class="btn-primary">Reconnect Host</button>
      <button id="btn-clear-session" class="btn-danger">Clear Session</button>
      <button id="saveBtn" class="btn-secondary" style="margin-top: 8px;">Update Path</button>
    </div>
  `;

    // Setup event listeners
    setupEventListeners();
}

/**
 * Setup button event listeners
 */
function setupEventListeners() {
    // ── Reconnect button ──────────────────────────────────────────────────────────
    document.getElementById('btn-reconnect')?.addEventListener('click', async () => {
        const btn = document.getElementById('btn-reconnect');
        const statusEl = document.querySelector('.connection-status span:first-child');

        btn.disabled = true;
        btn.textContent = 'Reconnecting…';

        try {
            const response = await chrome.runtime.sendMessage({ type: 'RECONNECT_HOST' });

            if (response?.success) {
                btn.textContent = '✓ Connected';
                if (statusEl) {
                    statusEl.textContent = '● SQLite (Connected)';
                    statusEl.className = 'status-connected';
                }
            } else {
                btn.textContent = '✗ Failed';
                if (statusEl) {
                    statusEl.textContent = '● Offline (Failed)';
                    statusEl.className = 'status-fallback';
                }
            }
        } catch (e) {
            btn.textContent = '✗ Error';
            if (statusEl) statusEl.textContent = '● Error';
        } finally {
            setTimeout(() => {
                btn.disabled = false;
                btn.textContent = 'Reconnect Host';
                location.reload();
            }, 2000);
        }
    });

    // ── Clear Session button ──────────────────────────────────────────────────────
    document.getElementById('btn-clear-session')?.addEventListener('click', async () => {
        const btn = document.getElementById('btn-clear-session');

        if (!confirm('Start a new session? The dashboard will show only events from this point forward. Old data is preserved in the SQLite database.')) {
            return;
        }

        btn.disabled = true;
        btn.textContent = 'Clearing…';

        try {
            const response = await chrome.runtime.sendMessage({ type: 'RESET_SESSION' });

            if (response?.success) {
                btn.textContent = '✓ New Session Started';
            } else {
                btn.textContent = '✗ Failed';
            }
        } catch (e) {
            btn.textContent = '✗ Error';
            console.error('[OpenBDR] RESET_SESSION failed:', e);
        } finally {
            setTimeout(() => {
                btn.disabled = false;
                btn.textContent = 'Clear Session';
                location.reload();
            }, 2000);
        }
    });

    // Save Settings button
    document.getElementById('saveBtn')?.addEventListener('click', async () => {
        const btn = document.getElementById('saveBtn');
        const dbFile = document.getElementById('dbFile')?.value;

        btn.textContent = 'Updating...';

        try {
            await chrome.runtime.sendMessage({
                type: 'UPDATE_CONFIG',
                config: { dbFile }
            });
            btn.textContent = 'Updated!';
            setTimeout(() => location.reload(), 1500);
        } catch (e) {
            btn.textContent = 'Error';
            setTimeout(() => { btn.textContent = 'Update Path'; }, 1500);
        }
    });
}
