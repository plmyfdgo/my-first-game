// 上班也要打一場 — Cloudflare Pages 後端（advanced mode _worker.js）
// 前端以 POST ./actions 送 { action, args }，成功回 { data }，
// 失敗回 HTTP 400 { error: "中文訊息" }（前端會直接顯示該訊息）。
// 資料庫：D1，binding 名稱必須是 DB（見 wrangler.toml / README）。
// 12 個 actions 與原 Muse 空間 server/src/actions.ts 行為一致。


// 自動建表：第一次 /actions 請求時建立（與 schema.sql 完全一致），不用手動貼 SQL。
const SCHEMA_STATEMENTS = [
  "CREATE TABLE IF NOT EXISTS battle_results (\n  id INTEGER PRIMARY KEY AUTOINCREMENT,\n  mode TEXT NOT NULL,\n  player_name TEXT NOT NULL,\n  winner_char TEXT NOT NULL,\n  loser_char TEXT NOT NULL,\n  stage TEXT NOT NULL,\n  rounds INTEGER NOT NULL,\n  arcade_cleared INTEGER NOT NULL DEFAULT 0,\n  created_at INTEGER NOT NULL\n)",
  "CREATE TABLE IF NOT EXISTS online_rooms (\n  code TEXT PRIMARY KEY,\n  host_token TEXT NOT NULL,\n  status TEXT NOT NULL DEFAULT 'lobby',\n  mode TEXT NOT NULL DEFAULT 'arena',\n  stage_id TEXT NOT NULL DEFAULT '',\n  match_seq INTEGER NOT NULL DEFAULT 0,\n  created_at INTEGER NOT NULL,\n  updated_at INTEGER NOT NULL\n)",
  "CREATE TABLE IF NOT EXISTS online_players (\n  id INTEGER PRIMARY KEY AUTOINCREMENT,\n  room_code TEXT NOT NULL,\n  token TEXT NOT NULL,\n  slot INTEGER NOT NULL,\n  name TEXT NOT NULL,\n  char_id TEXT NOT NULL,\n  is_ai INTEGER NOT NULL DEFAULT 0,\n  x REAL NOT NULL DEFAULT 0,\n  y REAL NOT NULL DEFAULT 0,\n  face_x REAL NOT NULL DEFAULT 1,\n  face_y REAL NOT NULL DEFAULT 0,\n  hp INTEGER NOT NULL DEFAULT 100,\n  max_hp INTEGER NOT NULL DEFAULT 100,\n  atk_seq INTEGER NOT NULL DEFAULT 0,\n  atk_kind INTEGER NOT NULL DEFAULT 0,\n  atk_x REAL NOT NULL DEFAULT 0,\n  atk_y REAL NOT NULL DEFAULT 0,\n  atk_dx REAL NOT NULL DEFAULT 1,\n  atk_dy REAL NOT NULL DEFAULT 0,\n  ko_until INTEGER NOT NULL DEFAULT 0,\n  kills INTEGER NOT NULL DEFAULT 0,\n  deaths INTEGER NOT NULL DEFAULT 0,\n  last_hit_slot INTEGER NOT NULL DEFAULT -1,\n  input TEXT NOT NULL DEFAULT '',\n  jump_z REAL NOT NULL DEFAULT 0,\n  charred_until INTEGER NOT NULL DEFAULT 0,\n  updated_at INTEGER NOT NULL\n)",
  "CREATE UNIQUE INDEX IF NOT EXISTS online_players_room_slot\n  ON online_players (room_code, slot)",
  "CREATE UNIQUE INDEX IF NOT EXISTS online_players_room_token\n  ON online_players (room_code, token)",
  "CREATE TABLE IF NOT EXISTS online_snapshots (\n  room_code TEXT PRIMARY KEY,\n  seq INTEGER NOT NULL DEFAULT 0,\n  data TEXT NOT NULL DEFAULT '',\n  updated_at INTEGER NOT NULL\n)",
  "CREATE TABLE IF NOT EXISTS stock_room_custom (\n  id INTEGER PRIMARY KEY,\n  name TEXT NOT NULL DEFAULT '盟立',\n  code TEXT NOT NULL DEFAULT '3056',\n  updated_at INTEGER NOT NULL DEFAULT 0\n)"
];
let tablesReadyPromise = null;
async function ensureTables(db) {
  if (!db) return false;
  if (!tablesReadyPromise) {
    tablesReadyPromise = (async () => {
      for (const sql of SCHEMA_STATEMENTS) await db.prepare(sql).run();
      return true;
    })().catch((e) => { console.error('ensureTables', e); tablesReadyPromise = null; return false; });
  }
  return tablesReadyPromise;
}

