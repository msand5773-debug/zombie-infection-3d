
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
const MIN_PLAYERS = 4;

const NIGHT_MS = 30 * 1000;
const DISCUSSION_MS = 60 * 1000;
const VOTING_MS = 30 * 1000;

const WORLD = { x: 90, z: 90 };

const ROLE = {
  WEREWOLF: "werewolf",
  VILLAGER: "villager",
  SEER: "seer",
  PROTECTOR: "protector"
};

function roomCode() {
  return crypto.randomBytes(3).toString("hex").toUpperCase();
}

function cleanName(value) {
  return String(value || "Player")
    .trim()
    .replace(/[<>]/g, "")
    .slice(0, 18) || "Player";
}

function cleanRoom(value) {
  return String(value || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 8);
}

function cleanChat(value) {
  return String(value || "")
    .replace(/[<>]/g, "")
    .trim()
    .slice(0, 300);
}

function randomSpawn() {
  return {
    x: (Math.random() - 0.5) * 54,
    z: (Math.random() - 0.5) * 54,
    y: 0,
    rot: Math.random() * Math.PI * 2
  };
}

// Role sengaja tidak dikirim melalui roomState.
// Role hanya dikirim secara pribadi kepada pemiliknya.
function publicPlayer(player) {
  return {
    id: player.id,
    name: player.name,
    alive: player.alive,
    x: player.x,
    z: player.z,
    rot: player.rot,
    score: player.score
  };
}

function roomState(room) {
  return {
    code: room.code,
    status: room.status,
    phase: room.phase,
    hostId: room.hostId,
    phaseEndsAt: room.phaseEndsAt,
    players: [...room.players.values()].map(publicPlayer),
    maxPlayers: MAX_PLAYERS,
    minPlayers: MIN_PLAYERS
  };
}

function emitRoom(room) {
  io.to(room.code).emit("roomState", roomState(room));
}

function feed(room, message) {
  io.to(room.code).emit("feed", message);
}

function notice(socket, message) {
  socket.emit("notice", message);
}

function createRoom(socket, name) {
  let code;

  do {
    code = roomCode();
  } while (rooms.has(code));

  const room = {
    code,
    hostId: socket.id,
    status: "lobby",
    phase: "lobby",
    phaseEndsAt: 0,
    players: new Map(),
    timer: null,
    nightActions: new Map(),
    votes: new Map(),
    nightNumber: 0
  };

  rooms.set(code, room);
  addPlayer(room, socket, name);

  return room;
}

function addPlayer(room, socket, name) {
  if (room.players.size >= MAX_PLAYERS) return false;

  const spawn = randomSpawn();

  room.players.set(socket.id, {
    id: socket.id,
    name: cleanName(name),
    role: null,
    alive: true,
    x: spawn.x,
    z: spawn.z,
    rot: spawn.rot,
    score: 0,
    lastChat: 0
  });

  socket.join(room.code);
  socket.data.room = room.code;

  emitRoom(room);
  return true;
}

function findRoom(socket) {
  const code = socket.data.room;
  return code ? rooms.get(code) : null;
}

function alivePlayers(room) {
  return [...room.players.values()].filter(player => player.alive);
}

function stopTimer(room) {
  if (room.timer) clearTimeout(room.timer);
  room.timer = null;
}

function sendPrivateRoles(room) {
  for (const player of room.players.values()) {
    io.to(player.id).emit("privateRole", {
      role: player.role,
      roomCode: room.code
    });
  }
}

function assignRoles(room) {
  const players = [...room.players.values()];
  const count = players.length;

  const wolfCount = Math.min(
    count - 3,
    Math.max(1, Math.floor(count / 4))
  );

  const roles = [
    ...Array(wolfCount).fill(ROLE.WEREWOLF),
    ROLE.SEER,
    ROLE.PROTECTOR
  ];

  while (roles.length < count) {
    roles.push(ROLE.VILLAGER);
  }

  // Fisher-Yates shuffle
  for (let i = roles.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [roles[i], roles[j]] = [roles[j], roles[i]];
  }

  players.forEach((player, index) => {
    player.role = roles[index];
    player.alive = true;
    player.score = 0;
  });
}

