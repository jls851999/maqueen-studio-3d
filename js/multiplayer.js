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
      this.radioBus = callbacks.radioBus || null;
      this.getLocalShadowSnapshot = callbacks.getLocalShadowSnapshot || null;
      this.getLocalSceneSnapshot = callbacks.getLocalSceneSnapshot || null;
      this.onRemoteRadio = callbacks.onRemoteRadio || null;
      this.onStatusChange = callbacks.onStatusChange || null;
      this.onRemoteRobotRemoved = callbacks.onRemoteRobotRemoved || null;
      this.onRemoteTrackChange = callbacks.onRemoteTrackChange || null;
      this.onRemoteScene = callbacks.onRemoteScene || null;
      this.onRemoteObstacles = callbacks.onRemoteObstacles || null;
      this.onRemoteFloor = callbacks.onRemoteFloor || null;
      this.onRemoteHit = callbacks.onRemoteHit || null;

      // Direct local Wi-Fi WebRTC P2P DataChannels (zero copy-paste, signaled automatically via MQTT)
      // peerId -> { pc, dc, open }
      this._rtcPeers = new Map();

      this._lastBroadcastMs = 0;
      this._lastMqttPoseMs = 0;
      this._lastObsBroadcastMs = 0;
      this._lastRadioSig = '';
      this._lastRadioMs = 0;
      this._localColErr = new Map();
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
      const sceneSnap = this.getLocalSceneSnapshot ? this.getLocalSceneSnapshot() : null;
      this._sendArena({
        type: 'arena-join',
        peerId: this.peerId,
        name: this.playerName,
        color: this.playerColor,
        sceneTs: sceneSnap ? (sceneSnap.sceneTs || 0) : 0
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

    _destroyRemoteEntry(key) {
      const entry = this.remoteRobots.get(key);
      if (entry && entry.runtime) {
        try { entry.runtime.stop(); } catch (_) {}
        if (this.radioBus) {
          try { this.radioBus.unregister(entry.runtime); } catch (_) {}
        }
      }
      this.remoteRobots.delete(key);
      if (this.onRemoteRobotRemoved) this.onRemoteRobotRemoved(key);
    }

    _clearAllRemoteRobots() {
      for (const key of Array.from(this.remoteRobots.keys())) {
        this._destroyRemoteEntry(key);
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
     * True if this PC is the deterministic Arena Host (smallest peerId in the arena).
     * The Arena Host resolves robot-to-robot collision tie-breaking so both screens NEVER diverge!
     */
    isArenaHost() {
      return this.inArena && this.getArenaSlotIndex() === 0;
    }

    /**
     * Broadcast our local robot board(s)' code + physics params + pose so the other PC spawns
     * an exact hidden Shadow MicrobitRuntime + MaqueenPhysics running the EXACT SAME code & grip!
     */
    broadcastShadowSync(robotBoards, isRunning, action = 'sync') {
      if (!this.inArena) return;
      const boards = robotBoards || this._lastLocalRobotBoards;
      if (!boards || !boards.length) return;
      this._lastLocalRobotBoards = boards;

      const list = [];
      for (const b of boards) {
        if (!b.physics) continue;
        const p = b.physics;
        list.push({
          boardId: b.id,
          name: `${this.playerName} · ${b.name}`,
          accentColor: this.playerColor,
          lang: b.lang || 'ts',
          codeTs: b.codeTs || '',
          codePy: b.codePy || '',
          x: Math.round(p.x * 10000) / 10000,
          y: Math.round((p.y || 0) * 10000) / 10000,
          z: Math.round(p.z * 10000) / 10000,
          theta: Math.round(p.theta * 1000) / 1000,
          params: {
            mass: p.params.mass,
            grip: p.params.grip,
            motorAsymmetry: p.params.motorAsymmetry,
            batteryVoltage: p.params.batteryVoltage,
            pwmDeadzone: p.params.pwmDeadzone,
            motorTau: p.params.motorTau
          }
        });
      }

      this._sendArena({
        type: 'shadow',
        action,
        peerId: this.peerId,
        name: this.playerName,
        color: this.playerColor,
        running: !!isRunning,
        robots: list
      }, false);
    }

    /**
     * Hybrid 12 Hz (every 80ms) soft coordinate + heading + velocity convergence packet.
     * Works TOGETHER with the Shadow micro:bit: the Shadow micro:bit drives at 240Hz/60FPS,
     * while this compact packet silently corrects any 1cm / 1deg drift with ZERO rollback!
     */
    broadcastLocalRobots(robotBoards, force = false) {
      if (robotBoards) this._lastLocalRobotBoards = robotBoards;
      if (!this.inArena) return;
      const boards = robotBoards || this._lastLocalRobotBoards;
      if (!boards || !boards.length) return;

      const now = performance.now();
      const intervalMs = this._getOpenP2PCount() > 0 ? 60 : 85;
      if (!force && now - this._lastBroadcastMs < intervalMs) return;
      this._lastBroadcastMs = now;

      const list = [];
      for (const b of boards) {
        if (!b.physics) continue;
        const p = b.physics;
        list.push({
          boardId: b.id,
          x: Math.round(p.x * 10000) / 10000,
          y: Math.round((p.y || 0) * 10000) / 10000,
          z: Math.round(p.z * 10000) / 10000,
          theta: Math.round(p.theta * 1000) / 1000,
          pi: Math.round((p.pitch || 0) * 100) / 100,
          ro: Math.round((p.roll || 0) * 100) / 100,
          fl: p.flipped ? 1 : 0,
          vx: Math.round(p.vx * 1000) / 1000,
          vz: Math.round(p.vz * 1000) / 1000,
          omega: Math.round((p.omega || 0) * 1000) / 1000,
          cl: Math.round(p.cmdLeft || 0),
          cr: Math.round(p.cmdRight || 0)
        });
      }

      this._sendArena({
        type: 'drift',
        peerId: this.peerId,
        robots: list
      }, true);
    }

    /**
     * Called by the Arena Host whenever robots are colliding/pushing or flipped
     * so BOTH screens converge to the exact same post-collision positions & upright/flipped state!
     */
    broadcastCollisionSync(localRobotBoards) {
      if (!this.isArenaHost() || this.remoteRobots.size === 0) return;
      const now = performance.now();
      let anyColliding = false;
      let anyFlipped = false;
      for (const b of localRobotBoards) {
        if (b.physics && b.physics.colliding) anyColliding = true;
        if (b.physics && b.physics.flipped) anyFlipped = true;
      }
      for (const r of this.remoteRobots.values()) {
        if (r.physics && r.physics.colliding) anyColliding = true;
        if (r.physics && r.physics.flipped) anyFlipped = true;
      }
      if (anyColliding || anyFlipped) this._lastCollisionMs = now;
      if (!this._lastCollisionMs || now - this._lastCollisionMs > 450) return;
      if (this._lastColSyncMs && now - this._lastColSyncMs < 75) return;
      this._lastColSyncMs = now;

      const states = [];
      for (const b of localRobotBoards) {
        if (!b.physics) continue;
        const p = b.physics;
        states.push({
          ownerPeerId: this.peerId,
          boardId: b.id,
          x: Math.round(p.x * 10000) / 10000,
          y: Math.round((p.y || 0) * 10000) / 10000,
          z: Math.round(p.z * 10000) / 10000,
          theta: Math.round(p.theta * 1000) / 1000,
          pi: Math.round((p.pitch || 0) * 100) / 100,
          ro: Math.round((p.roll || 0) * 100) / 100,
          fl: p.flipped ? 1 : 0,
          vx: Math.round(p.vx * 1000) / 1000,
          vz: Math.round(p.vz * 1000) / 1000,
          omega: Math.round((p.omega || 0) * 1000) / 1000
        });
      }
      for (const r of this.remoteRobots.values()) {
        if (!r.physics) continue;
        const p = r.physics;
        states.push({
          ownerPeerId: r.peerId,
          boardId: r.boardId,
          x: Math.round(p.x * 10000) / 10000,
          y: Math.round((p.y || 0) * 10000) / 10000,
          z: Math.round(p.z * 10000) / 10000,
          theta: Math.round(p.theta * 1000) / 1000,
          pi: Math.round((p.pitch || 0) * 100) / 100,
          ro: Math.round((p.roll || 0) * 100) / 100,
          fl: p.flipped ? 1 : 0,
          vx: Math.round(p.vx * 1000) / 1000,
          vz: Math.round(p.vz * 1000) / 1000,
          omega: Math.round((p.omega || 0) * 1000) / 1000
        });
      }

      this._sendArena({
        type: 'col',
        peerId: this.peerId,
        states
      }, false);
    }

    /**
     * Send a local micro:bit radio packet to drive our Shadow micro:bit on the other PC instantly!
     * Sends immediately (0 ms) whenever the value changes, and every 100ms for identical keepalives.
     */
    broadcastRadioPacket(sender, packet) {
      if (!this.inArena) return;
      const now = performance.now();
      const sig = `${sender.radioGroup}|${packet.kind}|${packet.name || ''}|${packet.value}`;
      if (sig === this._lastRadioSig && now - this._lastRadioMs < 100) return;
      this._lastRadioSig = sig;
      this._lastRadioMs = now;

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
     * Broadcast 3D obstacles (boxes, walls, ramps, prisms, bridges, floating platforms)
     * so all players in the LAN Arena share the exact same 3D world in real time.
     */
    broadcastObstacles(obstacles, force = false) {
      if (!this.inArena) return;
      const now = performance.now();
      if (!force && now - this._lastObsBroadcastMs < 85) return;
      this._lastObsBroadcastMs = now;
      this._sendArena({
        type: 'obstacles',
        peerId: this.peerId,
        obstacles: Array.isArray(obstacles) ? obstacles : []
      }, false);
    }

    /**
     * Broadcast custom drawn/imported floor texture (compact 512x512 PNG) across LAN.
     */
    broadcastFloor(imageDataUrl) {
      if (!this.inArena || !imageDataUrl) return;
      this._sendArena({
        type: 'floor',
        peerId: this.peerId,
        imageDataUrl
      }, false);
    }

    /**
     * Broadcast the ENTIRE map atomically (track preset + custom floor drawings + all 3D obstacles)
     * so switching tracks or joining LAN always keeps both PCs on the exact same map!
     */
    broadcastScene(scene) {
      if (!this.inArena || !scene) return;
      this._sendArena({
        type: 'scene',
        peerId: this.peerId,
        trackId: scene.trackId || 'official',
        obstacles: Array.isArray(scene.obstacles) ? scene.obstacles : [],
        floorDataUrl: scene.customFloorDataUrl || null,
        sceneTs: scene.sceneTs || Date.now()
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
        // Reply immediately with our Shadow micro:bit code + pose so the new peer clones our robot!
        if (this.getLocalShadowSnapshot) {
          const snap = this.getLocalShadowSnapshot();
          if (snap) this.broadcastShadowSync(snap.boards, snap.running, 'sync');
        }
        // Sync the full map (track preset + drawings + obstacles) if our scene is newer or we are Arena Host!
        if (this.getLocalSceneSnapshot) {
          const scene = this.getLocalSceneSnapshot();
          const remoteTs = msg.sceneTs || 0;
          const localTs = scene ? (scene.sceneTs || 0) : 0;
          if (scene && (localTs > remoteTs || (localTs === remoteTs && this.isArenaHost()))) {
            this.broadcastScene(scene);
          }
        }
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

      if (msg.type === 'scene' && this.onRemoteScene) {
        this.onRemoteScene(msg);
        return;
      }

      if (msg.type === 'track' && msg.trackId && this.onRemoteTrackChange) {
        this.onRemoteTrackChange(msg.trackId);
        return;
      }

      if (msg.type === 'obstacles' && Array.isArray(msg.obstacles) && this.onRemoteObstacles) {
        this.onRemoteObstacles(msg.obstacles);
        return;
      }

      if (msg.type === 'floor' && typeof msg.imageDataUrl === 'string' && this.onRemoteFloor) {
        this.onRemoteFloor(msg.imageDataUrl);
        return;
      }

      // =====================================================================
      // SHADOW MICRO:BIT SYNC (Exact code clone running locally — ZERO rollback!)
      // =====================================================================
      if (msg.type === 'shadow' && Array.isArray(msg.robots)) {
        const prevRemoteCount = this.remoteRobots.size;
        let statusChanged = false;
        const existingPeer = this.discoveredPeers.get(msg.peerId);
        if (!existingPeer) {
          this.discoveredPeers.set(msg.peerId, {
            peerId: msg.peerId,
            name: msg.name || 'Joueur LAN',
            color: msg.color || 0xec4899,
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
          const lang = r.lang || 'ts';
          const src = lang === 'py' ? (r.codePy || '') : (r.codeTs || '');
          let entry = this.remoteRobots.get(key);

          if (!entry) {
            const phys = global.MaqueenPhysics ? new global.MaqueenPhysics() : {};
            if (r.params && phys.params) {
              Object.assign(phys.params, r.params);
              if (typeof phys.recomputeDerived === 'function') phys.recomputeDerived();
            }
            if (typeof phys.reset === 'function') phys.reset(r.x, r.z, r.theta);
            phys._peerId = msg.peerId;
            phys._boardId = r.boardId;
            phys.y = r.y || 0;

            let runtime = null;
            if (global.MicrobitRuntime && this.radioBus) {
              runtime = new global.MicrobitRuntime(
                { id: key, name: r.name || 'Robot LAN', role: 'robot', physics: phys, gamepadState: null },
                this.radioBus,
                () => {}
              );
              runtime.isShadow = true;
              runtime.shadowPeerId = msg.peerId;
            }

            entry = {
              id: key,
              peerId: msg.peerId,
              boardId: r.boardId,
              name: r.name || 'Robot LAN',
              accentColor: r.accentColor || msg.color || 0xec4899,
              physics: phys,
              runtime,
              mbState: runtime ? runtime.state : { leds: new Uint8Array(25) },
              lastSrc: src,
              lastLang: lang,
              errX: 0, errY: 0, errZ: 0, errTheta: 0,
              lastSeen: now
            };
            this.remoteRobots.set(key, entry);

            if (msg.running && runtime) {
              runtime.start(src, lang);
            }
          } else {
            entry.name = r.name || entry.name;
            entry.accentColor = r.accentColor || entry.accentColor;
            entry.lastSeen = now;
            if (r.params && entry.physics && entry.physics.params) {
              Object.assign(entry.physics.params, r.params);
              if (typeof entry.physics.recomputeDerived === 'function') entry.physics.recomputeDerived();
            }

            const codeChanged = (src !== entry.lastSrc || lang !== entry.lastLang);
            entry.lastSrc = src;
            entry.lastLang = lang;

            if (msg.action === 'reset') {
              if (entry.physics && typeof entry.physics.reset === 'function') {
                entry.physics.reset(r.x, r.z, r.theta);
                entry.errX = entry.errY = entry.errZ = entry.errTheta = 0;
              }
            } else if (msg.action === 'stop' || !msg.running) {
              if (entry.runtime) entry.runtime.stop();
              if (entry.physics) {
                entry.physics.stopMotor(2);
                entry.physics.vx = 0; entry.physics.vz = 0; entry.physics.omega = 0;
              }
            } else if (msg.action === 'start' || (msg.running && (codeChanged || (entry.runtime && !entry.runtime.running)))) {
              if (msg.action === 'start' && entry.physics && typeof entry.physics.reset === 'function') {
                entry.physics.reset(r.x, r.z, r.theta);
                entry.errX = entry.errY = entry.errZ = entry.errTheta = 0;
              }
              if (entry.runtime) entry.runtime.start(src, lang);
            }
          }
        }

        for (const [key, r] of this.remoteRobots.entries()) {
          if (r.peerId === msg.peerId && !activeKeys.has(key)) {
            this._destroyRemoteEntry(key);
          }
        }
        if (statusChanged || this.remoteRobots.size !== prevRemoteCount) {
          this._notifyStatus();
        }
        return;
      }

      // Hybrid 12 Hz latency-compensated soft coordinate + heading convergence (ZERO deadzone, ZERO snap!)
      if (msg.type === 'drift' && Array.isArray(msg.robots)) {
        const peer = this.discoveredPeers.get(msg.peerId);
        if (peer) peer.lastSeen = now;
        const wrapA = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
        // Compensate for ~35ms one-way transit so moving robots never get pulled backward!
        const leadSec = via === 'local' ? 0.005 : (via === 'p2p' ? 0.015 : 0.045);

        for (const r of msg.robots) {
          const key = `net_${msg.peerId}_${r.boardId}`;
          const entry = this.remoteRobots.get(key);
          if (!entry || !entry.physics) continue;
          entry.lastSeen = now;
          const p = entry.physics;

          // Keep motor commands in sync as safety net if a radio packet was dropped
          if (r.cl !== undefined && r.cr !== undefined && (!entry.runtime || !entry.runtime.running)) {
            p.cmdLeft = r.cl;
            p.cmdRight = r.cr;
            p.brakeLeft = (r.cl === 0);
            p.brakeRight = (r.cr === 0);
          }

          const predX = Math.max(-0.96, Math.min(0.96, r.x + (r.vx || 0) * leadSec));
          const predZ = Math.max(-0.96, Math.min(0.96, r.z + (r.vz || 0) * leadSec));
          const predTheta = r.theta + (r.omega || 0) * leadSec;

          const dx = predX - p.x;
          const dz = predZ - p.z;
          const dist = Math.hypot(dx, dz);

          // Sync upright / flipped orientation so BOTH PCs always agree!
          if (r.fl !== undefined) {
            const wantFlip = !!r.fl;
            if (p.flipped !== wantFlip) {
              p.flipped = wantFlip;
              p.pitch = r.pi || 0;
              p.roll = r.ro || 0;
              p.pitchVel = 0;
              p.rollVel = 0;
            } else if (r.pi !== undefined && r.ro !== undefined) {
              p.pitch += wrapA(r.pi - (p.pitch || 0)) * 0.35;
              p.roll += wrapA(r.ro - (p.roll || 0)) * 0.35;
            }
          }

          if (dist > 0.42) {
            // Major teleport (e.g. Reset Pos) -> relocate cleanly
            p.x = predX; p.y = r.y || 0; p.z = predZ;
            p.theta = predTheta;
            p.vx = r.vx || 0; p.vz = r.vz || 0; p.omega = r.omega || 0;
            entry.errX = entry.errY = entry.errZ = entry.errTheta = 0;
          } else {
            // Soft continuous convergence (eliminates 1cm / 1deg divergence silently with zero stutter!)
            entry.errX = dx;
            entry.errY = (r.y || 0) - (p.y || 0);
            entry.errZ = dz;
            entry.errTheta = wrapA(predTheta - p.theta);
          }
        }
        return;
      }

      // Arena Host authoritative collision alignment: keeps BOTH robots & flip states identical on BOTH screens!
      if (msg.type === 'col' && Array.isArray(msg.states) && !this.isArenaHost()) {
        const wrapA = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
        const leadSec = via === 'local' ? 0.005 : (via === 'p2p' ? 0.015 : 0.045);

        for (const s of msg.states) {
          const predX = Math.max(-0.96, Math.min(0.96, s.x + (s.vx || 0) * leadSec));
          const predZ = Math.max(-0.96, Math.min(0.96, s.z + (s.vz || 0) * leadSec));
          const predTheta = s.theta + (s.omega || 0) * leadSec;

          if (s.ownerPeerId === this.peerId) {
            // Align our own local robot on Guest PC (including upright/flipped state!) to match Host
            if (this._localColErr) {
              this._localColErr.set(s.boardId, {
                x: predX, y: s.y || 0, z: predZ, theta: predTheta,
                pi: s.pi, ro: s.ro, fl: s.fl, t: now
              });
            }
          } else {
            const key = `net_${s.ownerPeerId}_${s.boardId}`;
            const entry = this.remoteRobots.get(key);
            if (entry && entry.physics) {
              entry.errX = predX - entry.physics.x;
              entry.errZ = predZ - entry.physics.z;
              entry.errTheta = wrapA(predTheta - entry.physics.theta);
              if (s.fl !== undefined) {
                entry.physics.flipped = !!s.fl;
                if (s.pi !== undefined) entry.physics.pitch = s.pi;
                if (s.ro !== undefined) entry.physics.roll = s.ro;
              }
            }
          }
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
     * Apply gentle Host collision & flip alignment to Guest's local robots (keeps both screens locked!).
     */
    applyHostLocalAlignment(dt, localRobotBoards) {
      if (!this.inArena || this.isArenaHost() || !this._localColErr || this._localColErr.size === 0) return;
      const now = performance.now();
      const k = 1 - Math.exp(-6.5 * dt);
      const wrapA = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
      for (const b of localRobotBoards) {
        const target = this._localColErr.get(b.id);
        if (!target || !b.physics) continue;
        if (now - target.t > 380) {
          this._localColErr.delete(b.id);
          continue;
        }
        const p = b.physics;
        p.x += (target.x - p.x) * k;
        p.z += (target.z - p.z) * k;
        p.theta += wrapA(target.theta - p.theta) * k;
        if (target.fl !== undefined) {
          const wantFlip = !!target.fl;
          if (p.flipped !== wantFlip) {
            p.flipped = wantFlip;
            p.pitch = target.pi || 0;
            p.roll = target.ro || 0;
            p.pitchVel = 0;
            p.rollVel = 0;
          } else if (target.pi !== undefined && target.ro !== undefined) {
            p.pitch += wrapA(target.pi - (p.pitch || 0)) * k;
            p.roll += wrapA(target.ro - (p.roll || 0)) * k;
          }
        }
      }
    }

    /**
     * Step every remote player's Shadow MaqueenPhysics at 240Hz / 60 FPS locally!
     * Combines Shadow MicrobitRuntime + continuous soft coordinate convergence (ZERO rollback, <2cm sync!).
     */
    stepInterpolation(dt, trackSurface = null, obstacles = null, allRobotsForSensors = null) {
      if (!this.inArena || this.remoteRobots.size === 0) return;

      for (const r of this.remoteRobots.values()) {
        const p = r.physics;
        if (!p) continue;

        if (typeof p.step === 'function') {
          const isRunning = !!(r.runtime && r.runtime.running);
          if (isRunning) {
            p.step(dt, trackSurface, obstacles, allRobotsForSensors);
          } else {
            p.stepPassive(dt, trackSurface, obstacles, allRobotsForSensors);
          }
          if (trackSurface) {
            p.updateSensors(trackSurface, obstacles, allRobotsForSensors);
          }
        }

        // Smooth continuous convergence (eliminates drift silently at 60 FPS without ever stepping!)
        if (r.errX || r.errY || r.errZ || r.errTheta) {
          const bleed = 1 - Math.exp(-6.0 * dt);
          const rem = 1 - bleed;
          if (r.errX) { p.x += r.errX * bleed; r.errX *= rem; if (Math.abs(r.errX) < 1e-4) r.errX = 0; }
          if (r.errY) { p.y = Math.max(0, (p.y || 0) + r.errY * bleed); r.errY *= rem; if (Math.abs(r.errY) < 1e-4) r.errY = 0; }
          if (r.errZ) { p.z += r.errZ * bleed; r.errZ *= rem; if (Math.abs(r.errZ) < 1e-4) r.errZ = 0; }
          if (r.errTheta) { p.theta += r.errTheta * bleed; r.errTheta *= rem; if (Math.abs(r.errTheta) < 1e-4) r.errTheta = 0; }
        }
      }
    }

    _removePeerRobots(peerId) {
      for (const [key, r] of this.remoteRobots.entries()) {
        if (r.peerId === peerId) {
          this._destroyRemoteEntry(key);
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
