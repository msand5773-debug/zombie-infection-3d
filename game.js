
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';

const socket = io();
const $ = id => document.getElementById(id);

let myId = null;
let roomCode = '';
let isHost = false;
let players = [];
let myRole = null;
let myAlive = true;
let phase = 'lobby';
let selectedId = null;
let endsAt = 0;

let scene, camera, renderer, clock, localAvatar;
let avatars = new Map();
let keys = {};
let moveTimer = 0;
let noticeTimer = null;

const roleNames = {
  werewolf: 'WEREWOLF',
  villager: 'WARGA',
  seer: 'PENERAWANG',
  protector: 'PELINDUNG'
};

const roleDescriptions = {
  werewolf: 'Pilih satu warga untuk diserang setiap malam. Werewolf menang jika jumlahnya menyamai warga.',
  villager: 'Amati perilaku pemain lain. Temukan Werewolf melalui diskusi dan voting.',
  seer: 'Setiap malam pilih satu pemain untuk mengetahui apakah ia Werewolf atau bukan.',
  protector: 'Setiap malam pilih satu pemain untuk dilindungi dari serangan Werewolf.'
};

function show(id) {
  $(id).classList.remove('hidden');
}

function hide(id) {
  $(id).classList.add('hidden');
}

function say(msg) {
  $('notice').textContent = msg;
  show('notice');
  $('notice').classList.add('show');

  clearTimeout(noticeTimer);

  noticeTimer = setTimeout(() => {
    $('notice').classList.remove('show');
  }, 2600);
}

function addFeed(msg) {
  const d = document.createElement('div');
  d.textContent = msg;
  $('feed').prepend(d);

  while ($('feed').children.length > 5) {
    $('feed').lastChild.remove();
  }
}

function addChat(m) {
  const d = document.createElement('div');
  d.className = 'chat-line';

  const n = document.createElement('b');
  n.textContent = m.name + ': ';

  const t = document.createElement('span');
  t.textContent = m.message;

  d.append(n, t);

  if (!m.alive) {
    const x = document.createElement('span');
    x.className = 'dead-label';
    x.textContent = ' (TERELIMINASI)';
    d.append(x);
  }

  $('chatMessages').append(d);
  $('chatMessages').scrollTop = $('chatMessages').scrollHeight;
}

function makeMaterial(color) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: 0.9
  });
}

function makeAvatar(color = 0xb9a078) {
  const g = new THREE.Group();

  const body = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.34, 0.65, 4, 8),
    makeMaterial(color)
  );

  body.position.y = 0.78;
  g.add(body);

  const head = new THREE.Mesh(
    new THREE.SphereGeometry(0.27, 12, 10),
    makeMaterial(0xd0ad88)
  );

  head.position.y = 1.42;
  g.add(head);

  const hood = new THREE.Mesh(
    new THREE.SphereGeometry(0.3, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2),
    makeMaterial(0x29383b)
  );

  hood.position.y = 1.5;
  g.add(hood);

  const eyeMat = new THREE.MeshBasicMaterial({
    color: 0x1a1714
  });

  for (const x of [-0.09, 0.09]) {
    const eye = new THREE.Mesh(
      new THREE.SphereGeometry(0.025, 6, 6),
      eyeMat
    );

    eye.position.set(x, 1.43, 0.24);
    g.add(eye);
  }

  const legs = makeMaterial(0x343b3a);

  for (const x of [-0.14, 0.14]) {
    const leg = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 0.48, 0.16),
      legs
    );

    leg.position.set(x, 0.25, 0);
    g.add(leg);
  }

  return g;
}