function checkWinner(room) {
  const alive = alivePlayers(room);

  const wolves = alive.filter(
    player => player.role === ROLE.WEREWOLF
  );

  const villagers = alive.filter(
    player => player.role !== ROLE.WEREWOLF
  );

  if (wolves.length === 0) {
    endGame(room, "villagers", "WARGA MENANG! Semua Werewolf berhasil ditemukan.");
    return true;
  }

  if (wolves.length >= villagers.length) {
    endGame(room, "werewolf", "WEREWOLF MENANG! Jumlah Werewolf menyamai atau melebihi warga.");
    return true;
  }

  return false;
}

function startRound(room) {
  if (room.status !== "lobby" && room.status !== "ended") return false;

  if (room.players.size < MIN_PLAYERS) return false;

  stopTimer(room);

  room.status = "playing";
  room.phase = "night";
  room.nightNumber = 0;
  room.nightActions.clear();
  room.votes.clear();

  assignRoles(room);
  sendPrivateRoles(room);

  feed(room, "Permainan dimulai! Semua pemain mendapatkan role rahasia.");
  emitRoom(room);

  startNight(room);
  return true;
}

function startNight(room) {
  if (room.status !== "playing") return;

  room.phase = "night";
  room.nightNumber++;
  room.phaseEndsAt = Date.now() + NIGHT_MS;
  room.nightActions.clear();
  room.votes.clear();

  feed(room, `Malam ke-${room.nightNumber} dimulai. Semua pemain dengan kemampuan khusus silakan bertindak.`);

  io.to(room.code).emit("phaseChanged", {
    phase: "night",
    nightNumber: room.nightNumber,
    endsAt: room.phaseEndsAt
  });

  emitRoom(room);

  stopTimer(room);
  room.timer = setTimeout(() => {
    resolveNight(room);
  }, NIGHT_MS);
}

function startDiscussion(room) {
  if (room.status !== "playing") return;

  room.phase = "discussion";
  room.phaseEndsAt = Date.now() + DISCUSSION_MS;
  room.votes.clear();

  feed(room, "Pagi tiba! Waktu diskusi dimulai.");

  io.to(room.code).emit("phaseChanged", {
    phase: "discussion",
    endsAt: room.phaseEndsAt
  });

  emitRoom(room);

  stopTimer(room);
  room.timer = setTimeout(() => {
    startVoting(room);
  }, DISCUSSION_MS);
}

function startVoting(room) {
  if (room.status !== "playing") return;

  room.phase = "voting";
  room.phaseEndsAt = Date.now() + VOTING_MS;
  room.votes.clear();

  feed(room, "Voting dimulai! Pilih pemain yang dicurigai sebagai Werewolf.");

  io.to(room.code).emit("phaseChanged", {
    phase: "voting",
    endsAt: room.phaseEndsAt
  });

  emitRoom(room);

  stopTimer(room);
  room.timer = setTimeout(() => {
    resolveVoting(room);
  }, VOTING_MS);
}

function resolveNight(room) {
  if (room.status !== "playing" || room.phase !== "night") return;

  stopTimer(room);

  const actions = [...room.nightActions.values()];

  const wolfVotes = actions.filter(
    action => action.action === "kill"
  );

  const seerAction = actions.find(
    action => action.action === "inspect"
  );

  const protectorAction = actions.find(
    action => action.action === "protect"
  );

  const protectedId = protectorAction
    ? protectorAction.targetId
    : null;

  // Hitung suara Werewolf.
  const killCounts = new Map();

  for (const action of wolfVotes) {
    killCounts.set(
      action.targetId,
      (killCounts.get(action.targetId) || 0) + 1
    );
  }

  let victimId = null;

  if (killCounts.size > 0) {
    const highest = Math.max(...killCounts.values());
    const winners = [...killCounts.entries()]
      .filter(([, count]) => count === highest)
      .map(([id]) => id);

    // Jika seri, tidak ada korban malam itu.
    if (winners.length === 1) {
      victimId = winners[0];
    }
  }

  if (victimId && victimId === protectedId) {
    feed(room, "Seseorang diserang malam ini, tetapi berhasil diselamatkan oleh Pelindung.");
  } else if (victimId) {
    const victim = room.players.get(victimId);

    if (victim && victim.alive) {
      victim.alive = false;
      feed(room, `${victim.name} meninggal pada malam hari.`);
      io.to(room.code).emit("playerDied", {
        playerId: victim.id,
        reason: "night"
      });
    }
  } else {
    feed(room, "Tidak ada pemain yang meninggal malam ini.");
  }

  // Hasil penerawangan hanya dikirim kepada Penerawang.
  if (seerAction) {
    const seer = room.players.get(seerAction.playerId);
    const target = room.players.get(seerAction.targetId);

    if (seer && target) {
      io.to(seer.id).emit("seerResult", {
        targetId: target.id,
        targetName: target.name,
        isWerewolf: target.role === ROLE.WEREWOLF
      });
    }
  }

  emitRoom(room);

  if (checkWinner(room)) return;

  startDiscussion(room);
}

