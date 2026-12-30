/**
 * PlayLab Studio — Unified Multi-Player Manager (Supports 2 to 8 Players!)
 * Modes:
 *  1. Solo (1 Player)
 *  2. Local Multi-Player (2–8 Players on 1 Device: Direct 2P or Turn-Based Tournament Leaderboard)
 *  3. Online Room (Up to 8 Players via PeerJS Star Hub OR Local Node.js WebSocket Server)
 */
(function (global) {
  const PEER_PREFIX = 'ulinkeun-game-rm-';
  const MAX_PLAYERS = 8;
  const PEER_OPTIONS = {
    debug: 0,
    config: {
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: 'stun:stun2.l.google.com:19302' },
        { urls: 'stun:stun.cloudflare.com:3478' }
      ]
    }
  };

  function safeSend(conn, payload) {
    if (!conn) return;
    if (conn.open) {
      try { conn.send(payload); } catch {}
    } else {
      conn.once('open', () => {
        try { conn.send(payload); } catch {}
      });
    }
  }

  function makeLive() {
    return { score: 0, progress: 0, detail: '-', finished: false, won: false };
  }

  const MP = {
    MAX_PLAYERS,
    mode: 'solo',          // 'solo' | 'local' | 'online'
    transport: 'peerjs',   // 'peerjs' | 'ws'
    role: 'host',          // 'host' | 'guest'
    myId: 'p1',
    connected: false,
    roomCode: '',
    myName: localStorage.getItem('playlab_p1_name') || 'Pemain 1',
    wsUrl: (location.protocol === 'http:' || location.protocol === 'https:')
      ? `${location.protocol === 'https:' ? 'wss:' : 'ws:'}//${location.host}`
      : 'ws://localhost:3000',

    // Unified Multi-Player Roster: [{ id, name, role, wins, live }]
    players: [],
    matchSeed: Math.floor(Math.random() * 900000 + 100000),
    activeModule: 'home',
    localTurnIdx: 0,       // 0 .. players.length - 1
    roundAwarded: false,

    // Internal networking handles
    _peer: null,
    _hostConns: new Map(), // Host only: playerId -> PeerJS DataConnection
    _guestConn: null,      // Guest only: PeerJS DataConnection to host
    _helloTimer: null,
    _joinTimeout: null,
    _nextPeerNum: 2,
    _ws: null,
    _listeners: {},

    on(event, fn) {
      if (!this._listeners[event]) this._listeners[event] = [];
      this._listeners[event].push(fn);
    },

    emit(event, data) {
      (this._listeners[event] || []).forEach(fn => {
        try { fn(data); } catch (err) { console.error(err); }
      });
    },

    isDirectLocal(modId) {
      if (this.mode !== 'local') return false;
      if (modId === 'tebak-gambar' || modId === 'ular-tangga') return true;
      if (modId === 'reversi-ai' && this.players.length === 2) return true;
      if (modId === 'snake-arena' && this.players.length === 2) return true;
      return false;
    },

    generateCode() {
      const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      let out = 'UL';
      for (let i = 0; i < 4; i++) out += chars[Math.floor(Math.random() * chars.length)];
      return out;
    },

    newSeed() {
      this.matchSeed = Math.floor(Math.random() * 900000 + 100000);
      return this.matchSeed;
    },

    getPlayer(id) {
      return this.players.find(p => p.id === id) || null;
    },

    getSelf() {
      if (this.mode === 'local') {
        return this.players[this.localTurnIdx] || this.players[0] || null;
      }
      return this.getPlayer(this.myId) || this.players[0] || null;
    },

    getRankedPlayers() {
      return this.players.slice().sort((a, b) => {
        if (b.live.score !== a.live.score) return b.live.score - a.live.score;
        if (b.live.progress !== a.live.progress) return b.live.progress - a.live.progress;
        return b.wins - a.wins;
      });
    },

    getTopOpponent() {
      const others = this.players.filter(p => p.id !== this.myId);
      if (!others.length) return null;
      others.sort((a, b) => (b.live.progress - a.live.progress) || (b.live.score - a.live.score));
      return others[0];
    },

    resetRoundTelemetry() {
      this.players.forEach(p => { p.live = makeLive(); });
      this.localTurnIdx = 0;
      this.roundAwarded = false;
      this.emit('state');
    },

    syncRosterFromServer(rosterArr) {
      const prevMap = new Map(this.players.map(p => [p.id, p]));
      this.players = rosterArr.map(r => {
        const old = prevMap.get(r.id);
        return {
          id: r.id,
          name: r.name,
          role: r.role,
          wins: old ? old.wins : 0,
          live: old ? old.live : makeLive()
        };
      });
      const me = this.getPlayer(this.myId);
      if (me) this.role = me.role;
      this.emit('state');
    },

    // =========================================================================
    // SOLO & LOCAL MULTI-PLAYER (2 TO 8 PLAYERS)
    // =========================================================================
    setSolo() {
      this.disconnectOnline();
      this.mode = 'solo';
      this.connected = false;
      this.roomCode = '';
      this.players = [];
      this.localTurnIdx = 0;
      this.roundAwarded = false;
      this.emit('state');
    },

    startLocalMulti(namesArray) {
      this.disconnectOnline();
      const cleaned = (namesArray || [])
        .map((n, i) => String(n || `Pemain ${i + 1}`).trim().slice(0, 16) || `Pemain ${i + 1}`)
        .slice(0, MAX_PLAYERS);
      if (cleaned.length < 2) cleaned.push('Pemain 2');

      this.mode = 'local';
      this.role = 'host';
      this.myId = 'p1';
      this.connected = true;
      this.myName = cleaned[0];
      localStorage.setItem('playlab_local_names', JSON.stringify(cleaned));

      this.players = cleaned.map((name, idx) => ({
        id: `p${idx + 1}`,
        name,
        role: idx === 0 ? 'host' : 'guest',
        wins: 0,
        live: makeLive()
      }));

      this.newSeed();
      this.resetRoundTelemetry();
      this.emit('state');
    },

    // =========================================================================
    // ONLINE CLEANUP
    // =========================================================================
    disconnectOnline() {
      if (this._helloTimer) { clearInterval(this._helloTimer); this._helloTimer = null; }
      if (this._joinTimeout) { clearTimeout(this._joinTimeout); this._joinTimeout = null; }
      this._hostConns.forEach(c => { try { c.close(); } catch {} });
      this._hostConns.clear();
      if (this._guestConn) { try { this._guestConn.close(); } catch {} this._guestConn = null; }
      if (this._peer) { try { this._peer.destroy(); } catch {} this._peer = null; }
      if (this._ws) { try { this._ws.close(); } catch {} this._ws = null; }
      this.connected = false;
    },

    // =========================================================================
    // ONLINE TRANSPORT A: PEERJS STAR-TOPOLOGY HUB (UP TO 8 PLAYERS!)
    // =========================================================================
    createPeerRoom(name) {
      if (typeof global.Peer === 'undefined') {
        return this.emit('error', 'PeerJS belum termuat (butuh koneksi internet). Gunakan Server Lokal LAN atau Mabar Lokal.');
      }
      this.disconnectOnline();
      this.mode = 'online';
      this.transport = 'peerjs';
      this.role = 'host';
      this.myId = 'p1';
      this._nextPeerNum = 2;
      this.myName = (name || 'Host').trim().slice(0, 18);
      localStorage.setItem('playlab_p1_name', this.myName);

      this.players = [{ id: 'p1', name: this.myName, role: 'host', wins: 0, live: makeLive() }];
      const code = this.generateCode();
      this.roomCode = code;
      this.emit('status', `Membuat Room (${code}) hingga ${MAX_PLAYERS} pemain...`);

      const peer = new global.Peer(PEER_PREFIX + code, PEER_OPTIONS);
      this._peer = peer;

      peer.on('open', () => {
        this.connected = true;
        this.emit('room_ready', { code, transport: 'peerjs' });
        this.emit('state');
      });

      peer.on('connection', (conn) => {
        if (this.players.length >= MAX_PLAYERS) {
          safeSend(conn, { type: 'ROOM_ERROR', error: `Room penuh (maks ${MAX_PLAYERS} pemain).` });
          setTimeout(() => { try { conn.close(); } catch {} }, 250);
          return;
        }

        const pid = `p${this._nextPeerNum++}`;
        this._hostConns.set(pid, conn);

        // Two-way handshake: notify guest immediately when channel opens on Host side
        safeSend(conn, { type: 'HOST_READY', code: this.roomCode });

        conn.on('data', (payload) => {
          if (payload && payload.type === 'JOIN_HELLO') {
            const existing = this.getPlayer(pid);
            let gName = existing ? existing.name : String(payload.name || `Pemain ${this.players.length + 1}`).trim().slice(0, 18);
            if (!gName) gName = `Pemain ${this.players.length + 1}`;
            if (!existing) {
              this.players.push({ id: pid, name: gName, role: 'guest', wins: 0, live: makeLive() });
            }
            const rosterSnap = this.players.map(p => ({ id: p.id, name: p.name, role: p.role }));
            safeSend(conn, {
              type: 'WELCOME',
              myId: pid,
              code: this.roomCode,
              roster: rosterSnap,
              module: this.activeModule,
              seed: this.matchSeed
            });
            // Broadcast updated roster to all OTHER guests
            this._hostBroadcast({ type: 'ROSTER_UPDATE', roster: rosterSnap, joinedName: existing ? '' : gName }, pid);
            if (!existing) {
              this.emit('connected', { code: this.roomCode, transport: 'peerjs', role: 'host', joinedName: gName });
            }
            this.emit('state');
            return;
          }
          // Relay guest event to all other guests + process locally on Host
          this._hostBroadcast({ ...payload, fromId: pid }, pid);
          this._handleIncoming(pid, payload);
        });

        const handleLeave = () => {
          if (!this._hostConns.has(pid)) return;
          this._hostConns.delete(pid);
          const left = this.getPlayer(pid);
          this.players = this.players.filter(p => p.id !== pid);
          const rosterSnap = this.players.map(p => ({ id: p.id, name: p.name, role: p.role }));
          this._hostBroadcast({ type: 'ROSTER_UPDATE', roster: rosterSnap, leftName: left ? left.name : 'Pemain' });
          if (left) this.emit('peer_left', { name: left.name });
          this.emit('state');
        };
        conn.on('close', handleLeave);
        conn.on('error', handleLeave);
      });

      peer.on('error', (err) => {
        this.emit('error', `Koneksi Room gagal: ${err.type || err.message}. Coba klik Buat Room Baru lagi.`);
      });
    },

    joinPeerRoom(name, rawCode) {
      if (typeof global.Peer === 'undefined') {
        return this.emit('error', 'PeerJS belum termuat (butuh koneksi internet). Gunakan Server Lokal LAN atau Mabar Lokal.');
      }
      const code = String(rawCode || '').toUpperCase().replace(/[^A-Z0-9]/g, '').trim();
      if (code.length < 4) return this.emit('error', 'Masukkan kode Room yang valid (contoh: UL4829).');

      this.disconnectOnline();
      this.mode = 'online';
      this.transport = 'peerjs';
      this.role = 'guest';
      this.myName = (name || 'Tamu').trim().slice(0, 18);
      localStorage.setItem('playlab_p1_name', this.myName);
      this.roomCode = code;
      this.emit('status', `Menghubungkan ke Room ${code}...`);

      const peer = new global.Peer(undefined, PEER_OPTIONS);
      this._peer = peer;

      // Guard against silent hang (e.g. wrong code or firewall)
      this._joinTimeout = setTimeout(() => {
        if (!this.connected) {
          this.emit('error', `Tidak dapat terhubung ke Room ${code}. Pastikan Kode Room benar & Host masih membuka halaman Ulinkeun.`);
        }
      }, 12000);

      peer.on('open', () => {
        const conn = peer.connect(PEER_PREFIX + code, { reliable: true, serialization: 'json' });
        this._guestConn = conn;
        let welcomed = false;

        const sendHello = () => {
          if (welcomed || !conn.open) return;
          try { conn.send({ type: 'JOIN_HELLO', name: this.myName }); } catch {}
        };

        conn.on('open', () => {
          sendHello();
          // Retry handshake every 1.4s until WELCOME arrives
          let tries = 0;
          this._helloTimer = setInterval(() => {
            tries++;
            if (welcomed || tries > 6) {
              clearInterval(this._helloTimer);
              this._helloTimer = null;
              return;
            }
            sendHello();
          }, 1400);
        });

        conn.on('data', (payload) => {
          if (!payload) return;
          if (payload.type === 'HOST_READY') {
            sendHello();
            return;
          }
          if (payload.type === 'ROOM_ERROR') {
            welcomed = true;
            if (this._helloTimer) { clearInterval(this._helloTimer); this._helloTimer = null; }
            if (this._joinTimeout) { clearTimeout(this._joinTimeout); this._joinTimeout = null; }
            this.emit('error', payload.error);
            return;
          }
          if (payload.type === 'WELCOME') {
            welcomed = true;
            if (this._helloTimer) { clearInterval(this._helloTimer); this._helloTimer = null; }
            if (this._joinTimeout) { clearTimeout(this._joinTimeout); this._joinTimeout = null; }
            this.connected = true;
            this.myId = payload.myId;
            this.syncRosterFromServer(payload.roster || []);
            this.emit('connected', { code: this.roomCode, transport: 'peerjs', role: 'guest' });
            if (payload.module && payload.module !== 'home') {
              this.matchSeed = payload.seed || this.matchSeed;
              this.emit('remote_switch', { module: payload.module, seed: this.matchSeed });
            }
            return;
          }
          if (payload.type === 'ROSTER_UPDATE') {
            this.syncRosterFromServer(payload.roster || []);
            if (payload.joinedName) {
              this.emit('connected', { code: this.roomCode, transport: 'peerjs', role: 'guest', joinedName: payload.joinedName });
            }
            if (payload.leftName) this.emit('peer_left', { name: payload.leftName });
            return;
          }
          this._handleIncoming(payload.fromId || 'p1', payload);
        });

        conn.on('error', (err) => {
          this.emit('error', `Koneksi ke Room ${code} bermasalah: ${err.type || err.message}`);
        });

        conn.on('close', () => {
          if (this._helloTimer) { clearInterval(this._helloTimer); this._helloTimer = null; }
          if (this._joinTimeout) { clearTimeout(this._joinTimeout); this._joinTimeout = null; }
          this.connected = false;
          this.emit('peer_left', { name: 'Host' });
          this.emit('state');
        });
      });

      peer.on('error', (err) => {
        if (this._joinTimeout) { clearTimeout(this._joinTimeout); this._joinTimeout = null; }
        const friendly = err.type === 'peer-unavailable'
          ? `Room ${code} tidak ditemukan. Periksa kembali Kode Room dari Host.`
          : `Gagal gabung Room ${code}: ${err.type || err.message}`;
        this.emit('error', friendly);
      });
    },

    _hostBroadcast(payload, excludeId = null) {
      this._hostConns.forEach((conn, id) => {
        if (id !== excludeId && conn.open) {
          try { conn.send(payload); } catch {}
        }
      });
    },

    // =========================================================================
    // ONLINE TRANSPORT B: LOCAL NODE.JS WEBSOCKET SERVER (UP TO 8 PLAYERS!)
    // =========================================================================
    _connectWS(wsUrl, onOpen) {
      this.disconnectOnline();
      this.mode = 'online';
      this.transport = 'ws';
      this.wsUrl = wsUrl.trim();
      this.emit('status', `Menghubungkan ke ${this.wsUrl}...`);

      let ws;
      try { ws = new WebSocket(this.wsUrl); }
      catch { return this.emit('error', 'Format URL WebSocket tidak valid.'); }
      this._ws = ws;

      ws.onopen = () => onOpen(ws);

      ws.onmessage = (ev) => {
        let msg;
        try { msg = JSON.parse(ev.data); } catch { return; }

        if (msg.type === 'ROOM_CREATED') {
          this.connected = true;
          this.roomCode = msg.code;
          this.myId = msg.myId;
          this.role = 'host';
          this.syncRosterFromServer(msg.roster || []);
          this.emit('room_ready', { code: msg.code, transport: 'ws' });
        } else if (msg.type === 'ROOM_JOINED') {
          this.connected = true;
          this.roomCode = msg.code;
          this.myId = msg.myId;
          this.role = 'guest';
          this.syncRosterFromServer(msg.roster || []);
          this.emit('connected', { code: msg.code, transport: 'ws', role: 'guest' });
          if (msg.module && msg.module !== 'home') {
            this.matchSeed = msg.seed || this.matchSeed;
            this.emit('remote_switch', { module: msg.module, seed: this.matchSeed });
          }
        } else if (msg.type === 'ROSTER_UPDATE') {
          this.syncRosterFromServer(msg.roster || []);
          if (msg.joinedName) this.emit('connected', { code: this.roomCode, transport: 'ws', role: this.role, joinedName: msg.joinedName });
          if (msg.leftName) this.emit('peer_left', { name: msg.leftName });
        } else if (msg.type === 'ROOM_ERROR') {
          this.emit('error', msg.error);
        } else if (msg.type === 'RELAY') {
          this._handleIncoming(msg.fromId, msg.payload);
        }
      };

      ws.onerror = () => this.emit('error', `Gagal terhubung ke server ${this.wsUrl}. Pastikan "node server.js" aktif.`);
      ws.onclose = () => {
        if (this.connected) {
          this.connected = false;
          this.emit('peer_left', { name: 'Server' });
          this.emit('state');
        }
      };
    },

    createWsRoom(name, wsUrl) {
      this.role = 'host';
      this.myName = (name || 'Host').trim().slice(0, 18);
      localStorage.setItem('playlab_p1_name', this.myName);
      const code = this.generateCode();
      this._connectWS(wsUrl, (ws) => {
        ws.send(JSON.stringify({ type: 'CREATE_ROOM', code, name: this.myName, module: this.activeModule, seed: this.matchSeed }));
      });
    },

    joinWsRoom(name, wsUrl, rawCode) {
      const code = String(rawCode || '').toUpperCase().trim();
      if (code.length < 4) return this.emit('error', 'Masukkan kode Room yang valid.');
      this.role = 'guest';
      this.myName = (name || 'Tamu').trim().slice(0, 18);
      localStorage.setItem('playlab_p1_name', this.myName);
      this._connectWS(wsUrl, (ws) => {
        ws.send(JSON.stringify({ type: 'JOIN_ROOM', code, name: this.myName }));
      });
    },

    // =========================================================================
    // MESSAGING & SYNC ACROSS ALL PLAYERS
    // =========================================================================
    send(payload) {
      if (this.mode !== 'online' || !this.connected) return;
      if (this.transport === 'peerjs') {
        if (this.role === 'host') {
          this._hostBroadcast({ ...payload, fromId: this.myId });
        } else if (this._guestConn && this._guestConn.open) {
          this._guestConn.send({ ...payload, fromId: this.myId });
        }
      } else if (this.transport === 'ws' && this._ws && this._ws.readyState === 1) {
        this._ws.send(JSON.stringify({ type: 'RELAY', payload }));
      }
    },

    _handleIncoming(fromId, payload) {
      if (!payload || !payload.type) return;

      if (payload.type === 'SWITCH_MODULE') {
        this.matchSeed = payload.seed || this.newSeed();
        this.activeModule = payload.module || 'home';
        this.resetRoundTelemetry();
        this.emit('remote_switch', { module: this.activeModule, seed: this.matchSeed });
        return;
      }

      if (payload.type === 'REMATCH') {
        this.matchSeed = payload.seed || this.newSeed();
        this.resetRoundTelemetry();
        this.emit('rematch', { seed: this.matchSeed });
        return;
      }

      if (payload.type === 'LIVE_UPDATE') {
        const p = this.getPlayer(fromId);
        if (p) {
          p.live = {
            score: payload.score ?? p.live.score,
            progress: payload.progress ?? p.live.progress,
            detail: payload.detail ?? p.live.detail,
            finished: Boolean(payload.finished),
            won: Boolean(payload.won)
          };
        }
        const topOpp = this.getTopOpponent();
        if (topOpp) this.emit('peer_live', { ...topOpp.live, name: topOpp.name });
        this.emit('state');
        return;
      }

      if (payload.type === 'GAME_ACTION') {
        this.emit('game_action', { ...payload, fromId });
      }
    },

    updateSelfLive(data) {
      const me = this.getSelf();
      if (me) {
        me.live = {
          score: data.score ?? me.live.score,
          progress: data.progress ?? me.live.progress,
          detail: data.detail ?? me.live.detail,
          finished: Boolean(data.finished),
          won: Boolean(data.won)
        };
      }
      if (this.mode === 'online' && this.connected) {
        this.send({ type: 'LIVE_UPDATE', ...data });
      }
      this.emit('state');
    },

    broadcastModuleSwitch(moduleId) {
      this.activeModule = moduleId;
      this.newSeed();
      this.resetRoundTelemetry();
      if (this.mode === 'online' && this.connected) {
        this.send({ type: 'SWITCH_MODULE', module: moduleId, seed: this.matchSeed });
      }
    },

    requestRematch() {
      const seed = this.newSeed();
      this.resetRoundTelemetry();
      if (this.mode === 'online' && this.connected) {
        this.send({ type: 'REMATCH', seed });
      }
      this.emit('rematch', { seed });
    }
  };

  global.PlayLabMP = MP;
})(window);