function buildWorld() {
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x111c25);
  scene.fog = new THREE.Fog(0x111c25, 18, 65);

  camera = new THREE.PerspectiveCamera(
    65,
    innerWidth / innerHeight,
    0.1,
    100
  );

  camera.position.set(0, 7, 12);

  renderer = new THREE.WebGLRenderer({
    antialias: true
  });

  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;

  $('scene').appendChild(renderer.domElement);

  clock = new THREE.Clock();

  scene.add(
    new THREE.HemisphereLight(0x9fb5c6, 0x343021, 2)
  );

  const moon = new THREE.DirectionalLight(0xffe0a6, 2.1);
  moon.position.set(-8, 15, 6);
  scene.add(moon);

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(100, 100),
    makeMaterial(0x29352e)
  );

  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.03;
  scene.add(ground);

  const road = new THREE.Mesh(
    new THREE.PlaneGeometry(5, 80),
    makeMaterial(0x454640)
  );

  road.rotation.x = -Math.PI / 2;
  road.position.set(0, 0.005, 0);
  scene.add(road);

  for (let i = 0; i < 12; i++) {
    const z = -27 + i * 5;

    for (const x of [-1.8, 1.8]) {
      const stone = new THREE.Mesh(
        new THREE.BoxGeometry(0.12, 0.02, 0.5),
        makeMaterial(0xaaa18a)
      );

      stone.position.set(x, 0.025, z);
      scene.add(stone);
    }
  }

  for (let i = 0; i < 18; i++) {
    const side = i % 2 ? 1 : -1;
    const z = -24 + Math.floor(i / 2) * 6;
    const x = side * (7 + Math.random() * 4);
    const h = 2.5 + Math.random() * 2.5;

    const house = new THREE.Group();

    const wall = new THREE.Mesh(
      new THREE.BoxGeometry(4, h, 3.5),
      makeMaterial(i % 3 === 0 ? 0x65594a : 0x776b57)
    );

    wall.position.y = h / 2;
    house.add(wall);

    const roof = new THREE.Mesh(
      new THREE.ConeGeometry(3.2, 2, 4),
      makeMaterial(0x3b302b)
    );

    roof.position.y = h + 1;
    roof.rotation.y = Math.PI / 4;
    house.add(roof);

    house.position.set(x, 0, z);
    scene.add(house);

    const glow = new THREE.PointLight(0xffb85c, 0.5, 8);
    glow.position.set(x - side * 2, h * 0.55, z + 2);
    scene.add(glow);
  }

  for (let i = 0; i < 14; i++) {
    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.15, 0.25, 2, 6),
      makeMaterial(0x49382b)
    );

    const x = (Math.random() - 0.5) * 55;
    const z = (Math.random() - 0.5) * 55;

    trunk.position.set(x, 1, z);
    scene.add(trunk);

    const crown = new THREE.Mesh(
      new THREE.ConeGeometry(1.5, 3, 7),
      makeMaterial(0x263d32)
    );

    crown.position.set(x, 3, z);
    scene.add(crown);
  }

  localAvatar = makeAvatar();
  scene.add(localAvatar);

  window.addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });

  renderer.domElement.addEventListener('click', () => {
    if (!('ontouchstart' in window)) {
      renderer.domElement.requestPointerLock?.();
    }
  });

  document.addEventListener('mousemove', e => {
    if (document.pointerLockElement === renderer.domElement) {
      localAvatar.rotation.y -= e.movementX * 0.003;
    }
  });

  animate();
}

