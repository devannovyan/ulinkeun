#!/usr/bin/env node
/**
 * PlayLab Studio — Zero-Dependency Multi-Player HTTP + WebSocket Room Server
 * Supports up to 8 concurrent players per room (minimal 5+ mabar ready!)
 * Usage: node server.js [port]
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');

const PORT = Number(process.argv[2] || process.env.PORT || 3000);
const MAX_PLAYERS_PER_ROOM = 8;
const ROOT = __dirname;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

// =========================================================================
// HTTP STATIC SERVER
// =========================================================================
const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  let rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
  const filePath = path.resolve(ROOT, rel);

  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404);
      return res.end('Not Found');
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  });
});

// =========================================================================
// RFC 6455 MULTI-PLAYER WEBSOCKET ROOM RELAY (UP TO 8 PLAYERS / ROOM)
// =========================================================================
const rooms = new Map(); // code -> { clients: Set<client>, nextNum: number, module: string, seed: number }

function encodeFrame(text) {
  const payload = Buffer.from(text, 'utf8');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.from([0x81, len]);
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81;
    header[1] = 127;
    header.writeUInt32BE(0, 2);
    header.writeUInt32BE(len, 6);
  }
  return Buffer.concat([header, payload]);
}

function sendJSON(client, obj) {
  if (!client || client.closed || !client.socket.writable) return;
  try { client.socket.write(encodeFrame(JSON.stringify(obj))); } catch {}
}

function getRoster(roomObj) {
  return [...roomObj.clients].map(c => ({
    id: c.id,
    name: c.name,
    role: c.role
  }));
}

function broadcastRoom(roomObj, obj, exclude = null) {
  for (const c of roomObj.clients) {
    if (c !== exclude) sendJSON(c, obj);
  }
}

function leaveRoom(client) {
  if (!client.room) return;
  const code = client.room;
  const roomObj = rooms.get(code);
  client.room = null;
  if (!roomObj) return;

  roomObj.clients.delete(client);
  if (roomObj.clients.size === 0) {
    rooms.delete(code);
    return;
  }

  // Host migration if host left
  if (client.role === 'host') {
    const nextHost = [...roomObj.clients][0];
    if (nextHost) nextHost.role = 'host';
  }

  broadcastRoom(roomObj, {
    type: 'ROSTER_UPDATE',
    code,
    roster: getRoster(roomObj),
    leftName: client.name,
    maxPlayers: MAX_PLAYERS_PER_ROOM
  });
}

function handleMessage(client, raw) {
  let msg;
  try { msg = JSON.parse(raw); } catch { return; }

  if (msg.type === 'CREATE_ROOM') {
    leaveRoom(client);
    const code = String(msg.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8) ||
      ('UL' + Math.floor(1000 + Math.random() * 9000));
    client.id = 'p1';
    client.name = String(msg.name || 'Pemain 1').slice(0, 20);
    client.role = 'host';
    client.room = code;

    const roomObj = {
      clients: new Set([client]),
      nextNum: 2,
      module: msg.module || 'home',
      seed: msg.seed || Math.floor(Math.random() * 900000 + 100000)
    };
    rooms.set(code, roomObj);

    sendJSON(client, {
      type: 'ROOM_CREATED',
      code,
      myId: client.id,
      role: 'host',
      roster: getRoster(roomObj),
      maxPlayers: MAX_PLAYERS_PER_ROOM
    });
    return;
  }

  if (msg.type === 'JOIN_ROOM') {
    leaveRoom(client);
    const code = String(msg.code || '').toUpperCase().trim();
    const roomObj = rooms.get(code);
    if (!roomObj || roomObj.clients.size === 0) {
      return sendJSON(client, { type: 'ROOM_ERROR', error: `Room "${code}" tidak ditemukan.` });
    }
    if (roomObj.clients.size >= MAX_PLAYERS_PER_ROOM) {
      return sendJSON(client, { type: 'ROOM_ERROR', error: `Room "${code}" sudah penuh (${MAX_PLAYERS_PER_ROOM} pemain).` });
    }

    client.id = `p${roomObj.nextNum++}`;
    client.name = String(msg.name || `Pemain ${roomObj.clients.size + 1}`).slice(0, 20);
    client.role = 'guest';
    client.room = code;
    roomObj.clients.add(client);

    const roster = getRoster(roomObj);
    sendJSON(client, {
      type: 'ROOM_JOINED',
      code,
      myId: client.id,
      role: 'guest',
      roster,
      module: roomObj.module,
      seed: roomObj.seed,
      maxPlayers: MAX_PLAYERS_PER_ROOM
    });

    broadcastRoom(roomObj, {
      type: 'ROSTER_UPDATE',
      code,
      roster,
      joinedName: client.name,
      maxPlayers: MAX_PLAYERS_PER_ROOM
    }, client);
    return;
  }

  if (msg.type === 'RELAY' && client.room) {
    const roomObj = rooms.get(client.room);
    if (!roomObj) return;
    if (msg.payload && msg.payload.type === 'SWITCH_MODULE') {
      roomObj.module = msg.payload.module || 'home';
      roomObj.seed = msg.payload.seed || roomObj.seed;
    } else if (msg.payload && msg.payload.type === 'REMATCH') {
      roomObj.seed = msg.payload.seed || roomObj.seed;
    }
    broadcastRoom(roomObj, {
      type: 'RELAY',
      fromId: client.id,
      fromName: client.name,
      payload: msg.payload
    }, client);
  }
}

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key) return socket.destroy();

  const accept = crypto
    .createHash('sha1')
    .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
    .digest('base64');

  socket.write(
    'HTTP/1.1 101 Switching Protocols\r\n' +
    'Upgrade: websocket\r\n' +
    'Connection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
  );

  const client = { socket, id: '', room: null, name: 'Pemain', role: 'guest', closed: false, buf: Buffer.alloc(0) };

  socket.on('data', (chunk) => {
    client.buf = Buffer.concat([client.buf, chunk]);
    while (client.buf.length >= 2) {
      const b0 = client.buf[0];
      const b1 = client.buf[1];
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let offset = 2;

      if (len === 126) {
        if (client.buf.length < 4) return;
        len = client.buf.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (client.buf.length < 10) return;
        len = client.buf.readUInt32BE(6);
        offset = 10;
      }

      const maskLen = masked ? 4 : 0;
      if (client.buf.length < offset + maskLen + len) return;

      const mask = masked ? client.buf.subarray(offset, offset + 4) : null;
      const data = Buffer.from(client.buf.subarray(offset + maskLen, offset + maskLen + len));
      client.buf = client.buf.subarray(offset + maskLen + len);

      if (masked && mask) {
        for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
      }

      if (opcode === 0x8) {
        client.closed = true;
        leaveRoom(client);
        socket.end();
        return;
      }
      if (opcode === 0x9) {
        socket.write(Buffer.from([0x8a, 0x00]));
        continue;
      }
      if (opcode === 0x1) {
        handleMessage(client, data.toString('utf8'));
      }
    }
  });

  socket.on('close', () => { client.closed = true; leaveRoom(client); });
  socket.on('error', () => { client.closed = true; leaveRoom(client); });
});

function getLocalIPs() {
  const nets = os.networkInterfaces();
  const ips = [];
  for (const list of Object.values(nets)) {
    for (const info of list || []) {
      if (info.family === 'IPv4' && !info.internal) ips.push(info.address);
    }
  }
  return ips;
}

server.listen(PORT, '0.0.0.0', () => {
  console.log('\n==================================================');
  console.log(`  Ulinkeun (ᮅᮜᮤᮔ᮪ᮊᮩᮔ᮪) — Server Mabar (Maks ${MAX_PLAYERS_PER_ROOM} Pemain/Room)`);
  console.log('==================================================');
  console.log(`  PC ini   : http://localhost:${PORT}`);
  for (const ip of getLocalIPs()) {
    console.log(`  Wi-Fi/HP : http://${ip}:${PORT}`);
  }
  console.log('==================================================\n');
});