const ONLINE_SLOTS = 3;
const ROOM_TTL_MS = 3 * 60 * 60 * 1000;
const SPAWNS = [
  { x: 150, y: 170 },
  { x: 810, y: 170 },
  { x: 480, y: 500 },
];
const AI_CHAR_POOL = [
  "pao", "chili", "hu", "yu", "jiu", "mei", "xiang", "yiwei",
  "zhe", "wei", "an", "angel", "wanguo",
];

class UserError extends Error {}
const bad = (msg) => { throw new UserError(msg); };

function reqStr(v, min, max, label) {
  if (typeof v !== "string") bad(`參數不正確：${label}`);
  const s = v.trim();
  if (s.length < min || s.length > max) bad(`參數不正確：${label}`);
  return s;
}
function optEnum(v, list, label) {
  if (v === undefined || v === null) return undefined;
  if (!list.includes(v)) bad(`參數不正確：${label}`);
  return v;
}
function reqEnum(v, list, label) {
  const r = optEnum(v, list, label);
  if (r === undefined) bad(`參數不正確：${label}`);
  return r;
}
function reqInt(v, min, max, label) {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) {
    bad(`參數不正確：${label}`);
  }
  return v;
}
function optInt(v, min, max, label) {
  if (v === undefined || v === null) return undefined;
  return reqInt(v, min, max, label);
}
function reqNum(v, min, max, label) {
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) {
    bad(`參數不正確：${label}`);
  }
  return v;
}
const tokenOf = (a) => reqStr(a.token, 8, 64, "token");
const codeOf = (a) => reqStr(a.code, 6, 8, "房號").toUpperCase();
const nameOf = (a) => reqStr(a.name, 1, 12, "名字");
const charOf = (a) => reqStr(a.charId, 1, 20, "角色");
const maxHpOf = (a) => reqInt(a.maxHp, 1, 999, "maxHp");

function stateOf(a) {
  return {
    x: reqNum(a.x, -200, 1400, "x"), y: reqNum(a.y, -200, 1000, "y"),
    face_x: reqNum(a.faceX, -1.5, 1.5, "faceX"),
    face_y: reqNum(a.faceY, -1.5, 1.5, "faceY"),
    hp: reqInt(a.hp, 0, 999, "hp"), max_hp: reqInt(a.maxHp, 1, 999, "maxHp"),
    atk_seq: reqInt(a.atkSeq, 0, 1000000, "atkSeq"),
    atk_kind: reqInt(a.atkKind, 0, 3, "atkKind"),
    atk_x: reqNum(a.atkX, -200, 1400, "atkX"),
    atk_y: reqNum(a.atkY, -200, 1000, "atkY"),
    atk_dx: reqNum(a.atkDx, -1.5, 1.5, "atkDx"),
    atk_dy: reqNum(a.atkDy, -1.5, 1.5, "atkDy"),
    ko_until: reqInt(a.koUntil, 0, Number.MAX_SAFE_INTEGER, "koUntil"),
    jump_z: reqNum(a.jumpZ, 0, 400, "jumpZ"),
    charred_until: reqInt(a.charredUntil, 0, Number.MAX_SAFE_INTEGER, "charredUntil"),
    kills: reqInt(a.kills, 0, 9999, "kills"),
    deaths: reqInt(a.deaths, 0, 9999, "deaths"),
    last_hit_slot: reqInt(a.lastHitSlot, -1, 2, "lastHitSlot"),
  };
}
const STATE_COLS = Object.keys(stateOf({
  x: 0, y: 0, faceX: 0, faceY: 0, hp: 0, maxHp: 1, atkSeq: 0, atkKind: 0,
  atkX: 0, atkY: 0, atkDx: 0, atkDy: 0, koUntil: 0, jumpZ: 0,
  charredUntil: 0, kills: 0, deaths: 0, lastHitSlot: -1,
}));