function animate() {
  requestAnimationFrame(animate);

  if (!renderer) return;

  const dt = Math.min(clock.getDelta(), 0.05);

  if (localAvatar && myAlive && phase !== 'lobby') {
    let dx = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
    let dz = (keys.KeyS ? 1 : 0) - (keys.KeyW ? 1 : 0);

    const l = Math.hypot(dx, dz) || 1;

    dx /= l;
    dz /= l;

    if (dx || dz) {
      localAvatar.position.x += dx * dt * 4;
      localAvatar.position.z += dz * dt * 4;

      localAvatar.position.x = THREE.MathUtils.clamp(
        localAvatar.position.x,
        -24,
        24
      );

      localAvatar.position.z = THREE.MathUtils.clamp(
        localAvatar.position.z,
        -24,
        24
      );

      localAvatar.rotation.y = Math.atan2(dx, dz);

      moveTimer += dt;

      if (moveTimer > 0.12) {
        socket.emit('move', {
          x: localAvatar.position.x,
          z: localAvatar.position.z,
          rot: localAvatar.rotation.y
        });

        moveTimer = 0;
      }
    }
  }

  for (const [id, obj] of avatars) {
    const p = players.find(q => q.id === id);

    if (p) {
      obj.position.x = THREE.MathUtils.lerp(obj.position.x, p.x, 0.12);
      obj.position.z = THREE.MathUtils.lerp(obj.position.z, p.z, 0.12);
      obj.rotation.y = p.rot || 0;
    }
  }

  if (localAvatar) {
    camera.position.lerp(
      new THREE.Vector3(
        localAvatar.position.x,
        localAvatar.position.y + 6.2,
        localAvatar.position.z + 9
      ),
      0.08
    );

    camera.lookAt(
      localAvatar.position.x,
      1,
      localAvatar.position.z
    );
  }

  renderer.render(scene, camera);

  if (endsAt && phase !== 'lobby') {
    $('timer').textContent =
      Math.max(0, Math.ceil((endsAt - Date.now()) / 1000)) + 's';
  }
}

function syncPlayers(state) {
  players = state.players || [];
  isHost = state.hostId === socket.id;
  phase = state.phase;

  $('playerCount').textContent = players.length + ' pemain';
  $('codeLabel').textContent = state.code;
  $('hudRoom').textContent = state.code;

  $('aliveCount').textContent =
    players.filter(p => p.alive).length;

  $('startBtn').disabled = !isHost || players.length < 4;

  $('startBtn').textContent = isHost
    ? 'MULAI PERMAINAN'
    : 'MENUNGGU HOST';

  $('lobbyNote').textContent = isHost
    ? 'Minimal 4 pemain. Kamu adalah host.'
    : 'Hanya host yang dapat memulai permainan.';

  $('playerList').innerHTML = '';

  players.forEach(p => {
    const d = document.createElement('div');

    d.className =
      'player-item' + (p.id === state.hostId ? ' host' : '');

    d.textContent = p.name;
    $('playerList').append(d);

    if (!avatars.has(p.id) && scene) {
      const a = makeAvatar(
        p.id === socket.id ? 0xbda16e : 0x87958a
      );

      scene.add(a);
      avatars.set(p.id, a);
    }
  });

  for (const [id, a] of avatars) {
    if (!players.some(p => p.id === id)) {
      scene.remove(a);
      avatars.delete(id);
    }
  }

  $('gamePlayers').innerHTML = '';

  players.forEach(p => {
    const b = document.createElement('button');

    b.className =
      'game-player' +
      (!p.alive ? ' dead' : '') +
      (selectedId === p.id ? ' selected' : '');

    const name = document.createElement('span');

    name.textContent =
      p.name + (p.id === socket.id ? ' (Kamu)' : '');

    const tag = document.createElement('span');
    tag.className = 'tag';

    tag.textContent = !p.alive
      ? 'GUGUR'
      : p.id === state.hostId
        ? 'HOST'
        : '';

    b.append(name, tag);

    b.disabled =
      !p.alive ||
      p.id === socket.id ||
      !myAlive;

    b.onclick = () => {
      selectedId = p.id;
      syncPlayers(state);
      updateAction();
    };

    $('gamePlayers').append(b);
  });

  if (state.status === 'lobby') {
    hide('game');
    show('lobby');
  } else {
    hide('lobby');
    show('game');

    $('spectatorNote').classList.toggle('hidden', myAlive);
  }
}

