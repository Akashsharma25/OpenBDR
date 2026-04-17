/**
 * OpenBDR - Native Messaging Logger Client
 * Communicates with the native host for direct file system access.
 * 
 * RESILIENCE FEATURES:
 * - Infinite reconnection with exponential backoff (1s → 60s cap)
 * - Auto-reconnect on every log() call if disconnected
 * - No hard limit on retry attempts — the extension never gives up
 */

const NATIVE_HOST_NAME = 'com.openbdr.host';

/**
 * Native Logger class that communicates with the Python host
 */
class NativeLogger {
    constructor() {
        this.port = null;
        this.connected = false;
        this.isConnecting = false;  // Prevent duplicate connect() calls
        this.pendingMessages = [];
        this.eventBuffer = [];
        this.messageId = 0;
        this.callbacks = new Map();
        this.reconnectAttempts = 0;
        this.reconnectDelay = 1000; // Start at 1 second
        this.maxReconnectDelay = 60000; // Cap at 60 seconds
        this.reconnectTimer = null;
        this.status = {
            connected: false,
            logDir: null,
            currentFile: null,
            currentSize: 0
        };
    }

    /**
     * Initialize connection to native host
     */
    async init() {
        return this.connect();
    }

    /**
     * Connect to native host with infinite retry
     */
    connect() {
        if (this.port) {
            try { this.port.disconnect(); } catch (e) {}
            this.port = null;
            this.connected = false;
        }

        this.isConnecting = true;

        return new Promise((resolve) => {
            try {
                console.log(`[OpenBDR] Connecting to native host: ${NATIVE_HOST_NAME}`);
                this.port = chrome.runtime.connectNative(NATIVE_HOST_NAME);

                this.port.onMessage.addListener((message) => {
                    this.handleMessage(message);
                });

                this.port.onDisconnect.addListener(() => {
                    const error = chrome.runtime.lastError;
                    console.warn('[OpenBDR] Native host port disconnected:', error?.message || 'Host process exited');
                    this.handleDisconnect();
                });

                // Send ping to verify connection
                this.sendMessage({ type: 'PING' })
                    .then(async (response) => {
                        if (response && response.pong) {
                            this.connected = true;
                            this.isConnecting = false;
                            this.reconnectAttempts = 0;
                            this.reconnectDelay = 1000; // Reset backoff
                            this.status.connected = true;
                            console.log('[OpenBDR] Native host handshake successful');

                            // Send session start
                            await this.sendSessionStart();

                            // Flush any events that were buffered while disconnected
                            if (this.eventBuffer.length > 0) {
                                console.log(`[OpenBDR] Flushing ${this.eventBuffer.length} buffered events to SQLite...`);
                                await this.flushBuffer();
                            }

                            resolve(true);
                        } else {
                            console.warn('[OpenBDR] Native host responded but ping failed');
                            this.connected = false;
                            this.isConnecting = false;
                            this.status.connected = false;
                            this.scheduleReconnect();
                            resolve(false);
                        }
                    })
                    .catch((err) => {
                        console.error('[OpenBDR] Native host handshake timeout or error:', err.message);
                        this.connected = false;
                        this.isConnecting = false;
                        this.status.connected = false;
                        this.scheduleReconnect();
                        resolve(false);
                    });

            } catch (e) {
                console.error('[OpenBDR] Fatal error during native host connection:', e);
                this.connected = false;
                this.isConnecting = false;
                this.status.connected = false;
                this.scheduleReconnect();
                resolve(false);
            }
        });
    }

    /**
     * Handle incoming message from native host
     */
    handleMessage(message) {
        // Check if this is a response to a pending request
        if (message._id && this.callbacks.has(message._id)) {
            const callback = this.callbacks.get(message._id);
            this.callbacks.delete(message._id);
            callback(message);
        }

        // Update status if returned
        if (message.currentFile !== undefined) {
            this.status.currentFile = message.currentFile;
        }
        if (message.currentSize !== undefined) {
            this.status.currentSize = message.currentSize;
        }
        if (message.logDir !== undefined) {
            this.status.logDir = message.logDir;
        }
    }

    /**
     * Handle disconnect — schedule infinite reconnect with backoff
     */
    handleDisconnect() {
        this.connected = false;
        this.port = null;
        this.status.connected = false;
        this.isConnecting = false;

        // Clear any pending callbacks to prevent memory leaks
        for (const [id, callback] of this.callbacks.entries()) {
            // Don't call them — just discard
            this.callbacks.delete(id);
        }

        this.scheduleReconnect();
    }

    /**
     * Schedule a reconnection with exponential backoff
     */
    scheduleReconnect() {
        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
        }

        this.reconnectAttempts++;
        // Exponential backoff: 1s, 2s, 4s, 8s, 16s, 32s, 60s (cap)
        this.reconnectDelay = Math.min(
            1000 * Math.pow(2, this.reconnectAttempts - 1),
            this.maxReconnectDelay
        );

