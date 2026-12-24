const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const crypto = require("crypto");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: true } });
app.use(express.static("public"));

const PORT = process.env.PORT || 3000;
const rooms = new Map();
const MAX_PLAYERS = 20;
const MIN_PLAYERS = 2; // Set to 10 for public production rooms if desired.
const ROUND_MS = 5 * 60 * 1000;
const TICK_MS = 100;
const WORLD = { x: 90, z: 90 };

function roomCode() {
  return crypto.randomBytes(3).toString("hex").toUpperCase();
}
function cleanName(s) {
  return String(s || "Player").trim().replace(/[<>]/g, "").slice(0, 18) || "Player";
}
function cleanRoom(s) {
  return String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
}
function randSpawn() {
  return { x: (Math.random() - 0.5) * 54, z: (Math.random() - 0.5) * 54, y: 0, rot: Math.random() * Math.PI * 2 };
}
function publicPlayer(p) {
  return {
    id: p.id, name: p.name, role: p.role, alive: p.alive,
    x: p.x, z: p.z, rot: p.rot, score: p.score,
    ammo: p.ammo, reserve: p.reserve, reloading: p.reloading
  };
}
function roomState(r) {
  return {
    code: r.code, status: r.status, hostId: r.hostId,
    roundEndsAt: r.roundEndsAt, players: [...r.players.values()].map(publicPlayer),
    maxPlayers: MAX_PLAYERS, minPlayers: MIN_PLAYERS
  };
}
function emitRoom(r) {
  io.to(r.code).emit("roomState", roomState(r));
}
function createRoom(socket, name) {
  let code;
  do { code = roomCode(); } while (rooms.has(code));
  const r = { code, hostId: socket.id, status: "lobby", players: new Map(), roundEndsAt: 0, interval: null };
  rooms.set(code, r);
  addPlayer(r, socket, name);
  return r;
}
function addPlayer(r, socket, name) {
  if (r.players.size >= MAX_PLAYERS) return false;
  const spawn = randSpawn();
  r.players.set(socket.id, {
    id: socket.id, name: cleanName(name), role: "survivor", alive: true,
    x: spawn.x, z: spawn.z, rot: spawn.rot, score: 0,
    hp: 100, ammo: 12, reserve: 48, reloading: false, lastShot: 0,
    lastBite: 0, reloadAt: 0
  });
  socket.join(r.code);
  socket.data.room = r.code;
  emitRoom(r);
  return true;
}
function stopRound(r, reason) {
  if (r.interval) clearInterval(r.interval);
  r.interval = null;
  r.status = "ended";
  r.endReason = reason;
  io.to(r.code).emit("roundOver", { reason, state: roomState(r) });
  emitRoom(r);
}
function startRound(r) {
  if (r.status !== "lobby" && r.status !== "ended") return;
  if (r.players.size < MIN_PLAYERS) return;
  const ps = [...r.players.values()];
  if (ps.length < 2) return;
  const initialZombies = Math.max(1, Math.round(ps.length * 0.2));
  const shuffled = [...ps].sort(() => Math.random() - 0.5);
  shuffled.forEach((p, i) => {
    p.role = i < initialZombies ? "zombie" : "survivor";
    p.alive = true; p.hp = 100; p.score = 0;
    p.ammo = 12; p.reserve = 48; p.reloading = false;
    p.x = (Math.random() - 0.5) * 58; p.z = (Math.random() - 0.5) * 58;
  });
  r.status = "playing";
  r.roundEndsAt = Date.now() + ROUND_MS;
  r.interval = setInterval(() => {
    if (r.status !== "playing") return;
    const survivors = [...r.players.values()].filter(p => p.role === "survivor" && p.alive);
    const zombies = [...r.players.values()].filter(p => p.role === "zombie" && p.alive);
    if (survivors.length === 0) return stopRound(r, "ZOMBIES WIN — all survivors were infected.");
    if (Date.now() >= r.roundEndsAt) return stopRound(r, "SURVIVORS WIN — time ran out.");
    for (const p of r.players.values()) {
      if (p.reloading && Date.now() >= p.reloadAt) {
        const need = 12 - p.ammo, take = Math.min(need, p.reserve);
        p.ammo += take; p.reserve -= take; p.reloading = false;
      }
    }
    emitRoom(r);
  }, 1000);
  io.to(r.code).emit("roundStarted", { duration: ROUND_MS, roundEndsAt: r.roundEndsAt });
  emitRoom(r);
}
function findRoom(socket) {
  const code = socket.data.room;
  return code ? rooms.get(code) : null;
}
function movePlayer(r, socket, data) {
  const p = r.players.get(socket.id);
  if (!p || r.status !== "playing" || !p.alive) return;
  const x = Number(data.x), z = Number(data.z), rot = Number(data.rot);
  if (![x,z,rot].every(Number.isFinite)) return;
  // Server clamps movement to the playable city bounds.
  p.x = Math.max(-WORLD.x/2 + 2, Math.min(WORLD.x/2 - 2, x));
  p.z = Math.max(-WORLD.z/2 + 2, Math.min(WORLD.z/2 - 2, z));
  p.rot = rot;
  socket.to(r.code).emit("playerMoved", { id: p.id, x: p.x, z: p.z, rot: p.rot });
}
function shoot(r, socket, data) {
  const p = r.players.get(socket.id);
  if (!p || r.status !== "playing" || !p.alive || p.role !== "survivor" || p.reloading) return;
  const now = Date.now();
  if (now - p.lastShot < 300) return;
  if (p.ammo <= 0) { socket.emit("notice", "Amunisi habis. Tekan R untuk reload."); return; }
  p.lastShot = now; p.ammo--;
  const targetId = String(data.targetId || "");
  const target = r.players.get(targetId);
  let hit = false;
  if (target && target.role === "zombie" && target.alive) {
    const dx = target.x - p.x, dz = target.z - p.z;
    const dist = Math.hypot(dx, dz);
    const aim = Number(data.aim);
    const angle = Math.atan2(dx, dz);
    const diff = Math.atan2(Math.sin(angle - aim), Math.cos(angle - aim));
    if (dist < 28 && Math.abs(diff) < 0.24) {
      target.alive = false; p.score += 100; hit = true;
      io.to(r.code).emit("feed", `${p.name} menumbangkan zombie ${target.name}!`);
      const survivors = [...r.players.values()].filter(q => q.role === "survivor" && q.alive);
      if (survivors.length === 0) stopRound(r, "ZOMBIES WIN — all survivors were infected.");
    }
  }
  socket.emit("shotResult", { ammo: p.ammo, reserve: p.reserve, hit });
}
function bite(r, socket, data) {
  const p = r.players.get(socket.id);
  if (!p || r.status !== "playing" || !p.alive || p.role !== "zombie") return;
  const now = Date.now();
  if (now - p.lastBite < 1400) return;
  const target = r.players.get(String(data.targetId || ""));
  if (!target || target.role !== "survivor" || !target.alive) return;
  const dist = Math.hypot(target.x - p.x, target.z - p.z);
  if (dist > 2.5) return;
  p.lastBite = now;
  target.role = "zombie"; target.hp = 100; target.score += 50;
  p.score += 50;
  io.to(r.code).emit("feed", `${target.name} telah terinfeksi oleh ${p.name}!`);
  emitRoom(r);
}
io.on("connection", socket => {
  socket.on("createRoom", ({ name }) => {
    const r = createRoom(socket, name);
    socket.emit("joined", { code: r.code, host: true });
  });
  socket.on("joinRoom", ({ code, name }) => {
    const r = rooms.get(cleanRoom(code));
    if (!r) return socket.emit("joinError", "Room tidak ditemukan.");
    if (r.status === "playing") return socket.emit("joinError", "Ronde sedang berjalan. Tunggu ronde selesai.");
    if (!addPlayer(r, socket, name)) return socket.emit("joinError", "Room penuh (maksimal 20 pemain).");
    socket.emit("joined", { code: r.code, host: r.hostId === socket.id });
  });
  socket.on("startRound", () => {
    const r = findRoom(socket);
    if (!r || r.hostId !== socket.id) return;
    if (r.players.size < 2) return socket.emit("notice", "Minimal 2 pemain untuk tes. Ajak teman dahulu!");
    startRound(r);
  });
  socket.on("move", data => { const r = findRoom(socket); if (r) movePlayer(r, socket, data); });
  socket.on("shoot", data => { const r = findRoom(socket); if (r) shoot(r, socket, data); });
  socket.on("bite", data => { const r = findRoom(socket); if (r) bite(r, socket, data); });
  socket.on("reload", () => {
    const r = findRoom(socket), p = r && r.players.get(socket.id);
    if (!p || r.status !== "playing" || p.role !== "survivor" || !p.alive || p.reloading || p.ammo === 12 || p.reserve <= 0) return;
    p.reloading = true; p.reloadAt = Date.now() + 1400;
    socket.emit("notice", "Reloading...");
  });
  socket.on("leaveRoom", () => leave(socket));
  socket.on("disconnect", () => leave(socket));
});
function leave(socket) {
  const r = findRoom(socket);
  if (!r) return;
  r.players.delete(socket.id);
  socket.leave(r.code);
  socket.data.room = null;
  if (r.players.size === 0) {
    if (r.interval) clearInterval(r.interval);
    rooms.delete(r.code);
    return;
  }
  if (r.hostId === socket.id) {
    r.hostId = r.players.keys().next().value;
    io.to(r.code).emit("feed", "Host berpindah ke pemain lain.");
  }
  if (r.status === "playing") {
    const survivors = [...r.players.values()].filter(p => p.role === "survivor" && p.alive);
    if (!survivors.length) stopRound(r, "ZOMBIES WIN — all survivors were infected.");
  }
  emitRoom(r);
}
server.listen(PORT, () => console.log(`Zombie Infection 3D running on port ${PORT}`));