function freshState(slot, maxHp) {
  const s = SPAWNS[slot] ?? SPAWNS[0];
  return {
    x: s.x, y: s.y, face_x: slot === 1 ? -1 : 1, face_y: 0,
    hp: maxHp, max_hp: maxHp,
    atk_seq: 0, atk_kind: 0, atk_x: s.x, atk_y: s.y, atk_dx: 1, atk_dy: 0,
    ko_until: 0, kills: 0, deaths: 0, last_hit_slot: -1,
    jump_z: 0, charred_until: 0,
  };
}

async function loadRoom(db, code) {
  const room = await db.prepare("SELECT * FROM online_rooms WHERE code = ?")
    .bind(code).first();
  if (!room) return null;
  const { results } = await db.prepare(
    "SELECT * FROM online_players WHERE room_code = ? ORDER BY slot ASC",
  ).bind(code).all();
  return { room, players: results };
}

async function cleanupOldRooms(db) {
  const cutoff = Date.now() - ROOM_TTL_MS;
  const { results } = await db.prepare(
    "SELECT code FROM online_rooms WHERE updated_at < ?",
  ).bind(cutoff).all();
  for (const r of results) {
    await db.prepare("DELETE FROM online_players WHERE room_code = ?").bind(r.code).run();
    await db.prepare("DELETE FROM online_snapshots WHERE room_code = ?").bind(r.code).run();
    await db.prepare("DELETE FROM online_rooms WHERE code = ?").bind(r.code).run();
  }
}

function playerOut(r, hostToken) {
  return {
    slot: r.slot, name: r.name, charId: r.char_id,
    isAi: r.is_ai === 1, isHost: r.token === hostToken,
    x: r.x, y: r.y, faceX: r.face_x, faceY: r.face_y,
    hp: r.hp, maxHp: r.max_hp,
    atkSeq: r.atk_seq, atkKind: r.atk_kind,
    atkX: r.atk_x, atkY: r.atk_y, atkDx: r.atk_dx, atkDy: r.atk_dy,
    koUntil: r.ko_until, kills: r.kills, deaths: r.deaths,
    jumpZ: r.jump_z, charredUntil: r.charred_until,
    lastHitSlot: r.last_hit_slot, updatedAt: r.updated_at,
    input: r.input,
  };
}

async function insertPlayer(db, code, token, slot, name, charId, isAi, maxHp, now) {
  const s = freshState(slot, maxHp);
  const cols = ["room_code", "token", "slot", "name", "char_id", "is_ai",
    ...STATE_COLS, "input", "updated_at"];
  const vals = [code, token, slot, name, charId, isAi,
    ...STATE_COLS.map((c) => s[c]), "", now];
  await db.prepare(
    `INSERT INTO online_players (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`,
  ).bind(...vals).run();
}

async function resetPlayer(db, id, slot, maxHp, now) {
  const s = freshState(slot, maxHp);
  const sets = STATE_COLS.map((c) => `${c} = ?`).join(", ");
  await db.prepare(
    `UPDATE online_players SET ${sets}, input = '', updated_at = ? WHERE id = ?`,
  ).bind(...STATE_COLS.map((c) => s[c]), now, id).run();
}

async function writeState(db, whereSql, whereVals, state) {
  const sets = STATE_COLS.map((c) => `${c} = ?`).join(", ");
  const res = await db.prepare(
    `UPDATE online_players SET ${sets}, updated_at = ? WHERE ${whereSql}`,
  ).bind(...STATE_COLS.map((c) => state[c]), Date.now(), ...whereVals).run();
  return (res.meta?.changes ?? 0) > 0;
}

const touchRoom = (db, code, now) =>
  db.prepare("UPDATE online_rooms SET updated_at = ? WHERE code = ?")
    .bind(now, code).run();
const deleteSnapshot = (db, code) =>
  db.prepare("DELETE FROM online_snapshots WHERE room_code = ?").bind(code).run();
const deleteAi = (db, code) =>
  db.prepare("DELETE FROM online_players WHERE room_code = ? AND is_ai = 1")
    .bind(code).run();