function updateAction() {
  const canSelect =
    selectedId &&
    players.some(p => p.id === selectedId && p.alive);

  let title = 'AKSI PERAN';
  let hint = 'Pilih pemain dari daftar untuk melakukan aksi.';
  let label = 'PILIH PEMAIN';
  let enabled = false;

  if (!myAlive) {
    hint = 'Kamu sudah tereliminasi. Kamu tetap bisa menonton dan chat.';
  } else if (phase === 'night') {
    if (myRole === 'werewolf') {
      title = 'SERANG WARGA';
      hint = 'Pilih target yang ingin diserang bersama Werewolf lain.';
      label = 'KIRIM SERANGAN';
      enabled = !!canSelect;
    } else if (myRole === 'seer') {
      title = 'PENERAWANGAN';
      hint = 'Pilih satu pemain untuk memeriksa identitasnya.';
      label = 'PERIKSA PEMAIN';
      enabled = !!canSelect;
    } else if (myRole === 'protector') {
      title = 'PERLINDUNGAN';
      hint = 'Pilih satu pemain untuk dilindungi malam ini.';
      label = 'LINDUNGI PEMAIN';
      enabled = !!canSelect;
    } else {
      hint = 'Warga tidak memiliki aksi khusus pada malam hari.';
    }
  } else if (phase === 'voting') {
    title = 'VOTING';
    hint = 'Pilih pemain yang menurutmu adalah Werewolf.';
    label = 'KIRIM VOTE';
    enabled = !!canSelect;
  } else {
    hint = phase === 'discussion'
      ? 'Diskusikan kecurigaan di chat desa.'
      : 'Menunggu permainan.';
  }

  $('actionTitle').textContent = title;
  $('actionHint').textContent = hint;
  $('actionBtn').textContent = label;
  $('actionBtn').disabled = !enabled;
}

function startGameView() {
  hide('menu');
  hide('lobby');
  show('game');

  if (!renderer) buildWorld();
}

$('createBtn').onclick = () => {
  const name = $('playerName').value.trim();

  if (!name) {
    return $('menuError').textContent = 'Masukkan nama pemain.';
  }

  socket.emit('createRoom', { name });
};

$('joinBtn').onclick = () => {
  const name = $('playerName').value.trim();
  const code = $('roomCode').value.trim();

  if (!name || !code) {
    return $('menuError').textContent = 'Isi nama dan kode room.';
  }

  socket.emit('joinRoom', { name, code });
};

$('startBtn').onclick = () => socket.emit('startRound');

$('copyBtn').onclick = async () => {
  try {
    await navigator.clipboard.writeText($('inviteLink').value);
    say('Link undangan disalin.');
  } catch {
    $('inviteLink').select();
    document.execCommand('copy');
    say('Link undangan disalin.');
  }
};

$('actionBtn').onclick = () => {
  if (!selectedId) return;

  if (phase === 'voting') {
    socket.emit('vote', { targetId: selectedId });
  } else if (phase === 'night') {
    const action = {
      werewolf: 'kill',
      seer: 'inspect',
      protector: 'protect'
    }[myRole];

    if (action) {
      socket.emit('nightAction', {
        action,
        targetId: selectedId
      });
    }
  }
};

$('chatForm').onsubmit = e => {
  e.preventDefault();

  const message = $('chatInput').value.trim();

  if (message) {
    socket.emit('sendChat', { message });
    $('chatInput').value = '';
  }
};

$('backLobby').onclick = () => socket.emit('backToLobby');
$('closeRole').onclick = () => hide('roleCard');

window.addEventListener('keydown', e => {
  keys[e.code] = true;

  if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space'].includes(e.code)) {
    e.preventDefault();
  }
});

window.addEventListener('keyup', e => {
  keys[e.code] = false;
});

let joy = null;

$('joystick').addEventListener('pointerdown', e => {
  joy = e.pointerId;
  $('joystick').setPointerCapture(joy);
  moveJoy(e);
});

$('joystick').addEventListener('pointermove', e => {
  if (e.pointerId === joy) moveJoy(e);
});

