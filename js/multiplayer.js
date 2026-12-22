/**
 * Maqueen Studio 3D — Automatic Local Network (LAN) & Multi-Tab Arena
 *
 * Architecture:
 * 1. Automatic Same-Network Discovery:
 *    - Detects other PCs on the same Wi-Fi/LAN by hashing the shared public IP
 *      (never transmitting the raw IP) + connecting to a lightweight MQTT-over-WSS
 *      signaling/relay broker (zero server setup, works on GitHub Pages HTTPS).
 *    - Simultaneously uses BroadcastChannel for 0 ms same-PC / multi-tab discovery.
 *    - Emits onStatusChange whenever another PC/tab is detected so the UI can show
 *      the "Rejoindre le réseau local" button automatically.
 *
 * 2. Real-Time Synchronized LAN Arena:
 *    - Each player programs their own micro:bit(s) & uses their own Gamepad privately.
 *    - Only when a player joins the LAN Arena (`inArena = true`) are their robot(s)
 *      and micro:bit Radio packets synchronized with other joined players.
 *    - Remote robots are smoothly interpolated at 60 FPS (with dead-reckoning) for
 *      fluid robot-to-robot combat, collisions, and ultrasonic detection.
 */
(function (global) {
  'use strict';

  const BROKER_URLS = [
    'wss://broker.emqx.io:8084/mqtt',
    'wss://broker.hivemq.com:8884/mqtt'
  ];

  const PLAYER_COLORS = [
    0x10b981, // Emerald
    0xec4899, // Pink
    0x3b82f6, // Blue
    0xf59e0b, // Amber
    0x8b5cf6, // Violet
    0xef4444  // Red
  ];

  /**
   * Minimal zero-dependency MQTT 3.1.1 client over native browser WebSocket (QoS 0).
   */
  class MiniMqttClient {
    constructor(urls, onMessage, onStateChange) {
      this.urls = urls;
      this.urlIdx = 0;
      this.onMessage = onMessage;
      this.onStateChange = onStateChange;
      this.ws = null;
      this.connected = false;
      this.closed = false;
      this.subscriptions = new Set();
      this._pktId = 1;
      this._pingTimer = null;
      this._reconnectTimer = null;
      this._enc = new TextEncoder();
      this._dec = new TextDecoder();
    }

    connect() {
      if (this.closed) return;
      this._cleanupSocket();
      const url = this.urls[this.urlIdx % this.urls.length];
      let ws;
      try {
        ws = new WebSocket(url, 'mqtt');
      } catch (_) {
        this._scheduleReconnect();
        return;
      }
      ws.binaryType = 'arraybuffer';
      this.ws = ws;

      const connectTimeout = setTimeout(() => {
        if (!this.connected && this.ws === ws) {
          try { ws.close(); } catch (_) {}
        }
      }, 6000);

      ws.onopen = () => {
        if (this.ws !== ws) return;
        const clientId = 'mq3d_' + Math.random().toString(36).slice(2, 10);
        this._sendConnect(clientId);
      };

      ws.onmessage = (ev) => {
        if (this.ws !== ws) return;
        const buf = new Uint8Array(ev.data);
        this._parsePackets(buf, connectTimeout);
      };

      ws.onerror = () => {};

      ws.onclose = () => {
        clearTimeout(connectTimeout);
        if (this.ws !== ws) return;
        const wasConnected = this.connected;
        this.connected = false;
        this._stopPing();
        if (wasConnected && this.onStateChange) this.onStateChange(false);
        if (!this.closed) {
          this.urlIdx = (this.urlIdx + 1) % this.urls.length;
          this._scheduleReconnect();
        }
      };
    }

    _cleanupSocket() {
      this._stopPing();
      clearTimeout(this._reconnectTimer);
      if (this.ws) {
        const old = this.ws;
        this.ws = null;
        try { old.onclose = null; old.onmessage = null; old.close(); } catch (_) {}
      }
      this.connected = false;
    }

    _scheduleReconnect() {
      if (this.closed) return;
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = setTimeout(() => this.connect(), 3000);
    }

    _stopPing() {
      if (this._pingTimer) {
        clearInterval(this._pingTimer);
        this._pingTimer = null;
      }
    }

    _encodeVarInt(n) {
      const out = [];
      do {
        let byte = n % 128;
        n = Math.floor(n / 128);
        if (n > 0) byte |= 0x80;
        out.push(byte);
      } while (n > 0);
      return out;
    }

    _encodeStr(str) {
      const bytes = this._enc.encode(str);
      const out = new Uint8Array(2 + bytes.length);
      out[0] = (bytes.length >> 8) & 0xff;
      out[1] = bytes.length & 0xff;
      out.set(bytes, 2);
      return out;
    }

    _sendConnect(clientId) {
      // Protocol name "MQTT", level 4 (3.1.1), flags 0x02 (CleanSession), keepAlive 45s
      const varHdr = new Uint8Array([0, 4, 77, 81, 84, 84, 4, 0x02, 0, 45]);
      const cid = this._encodeStr(clientId);
      const rem = this._encodeVarInt(varHdr.length + cid.length);
      const pkt = new Uint8Array(1 + rem.length + varHdr.length + cid.length);
      let o = 0;
      pkt[o++] = 0x10; // CONNECT
      pkt.set(rem, o); o += rem.length;
      pkt.set(varHdr, o); o += varHdr.length;
      pkt.set(cid, o);
      this._sendRaw(pkt);
    }

    subscribe(topic) {
      this.subscriptions.add(topic);
      if (this.connected) this._sendSubscribe(topic);
    }

    unsubscribe(topic) {
      this.subscriptions.delete(topic);
      if (!this.connected) return;
      const pid = (this._pktId = (this._pktId % 65534) + 1);
      const tBytes = this._encodeStr(topic);
      const rem = this._encodeVarInt(2 + tBytes.length);
      const pkt = new Uint8Array(1 + rem.length + 2 + tBytes.length);
      let o = 0;
      pkt[o++] = 0xa2; // UNSUBSCRIBE
      pkt.set(rem, o); o += rem.length;
      pkt[o++] = (pid >> 8) & 0xff;
      pkt[o++] = pid & 0xff;
      pkt.set(tBytes, o);
      this._sendRaw(pkt);
    }

    _sendSubscribe(topic) {
      const pid = (this._pktId = (this._pktId % 65534) + 1);
      const tBytes = this._encodeStr(topic);
      const rem = this._encodeVarInt(2 + tBytes.length + 1);
      const pkt = new Uint8Array(1 + rem.length + 2 + tBytes.length + 1);
      let o = 0;
      pkt[o++] = 0x82; // SUBSCRIBE (QoS 1 header flags)
      pkt.set(rem, o); o += rem.length;
      pkt[o++] = (pid >> 8) & 0xff;
      pkt[o++] = pid & 0xff;
      pkt.set(tBytes, o); o += tBytes.length;
      pkt[o] = 0x00; // Requested QoS 0
      this._sendRaw(pkt);
    }

    publish(topic, jsonPayload) {
      if (!this.connected) return false;
      const tBytes = this._encodeStr(topic);
      const pBytes = this._enc.encode(jsonPayload);
      const rem = this._encodeVarInt(tBytes.length + pBytes.length);
      const pkt = new Uint8Array(1 + rem.length + tBytes.length + pBytes.length);
      let o = 0;
      pkt[o++] = 0x30; // PUBLISH QoS 0
      pkt.set(rem, o); o += rem.length;
      pkt.set(tBytes, o); o += tBytes.length;
      pkt.set(pBytes, o);
      return this._sendRaw(pkt);
    }

    _sendRaw(bytes) {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
      try {
        this.ws.send(bytes);
        return true;
      } catch (_) {
        return false;
      }
    }

    _parsePackets(buf, connectTimeout) {
      let i = 0;
      while (i < buf.length) {
        const header = buf[i++];
        const pktType = header >> 4;
        const qos = (header >> 1) & 0x03;

        // Decode Remaining Length
        let mult = 1;
        let remLen = 0;
        let byte = 0;
        do {
          if (i >= buf.length) return;
          byte = buf[i++];
          remLen += (byte & 0x7f) * mult;
          mult *= 128;
        } while ((byte & 0x80) !== 0);

        const end = i + remLen;
        if (end > buf.length) return;

        if (pktType === 2) {
          // CONNACK
          clearTimeout(connectTimeout);
          if (remLen >= 2 && buf[i + 1] === 0) {
            this.connected = true;
            for (const t of this.subscriptions) this._sendSubscribe(t);
            this._stopPing();
            this._pingTimer = setInterval(() => {
              this._sendRaw(new Uint8Array([0xc0, 0x00])); // PINGREQ
            }, 25000);
            if (this.onStateChange) this.onStateChange(true);
          }
        } else if (pktType === 3) {
          // PUBLISH
          if (i + 2 <= end) {
            const tLen = (buf[i] << 8) | buf[i + 1];
            const tStart = i + 2;
            const tEnd = tStart + tLen;
            if (tEnd <= end) {
              const topic = this._dec.decode(buf.subarray(tStart, tEnd));
              const pStart = qos > 0 ? tEnd + 2 : tEnd;
              const payload = this._dec.decode(buf.subarray(pStart, end));
              if (this.onMessage) this.onMessage(topic, payload);
            }
          }
        }
        i = end;
      }
    }

    close() {
      this.closed = true;
      this._cleanupSocket();
    }
  }

  /**
   * Simple deterministic hash (FNV-1a 64-bit hex) so public IP is never exposed.
   */
  function hashNetworkKey(str) {
    let h1 = 0x811c9dc5;
    let h2 = 0x9e3779b9;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      h1 ^= c;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= c + i;
      h2 = Math.imul(h2, 0x85ebca6b);
    }
    return ((h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0')).slice(0, 12);
  }

  class MultiplayerArena {
    constructor(callbacks = {}) {
      this.peerId = 'p_' + Math.random().toString(36).slice(2, 9);
      this.playerName = 'Joueur ' + this.peerId.slice(2, 5).toUpperCase();
      this.playerColor = PLAYER_COLORS[Math.floor(Math.random() * PLAYER_COLORS.length)];

      // Network & Arena state
      this.lanKey = 'local'; // Auto-detected same-network hash or custom room code
      this.customRoom = '';  // Empty = auto-detect same Wi-Fi/LAN
      this.inArena = false;  // True only when user clicked "Rejoindre le réseau local"
      this.brokerConnected = false;

      // Peers on the same network: peerId -> { peerId, name, color, inArena, lastSeen, via }
      this.discoveredPeers = new Map();
      // Remote robots currently in the LAN arena: key -> { id, peerId, name, accentColor, physics, target, mbState, lastSeen }
      this.remoteRobots = new Map();

      // Deduplicate radio packets that may arrive via both BroadcastChannel and MQTT
      this._seenRadioIds = new Map();
      this._radioSeq = 0;

      // Callbacks
      this.onRemoteRadio = callbacks.onRemoteRadio || null;
      this.onStatusChange = callbacks.onStatusChange || null;
      this.onRemoteRobotRemoved = callbacks.onRemoteRobotRemoved || null;
      this.onRemoteTrackChange = callbacks.onRemoteTrackChange || null;
      this.onRemoteHit = callbacks.onRemoteHit || null;

      // Direct local Wi-Fi WebRTC P2P DataChannels (zero copy-paste, signaled automatically via MQTT)
      // peerId -> { pc, dc, open }
      this._rtcPeers = new Map();

      this._lastBroadcastMs = 0;
      this._lastMqttPoseMs = 0;
      this._bc = null;
      this._mqtt = null;

      // Start background same-network discovery immediately
      this._initDiscovery();

      // Periodic presence heartbeat & stale peer cleanup
      this._heartbeatTimer = setInterval(() => this._sendPresence(), 2200);
      this._pruneTimer = setInterval(() => this._pruneStalePeers(), 1500);

      if (typeof global.addEventListener === 'function') {
        global.addEventListener('beforeunload', () => this._sendBye());
      }
    }

    async _initDiscovery() {
      // 1. Instant same-PC / multi-tab discovery via BroadcastChannel
      this._openBroadcastChannel('auto');

      // 2. Auto-detect shared public IP (same Wi-Fi / school LAN / home box)
      let netKey = 'lan_fallback';
      try {
        const ip = await this._fetchPublicIp();
        if (ip) netKey = 'lan_' + hashNetworkKey('maqueen-studio-3d-v2:' + ip);
      } catch (_) {}

      if (!this.customRoom) {
        this.lanKey = netKey;
      }

      // 3. Connect lightweight MQTT-over-WSS client for cross-PC LAN discovery & WebRTC signaling
      this._mqtt = new MiniMqttClient(
        BROKER_URLS,
        (topic, payload) => this._onMqttMessage(topic, payload),
        (connected) => {
          this.brokerConnected = connected;
          if (connected) {
            this._resubscribeMqtt();
            this._sendPresence();
          }
          this._notifyStatus();
        }
      );
      this._resubscribeMqtt();
      this._mqtt.connect();
      this._sendPresence();
      this._notifyStatus();
    }

    async _fetchPublicIp() {
      const endpoints = [
        'https://api.ipify.org?format=json',
        'https://api64.ipify.org?format=json'
      ];
      for (const url of endpoints) {
        try {
          const ctrl = new AbortController();
          const tid = setTimeout(() => ctrl.abort(), 3500);
          const res = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
          clearTimeout(tid);
          if (res.ok) {
            const data = await res.json();
            if (data && data.ip) return String(data.ip).trim();
          }
        } catch (_) {}
      }
      return null;
    }

    _openBroadcastChannel(suffix) {
      if (this._bc) {
        try { this._bc.close(); } catch (_) {}
        this._bc = null;
      }
      if (typeof BroadcastChannel !== 'undefined') {
        this._bc = new BroadcastChannel(`maqueen-studio-3d:v2:${suffix}`);
        this._bc.onmessage = (ev) => this._handleIncoming(ev.data, 'local');
      }
    }

    _topicPresence() {
      return `maqueen3d/v2/${this.lanKey}/presence`;
    }

    _topicArena() {
      return `maqueen3d/v2/${this.lanKey}/arena`;
    }

    _topicSig() {
      return `maqueen3d/v2/${this.lanKey}/sig`;
    }

    _resubscribeMqtt() {
      if (!this._mqtt) return;
      for (const t of Array.from(this._mqtt.subscriptions)) {
        this._mqtt.unsubscribe(t);
      }
      this._mqtt.subscribe(this._topicPresence());
      if (this.inArena) {
        this._mqtt.subscribe(this._topicArena());
        this._mqtt.subscribe(this._topicSig());
      }
    }

    setPlayerName(name) {
      const clean = String(name || '').trim().slice(0, 20);
      if (clean) {
        this.playerName = clean;
        this._sendPresence();
        this._notifyStatus();
      }
    }

    /**
     * Switch to a custom room code (e.g., playing across different Wi-Fi/4G networks)
     * or pass empty string to return to automatic same-network LAN discovery.
     */
    setCustomRoom(roomCode) {
      const clean = String(roomCode || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 20);
      this._sendBye();
      this.discoveredPeers.clear();
      this._clearAllRemoteRobots();

      if (clean) {
        this.customRoom = clean;
        this.lanKey = 'room_' + hashNetworkKey('maqueen-room-v2:' + clean);
        this._openBroadcastChannel(clean);
      } else {
        this.customRoom = '';
        this._openBroadcastChannel('auto');
        this._fetchPublicIp().then((ip) => {
          if (!this.customRoom && ip) {
            this.lanKey = 'lan_' + hashNetworkKey('maqueen-studio-3d-v2:' + ip);
            this._resubscribeMqtt();
            this._sendPresence();
          }
        }).catch(() => {});
      }

      this._resubscribeMqtt();
      this._sendPresence();
      this._notifyStatus();
    }

    /**
     * Enter the shared LAN Arena (split-screen / shared 3D combat & testing mode).
     */
    enterArena() {
      if (this.inArena) return;
      this.inArena = true;
      if (this._mqtt) {
        this._mqtt.subscribe(this._topicArena());
        this._mqtt.subscribe(this._topicSig());
      }
      this._sendPresence();
      this._sendArena({
        type: 'arena-join',
        peerId: this.peerId,
        name: this.playerName,
        color: this.playerColor
      });
      // Give MQTT broker 350ms to register /sig subscription before initiating direct WebRTC P2P
      setTimeout(() => {
        if (!this.inArena) return;
        for (const [pid, info] of this.discoveredPeers.entries()) {
          if (info.inArena && info.via !== 'local') {
            this._maybeStartRtc(pid);
          }
        }
      }, 350);
      this._notifyStatus();
    }

    /**
     * Leave the shared LAN Arena and return to solo mode.
     * Background LAN discovery stays active so the user can rejoin anytime.
     */
    leaveArena() {
      if (!this.inArena) return;
      this._sendArena({ type: 'arena-leave', peerId: this.peerId });
      this.inArena = false;
      if (this._mqtt) {
        this._mqtt.unsubscribe(this._topicArena());
        this._mqtt.unsubscribe(this._topicSig());
      }
      this._closeAllRtc();
      this._clearAllRemoteRobots();
      this._sendPresence();
      this._notifyStatus();
    }

    _clearAllRemoteRobots() {
      for (const key of Array.from(this.remoteRobots.keys())) {
        this.remoteRobots.delete(key);
        if (this.onRemoteRobotRemoved) this.onRemoteRobotRemoved(key);
      }
    }

    // =========================================================================
    // Automatic Direct LAN WebRTC P2P DataChannel (Bundled ICE + Trickle, 60 Hz)
    // =========================================================================
    _sendSig(msg) {
      if (!this._mqtt || !this._mqtt.connected) return;
      this._mqtt.publish(this._topicSig(), JSON.stringify(msg));
    }

    _waitIceGathering(pc, timeoutMs = 850) {
      return new Promise((resolve) => {
        if (!pc || pc.iceGatheringState === 'complete') return resolve();
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          pc.removeEventListener('icegatheringstatechange', onState);
          resolve();
        };
        const onState = () => { if (pc.iceGatheringState === 'complete') finish(); };
        const timer = setTimeout(finish, timeoutMs);
        pc.addEventListener('icegatheringstatechange', onState);
      });
    }

    _maybeStartRtc(remotePeerId) {
      if (!this.inArena || typeof RTCPeerConnection === 'undefined') return;
      const existing = this._rtcPeers.get(remotePeerId);
      if (existing) {
        if (existing.open) return;
        if (performance.now() - (existing.createdAt || 0) < 5500) return;
        this._closeRtcPeer(remotePeerId);
      }
      // Deterministic initiator: smaller peerId creates the WebRTC offer
      if (this.peerId < remotePeerId) {
        this._createRtcConnection(remotePeerId, true);
      }
    }

    _createRtcConnection(remotePeerId, isInitiator) {
      this._closeRtcPeer(remotePeerId);
      const pc = new RTCPeerConnection({
        iceServers: [
          { urls: 'stun:stun.l.google.com:19302' },
          { urls: 'stun:stun1.l.google.com:19302' }
        ]
      });
      const entry = { pc, dc: null, open: false, pendingIce: [], sdpSent: false, createdAt: performance.now() };
      this._rtcPeers.set(remotePeerId, entry);

      pc.onicecandidate = (ev) => {
        // Trickle any late ICE candidates that arrive after bundled SDP was sent
        if (ev.candidate && entry.sdpSent) {
          this._sendSig({
            type: 'sig-ice',
            from: this.peerId,
            to: remotePeerId,
            candidate: ev.candidate.toJSON ? ev.candidate.toJSON() : ev.candidate
          });
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed' || pc.connectionState === 'disconnected') {
          this._closeRtcPeer(remotePeerId);
          this._notifyStatus();
        }
      };

      const attachDc = (dc) => {
        entry.dc = dc;
        dc.onopen = () => {
          entry.open = true;
          this.broadcastLocalRobots(null, true);
          this._notifyStatus();
        };
        dc.onclose = () => {
          entry.open = false;
          this._notifyStatus();
        };
        dc.onmessage = (ev) => {
          try {
            this._handleIncoming(JSON.parse(ev.data), 'p2p');
          } catch (_) {}
        };
      };

      if (isInitiator) {
        // Unordered + 0 retransmits = zero TCP head-of-line lag (real multiplayer game netcode!)
        const dc = pc.createDataChannel('mq3d', { ordered: false, maxRetransmits: 0 });
        attachDc(dc);
        pc.createOffer()
          .then((offer) => pc.setLocalDescription(offer))
          .then(() => this._waitIceGathering(pc, 850))
          .then(() => {
            if (this._rtcPeers.get(remotePeerId) !== entry) return;
            entry.sdpSent = true;
            this._sendSig({
              type: 'sig-offer',
              from: this.peerId,
              to: remotePeerId,
              sdp: pc.localDescription.toJSON ? pc.localDescription.toJSON() : pc.localDescription
            });
          })
          .catch(() => this._closeRtcPeer(remotePeerId));
      } else {
        pc.ondatachannel = (ev) => attachDc(ev.channel);
      }
      return entry;
    }

    async _handleSig(msg) {
      if (!this.inArena || msg.to !== this.peerId || !msg.from) return;
      const remotePeerId = msg.from;
      try {
        if (msg.type === 'sig-offer' && msg.sdp) {
          const entry = this._createRtcConnection(remotePeerId, false);
          await entry.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
          for (const c of entry.pendingIce.splice(0)) {
            await entry.pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
          }
          const ans = await entry.pc.createAnswer();
          await entry.pc.setLocalDescription(ans);
          await this._waitIceGathering(entry.pc, 850);
          if (this._rtcPeers.get(remotePeerId) !== entry) return;
          entry.sdpSent = true;
          this._sendSig({
            type: 'sig-answer',
            from: this.peerId,
            to: remotePeerId,
            sdp: entry.pc.localDescription.toJSON ? entry.pc.localDescription.toJSON() : entry.pc.localDescription
          });
        } else if (msg.type === 'sig-answer' && msg.sdp) {
          const entry = this._rtcPeers.get(remotePeerId);
          if (entry && entry.pc && entry.pc.signalingState === 'have-local-offer') {
            await entry.pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
            for (const c of entry.pendingIce.splice(0)) {
              await entry.pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
            }
          }
        } else if (msg.type === 'sig-ice' && msg.candidate) {
          const entry = this._rtcPeers.get(remotePeerId);
          if (entry && entry.pc) {
            if (entry.pc.remoteDescription) {
              await entry.pc.addIceCandidate(new RTCIceCandidate(msg.candidate)).catch(() => {});
            } else {
              entry.pendingIce.push(msg.candidate);
            }
          }
        }
      } catch (_) {}
    }

    _closeRtcPeer(remotePeerId) {
      const entry = this._rtcPeers.get(remotePeerId);
      if (!entry) return;
      this._rtcPeers.delete(remotePeerId);
      try { if (entry.dc) entry.dc.close(); } catch (_) {}
      try { if (entry.pc) entry.pc.close(); } catch (_) {}
    }

    _closeAllRtc() {
      for (const pid of Array.from(this._rtcPeers.keys())) {
        this._closeRtcPeer(pid);
      }
    }

    _getOpenP2PCount() {
      let n = 0;
      for (const e of this._rtcPeers.values()) {
        if (e.open && e.dc && e.dc.readyState === 'open') n++;
      }
      return n;
    }

    _sendPresence() {
      const msg = {
        type: 'presence',
        peerId: this.peerId,
        name: this.playerName,
        color: this.playerColor,
        inArena: this.inArena
      };
      if (this._bc) {
        try { this._bc.postMessage(msg); } catch (_) {}
      }
      if (this._mqtt && this._mqtt.connected) {
        this._mqtt.publish(this._topicPresence(), JSON.stringify(msg));
      }
      if (this.inArena) {
        for (const [pid, info] of this.discoveredPeers.entries()) {
          if (info.inArena && info.via !== 'local') {
            this._maybeStartRtc(pid);
          }
        }
        if (performance.now() - this._lastBroadcastMs > 250) {
          this.broadcastLocalRobots(null, true);
        }
      }
    }

    _sendBye() {
      const msg = { type: 'bye', peerId: this.peerId };
      if (this._bc) {
        try { this._bc.postMessage(msg); } catch (_) {}
      }
      if (this._mqtt && this._mqtt.connected) {
        this._mqtt.publish(this._topicPresence(), JSON.stringify(msg));
        if (this.inArena) {
          this._mqtt.publish(this._topicArena(), JSON.stringify(msg));
        }
      }
    }

    _sendArena(payload, highFreqPose = false) {
      if (!this.inArena) return;
      const serialized = JSON.stringify(payload);

      // 1. Instant same-PC BroadcastChannel
      if (this._bc) {
        try { this._bc.postMessage(payload); } catch (_) {}
      }

      // 2. Direct Local Wi-Fi WebRTC P2P DataChannels (~2-5ms latency!)
      let p2pSent = 0;
      for (const entry of this._rtcPeers.values()) {
        if (entry.open && entry.dc && entry.dc.readyState === 'open') {
          try {
            entry.dc.send(serialized);
            p2pSent++;
          } catch (_) {}
        }
      }

      // 3. MQTT fallback for peers that haven't established direct P2P yet
      if (this._mqtt && this._mqtt.connected) {
        const remoteLanArenaPeers = Array.from(this.discoveredPeers.values()).filter(p => p.inArena && p.via !== 'local').length;
        const allHaveP2P = remoteLanArenaPeers > 0 && p2pSent >= remoteLanArenaPeers;
        if (!highFreqPose || !allHaveP2P) {
          const now = performance.now();
          if (!highFreqPose || now - this._lastMqttPoseMs >= 33) {
            this._lastMqttPoseMs = now;
            this._mqtt.publish(this._topicArena(), serialized);
          }
        }
      }
    }

    /**
     * Broadcast local robots' motor commands + authoritative 3D pose (Fortnite-style netcode!).
     * Receiving PCs simulate the remote robot's REAL 240Hz MaqueenPhysics locally at 60 FPS!
     */
    broadcastLocalRobots(robotBoards, force = false) {
      if (robotBoards) this._lastLocalRobotBoards = robotBoards;
      if (!this.inArena) return;
      const boards = robotBoards || this._lastLocalRobotBoards;
      if (!boards || !boards.length) return;

      const now = performance.now();
      const intervalMs = this._getOpenP2PCount() > 0 ? 16 : 33;
      if (!force && now - this._lastBroadcastMs < intervalMs) return;
      this._lastBroadcastMs = now;

      const includeMeta = force || !this._lastMetaMs || (now - this._lastMetaMs >= 200);
      if (includeMeta) this._lastMetaMs = now;

      const list = [];
      for (const b of boards) {
        if (!b.physics) continue;
        const p = b.physics;
        const item = {
          boardId: b.id,
          cl: Math.round(p.cmdLeft || 0),
          cr: Math.round(p.cmdRight || 0),
          x: Math.round(p.x * 10000) / 10000,
          y: Math.round((p.y || 0) * 10000) / 10000,
          z: Math.round(p.z * 10000) / 10000,
          theta: Math.round(p.theta * 1000) / 1000,
          vx: Math.round(p.vx * 1000) / 1000,
          vy: Math.round((p.vy || 0) * 1000) / 1000,
          vz: Math.round(p.vz * 1000) / 1000,
          omega: Math.round((p.omega || 0) * 1000) / 1000,
          pitch: Math.round((p.pitch || 0) * 1000) / 1000,
          roll: Math.round((p.roll || 0) * 1000) / 1000,
          flipped: !!p.flipped
        };
        if (includeMeta) {
          item.name = `${this.playerName} · ${b.name}`;
          item.accentColor = this.playerColor;
          item.mass = p.params.mass;
          item.ledLeft = p.ledLeft;
          item.ledRight = p.ledRight;
          item.irLeft = p.irLeft;
          item.irRight = p.irRight;
          item.neopixels = p.neopixels;
          item.servo1 = p.servo1;
          item.servo2 = p.servo2;
          item.leds = b.runtime && b.runtime.state ? Array.from(b.runtime.state.leds) : null;
        }
        list.push(item);
      }

      this._sendArena({
        type: 'robots',
        peerId: this.peerId,
        robots: list
      }, true);
    }

    /**
     * Send a real-time sumo push / climb impulse when our local robot pushes a remote robot!
     */
    sendCombatHit(hit) {
      if (!this.inArena || !hit) return;
      const now = performance.now();
      if (this._lastHitSentMs && now - this._lastHitSentMs < 30) return;
      this._lastHitSentMs = now;
      this._sendArena({
        type: 'hit',
        peerId: this.peerId,
        targetPeerId: hit.targetPeerId,
        targetBoardId: hit.targetBoardId,
        dx: Math.round((hit.dx || 0) * 10000) / 10000,
        dz: Math.round((hit.dz || 0) * 10000) / 10000,
        ix: Math.round((hit.ix || 0) * 1000) / 1000,
        iy: Math.round((hit.iy || 0) * 1000) / 1000,
        iz: Math.round((hit.iz || 0) * 1000) / 1000,
        dPitch: Math.round((hit.dPitch || 0) * 1000) / 1000,
        dRoll: Math.round((hit.dRoll || 0) * 1000) / 1000
      }, false);
    }

    /**
     * Forward a local micro:bit radio packet to other players in the LAN Arena.
     */
    broadcastRadioPacket(sender, packet) {
      if (!this.inArena) return;
      const seqId = `${this.peerId}:${++this._radioSeq}`;
      this._sendArena({
        type: 'radio',
        seqId,
        peerId: this.peerId,
        fromName: `${this.playerName} (${sender.name})`,
        group: sender.radioGroup,
        power: sender.radioPower,
        packet
      }, false);
    }

    /**
     * Broadcast a preset track switch so players in the LAN Arena fight on the same track.
     */
    broadcastTrackPreset(trackId) {
      if (!this.inArena || !trackId) return;
      this._sendArena({
        type: 'track',
        peerId: this.peerId,
        trackId
      }, false);
    }

    /**
     * Compute a deterministic non-overlapping spawn slot index (0, 1, 2...)
     * among all peers currently in the LAN Arena.
     */
    getArenaSlotIndex() {
      if (!this.inArena) return 0;
      const ids = [this.peerId];
      for (const [pid, info] of this.discoveredPeers.entries()) {
        if (info.inArena) ids.push(pid);
      }
      ids.sort();
      return Math.max(0, ids.indexOf(this.peerId));
    }

    _onMqttMessage(topic, payload) {
      try {
        const msg = JSON.parse(payload);
        if (topic && topic.endsWith('/sig')) {
          this._handleSig(msg);
          return;
        }
        this._handleIncoming(msg, 'lan');
      } catch (_) {}
    }

    _handleIncoming(msg, via) {
      if (!msg || typeof msg !== 'object') return;
      if (msg.peerId === this.peerId) return;

      const now = performance.now();

      if (msg.type === 'presence') {
        const prev = this.discoveredPeers.get(msg.peerId);
        const changed = !prev || prev.inArena !== !!msg.inArena || prev.name !== msg.name;
        this.discoveredPeers.set(msg.peerId, {
          peerId: msg.peerId,
          name: msg.name || 'Autre PC',
          color: msg.color || 0xec4899,
          inArena: !!msg.inArena,
          lastSeen: now,
          via: via || 'lan'
        });
        if (!prev) {
          this._sendPresence();
        }
        if (this.inArena && msg.inArena && via !== 'local') {
          this._maybeStartRtc(msg.peerId);
        }
        if (changed) this._notifyStatus();
        return;
      }

      if (msg.type === 'bye') {
        this.discoveredPeers.delete(msg.peerId);
        this._closeRtcPeer(msg.peerId);
        this._removePeerRobots(msg.peerId);
        this._notifyStatus();
        return;
      }

      // All messages below only apply while we are inside the LAN Arena
      if (!this.inArena) return;

      if (msg.type === 'arena-join') {
        this.discoveredPeers.set(msg.peerId, {
          peerId: msg.peerId,
          name: msg.name || 'Autre PC',
          color: msg.color || 0xec4899,
          inArena: true,
          lastSeen: now,
          via: via || 'lan'
        });
        if (via !== 'local') this._maybeStartRtc(msg.peerId);
        this.broadcastLocalRobots(null, true);
        this._notifyStatus();
        return;
      }

      if (msg.type === 'arena-leave') {
        const p = this.discoveredPeers.get(msg.peerId);
        if (p) p.inArena = false;
        this._closeRtcPeer(msg.peerId);
        this._removePeerRobots(msg.peerId);
        this._notifyStatus();
        return;
      }

      if (msg.type === 'track' && msg.trackId && this.onRemoteTrackChange) {
        this.onRemoteTrackChange(msg.trackId);
        return;
      }

      if (msg.type === 'hit' && msg.targetPeerId === this.peerId && this.onRemoteHit) {
        this.onRemoteHit(msg);
        return;
      }

      if (msg.type === 'robots' && Array.isArray(msg.robots)) {
        const prevRemoteCount = this.remoteRobots.size;
        let statusChanged = false;
        const existingPeer = this.discoveredPeers.get(msg.peerId);
        if (!existingPeer) {
          this.discoveredPeers.set(msg.peerId, {
            peerId: msg.peerId,
            name: 'Joueur LAN',
            color: (msg.robots[0] && msg.robots[0].accentColor) || 0xec4899,
            inArena: true,
            lastSeen: now,
            via: via || 'lan'
          });
          statusChanged = true;
        } else {
          existingPeer.lastSeen = now;
          if (!existingPeer.inArena) {
            existingPeer.inArena = true;
            statusChanged = true;
          }
        }
        if (via !== 'local') this._maybeStartRtc(msg.peerId);

        const activeKeys = new Set();
        for (const r of msg.robots) {
          const key = `net_${msg.peerId}_${r.boardId}`;
          activeKeys.add(key);
          const existing = this.remoteRobots.get(key);
          const mbState = { leds: r.leds ? new Uint8Array(r.leds) : new Uint8Array(25) };

          const auth = {
            t: now,
            cl: r.cl || 0,
            cr: r.cr || 0,
            x: r.x, y: r.y || 0, z: r.z,
            theta: r.theta,
            vx: r.vx || 0, vy: r.vy || 0, vz: r.vz || 0,
            omega: r.omega || 0,
            pitch: r.pitch || 0,
            roll: r.roll || 0,
            flipped: !!r.flipped
          };

          if (!existing) {
            // Instantiate a REAL 240Hz MaqueenPhysics engine for this remote robot!
            // Your PC simulates it smoothly at 60 FPS locally using its live motor commands!
            const phys = global.MaqueenPhysics ? new global.MaqueenPhysics() : {};
            if (typeof phys.reset === 'function') {
              phys.reset(r.x, r.z, r.theta);
            } else {
              phys.x = r.x; phys.z = r.z; phys.theta = r.theta;
            }
            phys._peerId = msg.peerId;
            phys._boardId = r.boardId;
            phys.y = r.y || 0;
            phys.vx = r.vx || 0; phys.vy = r.vy || 0; phys.vz = r.vz || 0;
            phys.omega = r.omega || 0;
            phys.pitch = r.pitch || 0; phys.roll = r.roll || 0;
            phys.flipped = !!r.flipped;
            phys.cmdLeft = r.cl || 0;
            phys.cmdRight = r.cr || 0;
            phys.brakeLeft = (phys.cmdLeft === 0);
            phys.brakeRight = (phys.cmdRight === 0);
            if (r.mass && phys.params) phys.params.mass = r.mass;
            if (r.ledLeft !== undefined) phys.ledLeft = !!r.ledLeft;
            if (r.ledRight !== undefined) phys.ledRight = !!r.ledRight;
            if (r.neopixels) phys.neopixels = r.neopixels;
            if (r.servo1 !== undefined) phys.servo1 = r.servo1;
            if (r.servo2 !== undefined) phys.servo2 = r.servo2;

            this.remoteRobots.set(key, {
              id: key,
              peerId: msg.peerId,
              boardId: r.boardId,
              name: r.name || 'Robot distant',
              accentColor: r.accentColor || 0xec4899,
              physics: phys,
              auth,
              errX: 0, errY: 0, errZ: 0, errTheta: 0, errPitch: 0, errRoll: 0,
              mbState,
              lastSeen: now
            });
          } else {
            if (r.name) existing.name = r.name;
            if (r.accentColor !== undefined) existing.accentColor = r.accentColor;
            existing.auth = auth;
            if (r.leds) existing.mbState = mbState;
            existing.lastSeen = now;

            const ep = existing.physics;
            // Apply remote player's live motor commands immediately to our local 240Hz physics!
            ep.cmdLeft = r.cl || 0;
            ep.cmdRight = r.cr || 0;
            ep.brakeLeft = (ep.cmdLeft === 0);
            ep.brakeRight = (ep.cmdRight === 0);
            if (r.mass !== undefined && ep.params) ep.params.mass = r.mass;
            if (r.ledLeft !== undefined) ep.ledLeft = !!r.ledLeft;
            if (r.ledRight !== undefined) ep.ledRight = !!r.ledRight;
            if (r.irLeft !== undefined) ep.irLeft = r.irLeft;
            if (r.irRight !== undefined) ep.irRight = r.irRight;
            if (r.neopixels !== undefined) ep.neopixels = r.neopixels;
            if (r.servo1 !== undefined) ep.servo1 = r.servo1;
            if (r.servo2 !== undefined) ep.servo2 = r.servo2;

            // Compute drift error ONCE on fresh packet arrival; bleed it off smoothly over ~120ms!
            const wrapA = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
            const dx = r.x - ep.x;
            const dz = r.z - ep.z;
            if (dx * dx + dz * dz > 0.36) {
              // Owner clicked Reset Pos -> relocate cleanly
              ep.x = r.x; ep.y = r.y || 0; ep.z = r.z;
              ep.theta = r.theta;
              ep.vx = r.vx || 0; ep.vy = r.vy || 0; ep.vz = r.vz || 0;
              ep.omega = r.omega || 0;
              ep.pitch = r.pitch || 0; ep.roll = r.roll || 0;
              ep.flipped = !!r.flipped;
              existing.errX = existing.errY = existing.errZ = existing.errTheta = existing.errPitch = existing.errRoll = 0;
            } else {
              existing.errX = dx;
              existing.errY = (r.y || 0) - (ep.y || 0);
              existing.errZ = dz;
              existing.errTheta = wrapA(r.theta - ep.theta);
              existing.errPitch = wrapA((r.pitch || 0) - (ep.pitch || 0));
              existing.errRoll = wrapA((r.roll || 0) - (ep.roll || 0));
              // Gently align velocities on fresh packet when not actively colliding
              if (!ep.colliding) {
                ep.vx += ((r.vx || 0) - ep.vx) * 0.35;
                ep.vz += ((r.vz || 0) - ep.vz) * 0.35;
                ep.omega += ((r.omega || 0) - ep.omega) * 0.35;
              }
            }
          }
        }

        for (const [key, r] of this.remoteRobots.entries()) {
          if (r.peerId === msg.peerId && !activeKeys.has(key)) {
            this.remoteRobots.delete(key);
            if (this.onRemoteRobotRemoved) this.onRemoteRobotRemoved(key);
          }
        }
        if (statusChanged || this.remoteRobots.size !== prevRemoteCount) {
          this._notifyStatus();
        }
        return;
      }

      if (msg.type === 'radio' && msg.packet && this.onRemoteRadio) {
        if (msg.seqId) {
          if (this._seenRadioIds.has(msg.seqId)) return;
          this._seenRadioIds.set(msg.seqId, now);
          if (this._seenRadioIds.size > 200) {
            for (const [k, ts] of this._seenRadioIds.entries()) {
              if (now - ts > 4000) this._seenRadioIds.delete(k);
            }
          }
        }
        this.onRemoteRadio(msg);
      }
    }

    /**
     * Fortnite / Rocket League style client-side physics + smooth error-bleed reconciliation!
     * Runs EVERY remote robot's REAL 240Hz MaqueenPhysics unimpeded at 60 FPS, while smoothly
     * bleeding off any tiny drift computed on fresh packet arrival — ZERO stepping, ZERO tugging!
     */
    stepInterpolation(dt, trackSurface = null, obstacles = null) {
      if (!this.inArena || this.remoteRobots.size === 0) return;

      for (const r of this.remoteRobots.values()) {
        const p = r.physics;
        if (!p) continue;

        // 1. Run REAL local 240Hz physics (motors, tires, wheels, gravity, ramps, inertia) at 60 FPS!
        if (typeof p.step === 'function') {
          p.step(dt, trackSurface, obstacles);
        }

        // 2. Smoothly bleed off drift error computed when the latest packet arrived (never tugs backward!)
        const bleed = p.colliding ? (1 - Math.exp(-4.0 * dt)) : (1 - Math.exp(-10.0 * dt));
        const rem = 1 - bleed;

        if (r.errX) { p.x += r.errX * bleed; r.errX *= rem; if (Math.abs(r.errX) < 1e-4) r.errX = 0; }
        if (r.errY) { p.y = Math.max(0, (p.y || 0) + r.errY * bleed); r.errY *= rem; if (Math.abs(r.errY) < 1e-4) r.errY = 0; }
        if (r.errZ) { p.z += r.errZ * bleed; r.errZ *= rem; if (Math.abs(r.errZ) < 1e-4) r.errZ = 0; }
        if (r.errTheta) { p.theta += r.errTheta * bleed; r.errTheta *= rem; if (Math.abs(r.errTheta) < 1e-4) r.errTheta = 0; }
        if (r.errPitch) { p.pitch = (p.pitch || 0) + r.errPitch * bleed; r.errPitch *= rem; if (Math.abs(r.errPitch) < 1e-4) r.errPitch = 0; }
        if (r.errRoll) { p.roll = (p.roll || 0) + r.errRoll * bleed; r.errRoll *= rem; if (Math.abs(r.errRoll) < 1e-4) r.errRoll = 0; }
      }
    }

    _removePeerRobots(peerId) {
      for (const [key, r] of this.remoteRobots.entries()) {
        if (r.peerId === peerId) {
          this.remoteRobots.delete(key);
          if (this.onRemoteRobotRemoved) this.onRemoteRobotRemoved(key);
        }
      }
    }

    _pruneStalePeers() {
      const now = performance.now();
      let changed = false;
      for (const [pid, info] of this.discoveredPeers.entries()) {
        if (now - info.lastSeen > 7000) {
          this.discoveredPeers.delete(pid);
          this._closeRtcPeer(pid);
          this._removePeerRobots(pid);
          changed = true;
        }
      }
      if (changed) this._notifyStatus();
    }

    getRemoteRenderList() {
      if (!this.inArena) return [];
      return Array.from(this.remoteRobots.values());
    }

    getRemotePhysicsList() {
      if (!this.inArena) return [];
      return Array.from(this.remoteRobots.values()).map(r => r.physics);
    }

    getStatus() {
      const peersList = Array.from(this.discoveredPeers.values());
      const arenaPeerCount = peersList.filter(p => p.inArena).length;
      return {
        inArena: this.inArena,
        brokerConnected: this.brokerConnected,
        p2pCount: this._getOpenP2PCount(),
        customRoom: this.customRoom,
        playerName: this.playerName,
        playerColor: this.playerColor,
        discoveredCount: peersList.length,
        arenaPeerCount,
        remoteRobotCount: this.remoteRobots.size,
        peers: peersList
      };
    }

    _notifyStatus() {
      if (this.onStatusChange) this.onStatusChange(this.getStatus());
    }
  }

  global.MultiplayerArena = MultiplayerArena;
})(window);