function resolveVoting(room) {
  if (room.status !== "playing" || room.phase !== "voting") return;

  stopTimer(room);

  const counts = new Map();

  for (const [voterId, targetId] of room.votes.entries()) {
    const voter = room.players.get(voterId);
    const target = room.players.get(targetId);

    if (!voter || !target || !voter.alive || !target.alive) continue;

    counts.set(targetId, (counts.get(targetId) || 0) + 1);
  }

  if (counts.size === 0) {
    feed(room, "Tidak ada suara yang masuk. Tidak ada pemain yang dikeluarkan.");
  } else {
    const highest = Math.max(...counts.values());

    const winners = [...counts.entries()]
      .filter(([, count]) => count === highest)
      .map(([id]) => id);

    if (winners.length !== 1) {
      feed(room, "Hasil voting seri. Tidak ada pemain yang dikeluarkan.");
    } else {
      const target = room.players.get(winners[0]);

      if (target && target.alive) {
        target.alive = false;

        feed(room, `${target.name} dikeluarkan melalui voting.`);

        io.to(room.code).emit("playerDied", {
          playerId: target.id,
          reason: "voting"
        });

        io.to(room.code).emit("votingResult", {
          eliminatedId: target.id,
          eliminatedName: target.name
        });
      }
    }
  }

  emitRoom(room);

  if (checkWinner(room)) return;

  startNight(room);
}

function endGame(room, winner, message) {
  stopTimer(room);

  room.status = "ended";
  room.phase = "ended";
  room.phaseEndsAt = 0;

  const result = {
    winner,
    message,
    players: [...room.players.values()].map(player => ({
      id: player.id,
      name: player.name,
      role: player.role,
      alive: player.alive
    }))
  };

  io.to(room.code).emit("gameOver", result);
  feed(room, message);
  emitRoom(room);
}

function nightAction(room, socket, data) {
  const player = room.players.get(socket.id);

  if (!player || !player.alive || room.status !== "playing") return;
  if (room.phase !== "night") return;

  const action = String(data.action || "");
  const targetId = String(data.targetId || "");
  const target = room.players.get(targetId);

  if (!target || !target.alive || target.id === player.id) {
    return notice(socket, "Target tidak valid.");
  }

  let allowed = false;

  if (action === "kill" && player.role === ROLE.WEREWOLF) {
    if (target.role === ROLE.WEREWOLF) {
      return notice(socket, "Kamu tidak bisa menyerang sesama Werewolf.");
    }
    allowed = true;
  }

  if (action === "inspect" && player.role === ROLE.SEER) {
    allowed = true;
  }

  if (action === "protect" && player.role === ROLE.PROTECTOR) {
    allowed = true;
  }

  if (!allowed) {
    return notice(socket, "Kamu tidak memiliki kemampuan tersebut.");
  }

  room.nightActions.set(socket.id, {
    playerId: socket.id,
    action,
    targetId
  });

  notice(socket, "Aksi malam berhasil dikirim.");
  socket.emit("actionSubmitted", { action });

  // Aksi malam tidak diumumkan ke pemain lain.
}

function castVote(room, socket, data) {
  const player = room.players.get(socket.id);

  if (!player || !player.alive) {
    return notice(socket, "Pemain yang meninggal tidak dapat melakukan voting.");
  }

  if (room.status !== "playing" || room.phase !== "voting") {
    return notice(socket, "Voting belum dibuka.");
  }

  const targetId = String(data.targetId || "");
  const target = room.players.get(targetId);

  if (!target || !target.alive || target.id === player.id) {
    return notice(socket, "Target voting tidak valid.");
  }

  room.votes.set(socket.id, targetId);

  notice(socket, "Vote berhasil dikirim.");
  socket.emit("voteSubmitted", { targetId });

  const living = alivePlayers(room);

  if (room.votes.size >= living.length) {
    resolveVoting(room);
  }
}

