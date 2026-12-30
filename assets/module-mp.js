/**
 * PlayLab Module Multiplayer SDK (drop-in for all 10 game modules)
 * Bridges iframe module <-> PlayLab Studio shell via postMessage.
 */
(function (global) {
  const params = new URLSearchParams(global.location.search);

  function parseInitialPlayers() {
    try {
      const raw = params.get('roster');
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr) && arr.length) return arr;
      }
    } catch {}
    return [];
  }

  const SDK = {
    mode: params.get('mp') || 'solo',          // 'solo' | 'local' | 'online'
    role: params.get('role') || 'host',        // 'host' | 'guest'
    myId: params.get('myid') || 'p1',
    myName: params.get('myname') || params.get('p1') || 'Pemain 1',
    seed: Number(params.get('seed') || 0) || Math.floor(Math.random() * 900000 + 100000),
    p1Name: params.get('p1') || 'Pemain 1',
    p2Name: params.get('p2') || 'Pemain 2',
    playerCount: Number(params.get('pcount') || 1),
    localTurn: Number(params.get('turn') || 1),
    players: parseInitialPlayers(),
    _handlers: {},

    on(type, fn) {
      if (!this._handlers[type]) this._handlers[type] = [];
      this._handlers[type].push(fn);
    },

    _emit(type, data) {
      (this._handlers[type] || []).forEach(fn => {
        try { fn(data); } catch (e) { console.error(e); }
      });
    },

    isMultiplayer() {
      return this.mode === 'local' || this.mode === 'online';
    },

    // Report live score/progress to PlayLab Studio Match Bar (and online peer!)
    reportProgress({ score = 0, progress = 0, detail = '', finished = false, won = false } = {}) {
      if (global.parent && global.parent !== global) {
        global.parent.postMessage({
          type: 'MP_PROGRESS',
          score,
          progress: Math.max(0, Math.min(100, Math.round(progress))),
          detail,
          finished,
          won
        }, '*');
      }
    },

    // Report direct 2-player match winner (e.g. Reversi or 2-Snake)
    reportDirectWinner(winner /* 'p1' | 'p2' | 'draw' */, detail = '') {
      if (global.parent && global.parent !== global) {
        global.parent.postMessage({
          type: 'MP_DIRECT_RESULT',
          winner,
          detail
        }, '*');
      }
    },

    // Send game-specific real-time action (e.g. Reversi move, Balap Ketik progress)
    sendAction(action, data = {}) {
      if (global.parent && global.parent !== global) {
        global.parent.postMessage({
          type: 'MP_SEND_ACTION',
          action,
          data
        }, '*');
      }
    }
  };

  global.addEventListener('message', (e) => {
    const msg = e.data;
    if (!msg || !msg.type) return;

    if (msg.type === 'MP_CONFIG') {
      SDK.mode = msg.mode || SDK.mode;
      SDK.role = msg.role || SDK.role;
      SDK.myId = msg.myId || SDK.myId;
      SDK.myName = msg.myName || SDK.myName;
      SDK.seed = msg.seed || SDK.seed;
      SDK.p1Name = msg.p1Name || SDK.p1Name;
      SDK.p2Name = msg.p2Name || SDK.p2Name;
      SDK.playerCount = msg.playerCount || SDK.playerCount;
      SDK.localTurn = msg.localTurn || SDK.localTurn;
      if (Array.isArray(msg.players)) SDK.players = msg.players;
      SDK._emit('config', msg);
    } else if (msg.type === 'MP_ACTION') {
      SDK._emit('action', msg);
    } else if (msg.type === 'MP_PEER_LIVE') {
      SDK._emit('peer_live', msg.peer);
    } else if (msg.type === 'MP_REMATCH') {
      SDK.seed = msg.seed || SDK.seed;
      SDK.localTurn = msg.localTurn || 1;
      SDK._emit('rematch', msg);
    }
  });

  global.PlayLabSDK = SDK;
})(window);