$('joystick').addEventListener('pointerup', resetJoy);
$('joystick').addEventListener('pointercancel', resetJoy);

function moveJoy(e) {
  const r = $('joystick').getBoundingClientRect();

  const dx = e.clientX - (r.left + r.width / 2);
  const dy = e.clientY - (r.top + r.height / 2);

  const len = Math.hypot(dx, dy);
  const k = Math.min(1, 42 / (len || 1));

  $('stick').style.transform =
    `translate(${dx * k}px, ${dy * k}px)`;

  keys.KeyD = dx > 12;
  keys.KeyA = dx < -12;
  keys.KeyS = dy > 12;
  keys.KeyW = dy < -12;
}

function resetJoy() {
  joy = null;
  keys.KeyW = keys.KeyA = keys.KeyS = keys.KeyD = false;
  $('stick').style.transform = '';
}

socket.on('connect', () => {
  myId = socket.id;
});

socket.on('joined', d => {
  roomCode = d.code;
  isHost = d.host;

  $('inviteLink').value =
    location.origin + '/?room=' + d.code;

  $('roomCode').value = d.code;

  hide('menu');
  show('lobby');

  $('codeLabel').textContent = d.code;
});

socket.on('joinError', m => {
  $('menuError').textContent = m;
});

socket.on('roomState', s => {
  if (!s) return;

  syncPlayers(s);

  if (s.status === 'playing') {
    startGameView();
  }

  if (s.status === 'lobby') {
    hide('game');
    show('lobby');
  }
});

socket.on('privateRole', d => {
  myRole = d.role;
  myAlive = true;

  $('roleTag').textContent = d.label;
  $('roleTag').className = 'role-tag ' + d.role;

  $('privateRoleName').textContent = roleNames[d.role];
  $('privateRoleDesc').textContent =
    d.description || roleDescriptions[d.role];

  show('roleCard');
  updateAction();
});

socket.on('phaseChanged', d => {
  phase = d.phase;
  endsAt = d.endsAt;

  $('phaseBanner').textContent = ({
    night: 'MALAM TIBA',
    discussion: 'WAKTU DISKUSI',
    voting: 'WAKTU VOTING'
  })[phase] || phase.toUpperCase();

  selectedId = null;
  updateAction();
  say(d.message || 'Fase berubah.');
});

socket.on('feed', d => addFeed(d.message));
socket.on('notice', say);
socket.on('actionSubmitted', say);

socket.on('voteSubmitted', () => {
  say('Vote kamu sudah tercatat.');
});

socket.on('seerResult', d => {
  say(
    `${d.name}: ${
      d.team === 'werewolf'
        ? 'DIA WEREWOLF!'
        : 'Bukan Werewolf.'
    }`
  );
});

socket.on('playerMoved', d => {
  const p = players.find(x => x.id === d.id);

  if (p) {
    p.x = d.x;
    p.z = d.z;
    p.rot = d.rot;
  }
});

socket.on('chatMessage', addChat);

socket.on('playerDied', d => {
  const p = players.find(x => x.id === d.playerId);

  if (p) {
    p.alive = false;

    if (d.playerId === socket.id) {
      myAlive = false;
      $('spectatorNote').classList.remove('hidden');
      updateAction();
    }
  }

  say(`${d.name} telah tereliminasi.`);
});

socket.on('gameOver', d => {
  show('gameOver');

  $('resultTitle').textContent = 'PERMAINAN SELESAI';
  $('resultText').textContent = d.message;

  $('roleReveal').innerHTML = '';

  (d.players || []).forEach(p => {
    const line = document.createElement('div');

    line.textContent =
      `${p.name} — ${roleNames[p.role] || p.role}` +
      (p.alive ? ' · HIDUP' : ' · GUGUR');

    $('roleReveal').append(line);
  });
});

const params = new URLSearchParams(location.search);

if (params.get('room')) {
  $('roomCode').value = params.get('room').toUpperCase();
}