function sendChat(room, socket, data) {
  const player = room.players.get(socket.id);
  if (!player) return;

  const message = cleanChat(data.message);
  if (!message) return;

  const now = Date.now();

  if (now - player.lastChat < 600) {
    return notice(socket, "Tunggu sebentar sebelum mengirim pesan lagi.");
  }

  player.lastChat = now;

  // Pemain hidup dan meninggal sama-sama boleh chat.
  io.to(room.code).emit("chatMessage", {
    id: crypto.randomUUID(),
    playerId: player.id,
    name: player.name,
    message,
    alive: player.alive,
    timestamp: now
  });
}

function movePlayer(room, socket, data) {
  const player = room.players.get(socket.id);
  if (!player) return;

  const x = Number(data.x);
  const z = Number(data.z);
  const rot = Number(data.rot);

  if (![x, z, rot].every(Number.isFinite)) return;

  player.x = Math.max(
    -WORLD.x / 2 + 2,
    Math.min(WORLD.x / 2 - 2, x)
  );

  player.z = Math.max(
    -WORLD.z / 2 + 2,
    Math.min(WORLD.z / 2 - 2, z)
  );

  player.rot = rot;

  socket.to(room.code).emit("playerMoved", {
    id: player.id,
    x: player.x,
    z: player.z,
    rot: player.rot
  });
}

function leave(socket) {
  const room = findRoom(socket);
  if (!room) return;

  room.players.delete(socket.id);
  socket.leave(room.code);
  socket.data.room = null;

  if (room.players.size === 0) {
    stopTimer(room);
    rooms.delete(room.code);
    return;
  }

  if (room.hostId === socket.id) {
    room.hostId = room.players.keys().next().value;
    feed(room, "Host berpindah ke pemain lain.");
  }

  if (room.status === "playing") {
    if (room.phase === "voting") {
      room.votes.delete(socket.id);
    }

    room.nightActions.delete(socket.id);

    if (checkWinner(room)) return;
  }

  emitRoom(room);
}

io.on("connection", socket => {
  socket.on("createRoom", data => {
    const room = createRoom(socket, data && data.name);
    socket.emit("joined", {
      code: room.code,
      host: true
    });
  });

  socket.on("joinRoom", data => {
    const room = rooms.get(cleanRoom(data && data.code));

    if (!room) {
      return socket.emit("joinError", "Room tidak ditemukan.");
    }

    if (room.status === "playing") {
      return socket.emit("joinError", "Permainan sedang berjalan.");
    }

    if (!addPlayer(room, socket, data && data.name)) {
      return socket.emit("joinError", "Room penuh. Maksimal 20 pemain.");
    }

    socket.emit("joined", {
      code: room.code,
      host: room.hostId === socket.id
    });
  });

  socket.on("startRound", () => {
    const room = findRoom(socket);
    if (!room || room.hostId !== socket.id) return;

    if (room.players.size < MIN_PLAYERS) {
      return notice(socket, `Minimal ${MIN_PLAYERS} pemain untuk memulai.`);
    }

    if (!startRound(room)) {
      return notice(socket, "Permainan tidak dapat dimulai.");
    }
  });

  socket.on("nightAction", data => {
    const room = findRoom(socket);
    if (room) nightAction(room, socket, data || {});
  });

  socket.on("vote", data => {
    const room = findRoom(socket);
    if (room) castVote(room, socket, data || {});
  });

  socket.on("sendChat", data => {
    const room = findRoom(socket);
    if (room) sendChat(room, socket, data || {});
  });

  socket.on("move", data => {
    const room = findRoom(socket);
    if (room) movePlayer(room, socket, data || {});
  });

  socket.on("leaveRoom", () => leave(socket));
  socket.on("disconnect", () => leave(socket));
});

server.listen(PORT, () => {
  console.log(`Werewolf 3D server running on port ${PORT}`);
});
