// Worker for the Safran contract positions page.
// /api/state  GET  -> every saved change, oldest first (append-only log)
// /api/edit   POST -> records one change. Nothing is ever updated or deleted:
//                     undo and restore are new records, so the full history is kept.
// Everything else is served from ./public (static assets).
const KINDS = new Set(["cell", "row", "clause"]);
const NS = { "Cache-Control": "no-store" };
const bad = (msg, status = 400) => new Response(msg, { status, headers: NS });

async function state(env) {
  const { results } = await env.DB.prepare(
    "SELECT id, ts, author, kind, topic, row_key, col_key, value, note FROM events ORDER BY id"
  ).all();
  return Response.json({ events: results }, { headers: NS });
}

async function edit(request, env) {
  let b;
  try { b = await request.json(); } catch { return bad("Invalid JSON"); }
  const author = String(b.author || "").trim();
  const kind = String(b.kind || "");
  const topic = String(b.topic || "");
  const row_key = String(b.row_key || "");
  const col_key = String(b.col_key || "");
  const value = String(b.value || "");
  const note = b.note == null ? null : String(b.note);
  if (!author || author.length > 60) return bad("Name is required (max 60 characters)");
  if (!KINDS.has(kind)) return bad("Unknown change type");
  if (!/^T\d{2}$/.test(topic)) return bad("Unknown topic");
  if (!/^[a-z0-9_]{1,40}$/i.test(row_key)) return bad("Unknown row");
  if (col_key.length > 120) return bad("Key term name too long");
  if (value.length > 8000) return bad("Text too long (max 8,000 characters)");
  if (note && note.length > 60) return bad("Note too long");
  try { JSON.parse(value); } catch { return bad("Invalid value"); }
  const row = await env.DB.prepare(
    "INSERT INTO events (author, kind, topic, row_key, col_key, value, note) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id, ts"
  ).bind(author, kind, topic, row_key, col_key, value, note).first();
  return Response.json(row, { headers: NS });
}


// TEMPORARY one-off import of the existing change history; refuses if the table already has rows.
async function importEvents(request, env) {
  const cors = { "Access-Control-Allow-Origin": "https://safran.inigoviu.workers.dev", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
  if (request.method === "OPTIONS") return new Response(null, { headers: cors });
  const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM events").first();
  if (n.n > 0) return new Response("Already imported", { status: 409, headers: cors });
  const { events } = await request.json();
  const st = env.DB.prepare("INSERT INTO events (id, ts, author, kind, topic, row_key, col_key, value, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
  await env.DB.batch(events.map(e => st.bind(e.id, e.ts, e.author, e.kind, e.topic, e.row_key, e.col_key, e.value, e.note)));
  return new Response(JSON.stringify({ imported: events.length }), { headers: { ...cors, "Content-Type": "application/json" } });
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith("/api/")) {
      if (!env.DB) return bad("Database binding DB is missing", 500);
      if (pathname === "/api/state" && request.method === "GET") return state(env);
      if (pathname === "/api/import") return importEvents(request, env);
      if (pathname === "/api/edit" && request.method === "POST") return edit(request, env);
      return bad("Not found", 404);
    }
    return env.ASSETS.fetch(request);
  },
};