        console.log(`[OpenBDR] Reconnect scheduled in ${this.reconnectDelay / 1000}s (attempt #${this.reconnectAttempts})`);
        this.reconnectTimer = setTimeout(() => this.connect(), this.reconnectDelay);
    }

    /**
     * Ensure the connection is alive, reconnect if needed
     */
    async ensureConnection() {
        if (this.connected) return true;
        if (this.isConnecting) return false;
        return this.connect();
    }

    /**
     * Send message to native host with callback
     */
    sendMessage(message) {
        return new Promise((resolve, reject) => {
            if (!this.port) {
                reject(new Error('Not connected to native host'));
                return;
            }

            const id = ++this.messageId;
            message._id = id;

            // Set timeout for response
            const timeout = setTimeout(() => {
                this.callbacks.delete(id);
                reject(new Error('Timeout waiting for native host response'));
            }, 15000);

            this.callbacks.set(id, (response) => {
                clearTimeout(timeout);
                resolve(response);
            });

            try {
                this.port.postMessage(message);
            } catch (e) {
                clearTimeout(timeout);
                this.callbacks.delete(id);
                reject(e);
            }
        });
    }

    /**
     * Send session start event
     */
    async sendSessionStart() {
        try {
            const response = await this.sendMessage({
                type: 'SESSION_START',
                payload: {
                    extensionVersion: chrome.runtime.getManifest().version,
                    browserInfo: navigator.userAgent,
                    startTime: new Date().toISOString()
                }
            });
            console.log('[OpenBDR] Session started, logging to:', response.db || response.file);
            return response;
        } catch (e) {
            console.error('[OpenBDR] Failed to send session start:', e);
            return null;
        }
    }

    /**
     * Send session end event
     */
    async sendSessionEnd() {
        if (!this.connected) return;

        try {
            // Flush any buffered events first
            if (this.eventBuffer.length > 0) {
                await this.flushBuffer();
            }

            await this.sendMessage({
                type: 'SESSION_END',
                payload: {
                    endTime: new Date().toISOString()
                }
            });
            console.log('[OpenBDR] Session ended');
        } catch (e) {
            console.error('[OpenBDR] Failed to send session end:', e);
        }
    }

    /**
     * Log an event — auto-reconnects if disconnected
     */
    async log(eventType, payload, metadata = {}) {
        const event = {
            timestamp: new Date().toISOString(),
            eventId: this.generateEventId(),
            eventType: eventType,
            payload: payload,
            metadata: {
                extensionVersion: chrome.runtime.getManifest().version,
                ...metadata
            }
        };

        if (this.connected) {
            // Send directly to native host
            try {
                await this.sendMessage({
                    type: 'LOG_EVENT',
                    event: event
                });
            } catch (e) {
                // Buffer for later
                this.eventBuffer.push(event);
                // Trigger reconnect
                this.ensureConnection();
            }
        } else {
            // Buffer events when not connected
            this.eventBuffer.push(event);

            // Limit buffer size
            if (this.eventBuffer.length > 1000) {
                console.warn(`[OpenBDR] Buffer overflow, dropping oldest ${this.eventBuffer.length - 500} events`);
                this.eventBuffer = this.eventBuffer.slice(-500);
            }

            // Try to reconnect
            this.ensureConnection();
        }

        return event;
    }

    /**
     * Flush buffered events to native host
     */
    async flushBuffer() {
        if (!this.connected || this.eventBuffer.length === 0) return;

        try {
            const events = [...this.eventBuffer];
            await this.sendMessage({
                type: 'LOG_BATCH',
                events: events
            });
            this.eventBuffer = [];
            console.log(`[OpenBDR] Flushed ${events.length} buffered events`);
        } catch (e) {
            console.error('[OpenBDR] Failed to flush buffer:', e);
        }
    }

    /**
     * Generate unique event ID
     */
    generateEventId() {
        return `${Date.now()}-${Math.random().toString(36).substring(2, 11)}`;
    }

    /**
     * Get current event count in buffer
     */
    getEventCount() {
        return this.eventBuffer.length;
    }

    /**
     * Get stats from native host
     */
    async getStats() {
        let stats = {
            connected: this.connected,
            eventCount: this.eventBuffer.length,
            bufferedEvents: this.eventBuffer.length,
            ...this.status
        };

        if (this.connected) {
            try {
                const response = await this.sendMessage({ type: 'GET_STATUS' });
                this.status = { ...this.status, ...response };
                stats = { ...stats, ...response };
            } catch (e) {
                console.error('[OpenBDR] Failed to get stats:', e);
            }
        }

        return stats;
    }

    /**
     * Update configuration
     */
    async setConfig(config) {
        if (!this.connected) {
            throw new Error('Not connected to native host');
        }

        return this.sendMessage({
            type: 'SET_CONFIG',
            config: config
        });
    }

    /**
     * Check if connected to native host
     */
    isConnected() {
        return this.connected;
    }

    /**
     * Clear buffered events
     */
    async clear() {
        this.eventBuffer = [];
        return Promise.resolve();
    }
}

// Singleton instance
const nativeLogger = new NativeLogger();