const actions = {
  async recordResult(db, a) {
    const mode = reqEnum(a.mode,
      ["arcade", "versus_ai", "versus_2p", "versus_online", "territory"], "mode");
    const res = await db.prepare(
      `INSERT INTO battle_results
       (mode, player_name, winner_char, loser_char, stage, rounds, arcade_cleared, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      mode, reqStr(a.playerName, 1, 12, "playerName"),
      reqStr(a.winnerChar, 1, 20, "winnerChar"),
      reqStr(a.loserChar, 1, 20, "loserChar"),
      reqStr(a.stage, 1, 20, "stage"),
      reqInt(a.rounds, 1, 999, "rounds"),
      a.arcadeCleared ? 1 : 0, Date.now(),
    ).run();
    return { id: res.meta.last_row_id };
  },

  async getStats(db) {
    const { results: rows } = await db.prepare(
      "SELECT * FROM battle_results ORDER BY id DESC LIMIT 500",
    ).all();
    const wins = new Map();
    let clears = 0;
    for (const r of rows) {
      wins.set(r.winner_char, (wins.get(r.winner_char) ?? 0) + 1);
      if (r.arcade_cleared) clears += 1;
    }
    return {
      totalBattles: rows.length,
      arcadeClears: clears,
      charWins: [...wins.entries()]
        .map(([char, w]) => ({ char, wins: w }))
        .sort((x, y) => y.wins - x.wins),
      recent: rows.slice(0, 10).map((r) => ({
        id: r.id, mode: r.mode, playerName: r.player_name,
        winnerChar: r.winner_char, loserChar: r.loser_char,
        stage: r.stage, rounds: r.rounds,
        arcadeCleared: r.arcade_cleared === 1,
        createdAt: new Date(r.created_at).toISOString(),
      })),
    };
  },

  async createOnlineRoom(db, a) {
    const token = tokenOf(a), name = nameOf(a), charId = charOf(a);
    const maxHp = maxHpOf(a);
    const mode = optEnum(a.mode, ["arena", "duel", "rpg", "territory"], "mode") ?? "arena";
    const slotArg = optInt(a.slot, 0, 2, "slot");
    const stageId = optEnum(a.stageId,
      ["classroom", "corridor", "lab", "health", "field", "pool"], "stageId");
    await cleanupOldRooms(db);
    const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
    const now = Date.now();
    const roomStage = mode === "duel" ? (stageId ?? "classroom") : "";
    for (let attempt = 0; attempt < 24; attempt++) {
      let code = "";
      for (let i = 0; i < 6; i++) {
        code += alphabet[Math.floor(Math.random() * alphabet.length)];
      }
      if (await loadRoom(db, code)) continue;
      await db.prepare(
        `INSERT INTO online_rooms
         (code, host_token, status, mode, stage_id, match_seq, created_at, updated_at)
         VALUES (?, ?, 'lobby', ?, ?, 0, ?, ?)`,
      ).bind(code, token, mode, roomStage, now, now).run();
      const slot = mode === "territory" ? (slotArg ?? 0) : 0;
      await insertPlayer(db, code, token, slot, name, charId, 0, maxHp, now);
      return { code, slot, mode, stageId: roomStage };
    }
    bad("房號產生失敗，請再試一次");
  },

  async joinOnlineRoom(db, a) {
    const code = codeOf(a), token = tokenOf(a);
    const name = nameOf(a), charId = charOf(a), maxHp = maxHpOf(a);
    const preferredSlot = optInt(a.preferredSlot, 0, 2, "preferredSlot");
    const found = await loadRoom(db, code);
    if (!found) bad("找不到這個房號，請確認房號是否正確");
    const now = Date.now();
    const mine = found.players.find((p) => p.token === token);
    if (mine) {
      await db.prepare(
        "UPDATE online_players SET name = ?, char_id = ?, updated_at = ? WHERE id = ?",
      ).bind(name, charId, now, mine.id).run();
      return { code, slot: mine.slot, status: found.room.status,
        mode: found.room.mode, stageId: found.room.stage_id };
    }
    if (found.room.status === "playing") {
      bad("這一房已經開打了，請等房主回大廳或建新房");
    }
    const taken = new Set(found.players.map((p) => p.slot));
    let slot;
    if (found.room.mode === "duel") {
      slot = [0, 1].find((s) => !taken.has(s));
      if (slot === undefined) bad("這間雙人對戰房已經滿了（2 人），請等下一場或建新房");
    } else if (found.room.mode === "territory" && preferredSlot !== undefined) {
      if (taken.has(preferredSlot)) {
        const faction = ["後製", "辦公室", "會議室"][preferredSlot] ?? "該";
        bad(`你選的${faction}陣營已被選走，請回領地戰選角改選其他陣營再加入`);
      }
      slot = preferredSlot;
    } else {
      slot = [0, 1, 2].find((s) => !taken.has(s));
    }
    if (slot === undefined) bad("房間已滿（3 人）");
    await insertPlayer(db, code, token, slot, name, charId, 0, maxHp, now);
    await touchRoom(db, code, now);
    return { code, slot, status: found.room.status,
      mode: found.room.mode, stageId: found.room.stage_id };
  },

  async getOnlineRoom(db, a) {
    const code = codeOf(a);
    // 對戰中約 50ms 輪詢一次：房間/玩家/快照三張表平行查，不串行等三趟。
    const [room, playersRes, snapRow] = await Promise.all([
      db.prepare("SELECT * FROM online_rooms WHERE code = ?").bind(code).first(),
      db.prepare("SELECT * FROM online_players WHERE room_code = ? ORDER BY slot ASC")
        .bind(code).all(),
      a.wantSnapshot
        ? db.prepare("SELECT seq, data, updated_at FROM online_snapshots WHERE room_code = ?")
            .bind(code).first()
        : Promise.resolve(null),
    ]);
    if (!room) bad("房間不存在或已解散");
    return {
      code: room.code, status: room.status,
      mode: room.mode, stageId: room.stage_id,
      matchSeq: room.match_seq, serverNow: Date.now(),
      players: playersRes.results.map((p) => playerOut(p, room.host_token)),
      snapshot: snapRow
        ? { seq: snapRow.seq, data: snapRow.data, updatedAt: snapRow.updated_at }
        : null,
    };
  },

  async updateOnlineInput(db, a) {
    const code = codeOf(a), token = tokenOf(a);
    if (typeof a.input !== "string" || a.input.length > 1200) bad("參數不正確：input");
    let seq = 0;
    try {
      const parsed = JSON.parse(a.input);
      if (typeof parsed.s === "number") seq = parsed.s;
      else if (typeof parsed.seq === "number") seq = parsed.seq;
    } catch { /* 舊版客人沒帶序號：照舊無條件寫入 */ }
    // 平行送出的舊輸入晚到不得蓋掉新輸入，否則房主把客人角色
    // 往舊方向帶、客人畫面跟著回朔。條件寫在 UPDATE 裡原子判定。
    const res = seq > 0
      ? await db.prepare(
          `UPDATE online_players SET input = ?, updated_at = ?
           WHERE room_code = ? AND token = ?
             AND (case when length(input) = 0 then 0
                  else coalesce(cast(coalesce(json_extract(input, '$.s'), json_extract(input, '$.seq')) as integer), 0)
                end) < ?`,
        ).bind(a.input, Date.now(), code, token, seq).run()
      : await db.prepare(
          `UPDATE online_players SET input = ?, updated_at = ?
           WHERE room_code = ? AND token = ?`,
        ).bind(a.input, Date.now(), code, token).run();
    return { ok: (res.meta?.changes ?? 0) > 0 };
  },

  async updateOnlineSnapshot(db, a) {
    const code = codeOf(a), token = tokenOf(a);
    const seq = reqInt(a.seq, 0, Number.MAX_SAFE_INTEGER, "seq");
    if (typeof a.data !== "string" || a.data.length > 160000) bad("參數不正確：data");
    // 快照約 50ms 一份：只查房主 token 驗身分，不撈整房玩家。
    const room = await db.prepare(
      "SELECT host_token, updated_at FROM online_rooms WHERE code = ?",
    ).bind(code).first();
    if (!room || room.host_token !== token) return { ok: false };
    const now = Date.now();
    await db.prepare(
      `INSERT INTO online_snapshots (room_code, seq, data, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(room_code) DO UPDATE SET
         seq = excluded.seq, data = excluded.data, updated_at = excluded.updated_at
       WHERE online_snapshots.seq < excluded.seq`,
    ).bind(code, seq, a.data, now).run();
    // 房主心跳約每秒寫一次，不必每份多兩趟寫入拖慢快照本身。
    if (now - room.updated_at > 1000) {
      await Promise.all([
        db.prepare(
          "UPDATE online_players SET updated_at = ? WHERE room_code = ? AND token = ?",
        ).bind(now, code, token).run(),
        touchRoom(db, code, now),
      ]);
    }
    return { ok: true };
  },

  async updateOnlineSelf(db, a) {
    const code = codeOf(a), token = tokenOf(a);
    const ok = await writeState(db, "room_code = ? AND token = ?",
      [code, token], stateOf(a));
    return { ok };
  },

  async updateOnlineAi(db, a) {
    const code = codeOf(a), token = tokenOf(a);
    const slot = reqInt(a.slot, 0, 2, "slot");
    const state = stateOf(a);
    const found = await loadRoom(db, code);
    if (!found) return { ok: false };
    const caller = found.players.find((p) => p.token === token && p.is_ai === 0);
    if (!caller) return { ok: false };
    const nowMs = Date.now();
    const humans = found.players.filter((p) => p.is_ai === 0);
    const fresh = humans.filter((p) => nowMs - p.updated_at < 8000);
    const simulator = (fresh.length ? fresh : humans)
      .reduce((x, y) => (x.slot <= y.slot ? x : y), humans[0]);
    if (!simulator || simulator.slot !== caller.slot) return { ok: false };
    const target = found.players.find((p) => p.slot === slot);
    if (!target || target.slot === caller.slot) return { ok: false };
    if (target.is_ai !== 1 && nowMs - target.updated_at < 8000) return { ok: false };
    const ok = await writeState(db, "room_code = ? AND slot = ?",
      [code, slot], state);
    return { ok };
  },

  async startOnlineRoom(db, a) {
    const code = codeOf(a), token = tokenOf(a);
    const found = await loadRoom(db, code);
    if (!found) bad("房間不存在或已解散");
    if (found.room.host_token !== token) bad("只有房主可以開始對戰");
    const now = Date.now();
    await deleteAi(db, code);
    const humans = found.players.filter((p) => p.is_ai === 0);
    if (found.room.mode === "duel" && humans.length < 2) {
      bad("雙人連線對戰要等挑戰者加入房間，滿 2 人才能開打");
    }
    await deleteSnapshot(db, code);
    if (found.room.mode !== "arena") {
      for (const p of humans) await resetPlayer(db, p.id, p.slot, p.max_hp, now);
      await db.prepare(
        `UPDATE online_rooms SET status = 'playing',
         match_seq = match_seq + 1, updated_at = ? WHERE code = ?`,
      ).bind(now, code).run();
      return { ok: true, humans: humans.length,
        aiFilled: found.room.mode === "duel" ? 0 : ONLINE_SLOTS - humans.length };
    }
    const takenSlots = new Set(humans.map((p) => p.slot));
    const takenChars = new Set(humans.map((p) => p.char_id));
    const pool = AI_CHAR_POOL.filter((c) => !takenChars.has(c))
      .sort(() => Math.random() - 0.5);
    let aiFilled = 0;
    for (let slot = 0; slot < ONLINE_SLOTS; slot++) {
      if (takenSlots.has(slot)) continue;
      const charId = pool[aiFilled] ?? "pao";
      aiFilled += 1;
      await insertPlayer(db, code, `ai:${slot}`, slot, "AI補位", charId, 1, 120, now);
    }
    for (const p of humans) await resetPlayer(db, p.id, p.slot, p.max_hp, now);
    await db.prepare(
      `UPDATE online_rooms SET status = 'playing',
       match_seq = match_seq + 1, updated_at = ? WHERE code = ?`,
    ).bind(now, code).run();
    return { ok: true, humans: humans.length, aiFilled };
  },

  async backToOnlineLobby(db, a) {
    const code = codeOf(a), token = tokenOf(a);
    const found = await loadRoom(db, code);
    if (!found) bad("房間不存在或已解散");
    if (found.room.host_token !== token) bad("只有房主可以回大廳");
    const now = Date.now();
    await deleteAi(db, code);
    for (const p of found.players.filter((x) => x.is_ai === 0)) {
      await resetPlayer(db, p.id, p.slot, p.max_hp, now);
    }
    await deleteSnapshot(db, code);
    await db.prepare(
      `UPDATE online_rooms SET status = 'lobby',
       match_seq = match_seq + 1, updated_at = ? WHERE code = ?`,
    ).bind(now, code).run();
    return { ok: true };
  },

  async leaveOnlineRoom(db, a) {
    const code = codeOf(a), token = tokenOf(a);
    const found = await loadRoom(db, code);
    if (!found) return { ok: true };
    const me = found.players.find((p) => p.token === token);
    if (!me) return { ok: true };
    const now = Date.now();
    const room = found.room;
    const restHumans = () =>
      found.players.filter((p) => p.id !== me.id && p.is_ai === 0);
    const dissolveOrLobby = async (newHostToken) => {
      await deleteSnapshot(db, code);
      await db.prepare("DELETE FROM online_players WHERE id = ?").bind(me.id).run();
      const rest = restHumans();
      if (rest.length === 0) {
        await db.prepare("DELETE FROM online_rooms WHERE code = ?").bind(code).run();
      } else {
        for (const p of rest) await resetPlayer(db, p.id, p.slot, p.max_hp, now);
        if (newHostToken) {
          await db.prepare(
            `UPDATE online_rooms SET host_token = ?, status = 'lobby',
             match_seq = match_seq + 1, updated_at = ? WHERE code = ?`,
          ).bind(newHostToken, now, code).run();
        } else {
          await db.prepare(
            `UPDATE online_rooms SET status = 'lobby',
             match_seq = match_seq + 1, updated_at = ? WHERE code = ?`,
          ).bind(now, code).run();
        }
      }
    };
    if (room.status === "playing" && room.mode === "duel" &&
        room.host_token !== token) {
      // 雙人對戰挑戰者離開：全房回大廳等下一位挑戰者，房主留房。
      await dissolveOrLobby(null);
    } else if (room.status === "playing" && room.mode !== "arena" &&
        room.host_token === token) {
      // 房主離開對戰無法交接模擬：全房回大廳並轉交房主。
      const rest = restHumans();
      await dissolveOrLobby(rest[0]?.token ?? null);
    } else if (room.status === "playing") {
      await db.prepare(
        `UPDATE online_players SET is_ai = 1, token = ?, name = ?,
         input = '', updated_at = ? WHERE id = ?`,
      ).bind(`ai:${me.slot}`, `${me.name}（AI接管）`, now, me.id).run();
    } else {
      await db.prepare("DELETE FROM online_players WHERE id = ?").bind(me.id).run();
      const rest = restHumans();
      if (rest.length === 0) {
        await deleteSnapshot(db, code);
        await db.prepare("DELETE FROM online_rooms WHERE code = ?").bind(code).run();
      } else if (room.host_token === token) {
        await db.prepare(
          "UPDATE online_rooms SET host_token = ?, updated_at = ? WHERE code = ?",
        ).bind(rest[0].token, now, code).run();
      }
    }
    return { ok: true };
  },
};

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== "/actions") {
      // 靜態資產（index.html / assets）。_routes.json 已把 Worker
      // 限定在 /actions，這裡是保險：其他路徑一律交給資產伺服器。
      return env.ASSETS.fetch(request);
    }
    if (request.method === "GET") {
      const tablesReady = env.DB ? await ensureTables(env.DB) : false;
      return json({ ok: true, service: "shangban-actions",
        dbBound: Boolean(env.DB), tablesReady });
    }
    if (request.method !== "POST") return json({ error: "方法不支援" }, 405);
    if (!env.DB) {
      return json({ error: "後端資料庫尚未綁定（D1 binding DB），請依 README 設定" }, 500);
    }
    let body;
    try {
      body = await request.json();
    } catch {
      return json({ error: "請求格式不正確" }, 400);
    }
    await ensureTables(env.DB);
    const handler = actions[body?.action];
    if (!handler) return json({ error: "未知的操作" }, 400);
    try {
      const data = await handler(env.DB, body.args ?? {});
      return json({ data });
    } catch (e) {
      if (e instanceof UserError) return json({ error: e.message }, 400);
      console.error(body?.action, e);
      return json({ error: "伺服器忙碌中，請再試一次" }, 500);
    }
  },
};
