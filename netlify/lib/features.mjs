// XuroBot-Funktionen mit Buttons: Umfragen, Vorschläge, Gewinnspiele, Tickets, Live-Status, Ankündigungen.
// Läuft komplett über Netlify (Interaktionen per HTTP + geplante Funktion), kein eigener Bot-Server nötig.
import { dc, env, COLOR, site, cut } from "./discord.mjs";

const ephemeral = (content) => Response.json({ type: 4, data: { content, flags: 64, allowed_mentions: { parse: [] } } });
const update = (data) => Response.json({ type: 7, data: { allowed_mentions: { parse: [] }, ...data } });
const uid = (i) => i.member?.user?.id || i.user?.id;
const opt = (i, name) => i.data.options?.find((o) => o.name === name)?.value;
export const isStaff = (i) => !!i.member?.permissions && (BigInt(i.member.permissions) & 40n) !== 0n; // Server verwalten oder Administrator
const NUMS = ["1️⃣", "2️⃣", "3️⃣", "4️⃣", "5️⃣"];
const BTN = (label, custom_id, style = 2, emoji) => ({ type: 2, style, label, custom_id, emoji: emoji ? { name: emoji } : undefined });
const row = (...components) => ({ type: 1, components });
const bar = (n, total) => { const f = total ? Math.round((n / total) * 10) : 0; return "█".repeat(f) + "░".repeat(10 - f); };
const unix = (ms) => Math.floor(ms / 1000);
const parseDur = (m) => Math.max(1, Math.min(60 * 24 * 14, Number(m) || 60)); // Minuten

// ---------------------------------------------------------------- Umfrage
function pollEmbed(p) {
  const counts = p.opts.map((_, k) => Object.values(p.votes).filter((v) => v === k).length);
  const total = counts.reduce((a, b) => a + b, 0), over = Date.now() >= p.end;
  return {
    title: cut("📊 " + p.q, 256), color: over ? COLOR.warn : COLOR.main,
    description: p.opts.map((o, k) => `${NUMS[k]} **${cut(o, 80)}**\n\`${bar(counts[k], total)}\` ${counts[k]} (${total ? Math.round((counts[k] / total) * 100) : 0} %)`).join("\n\n"),
    footer: { text: `${total} Stimmen · ${over ? "beendet" : "endet"}` }, timestamp: new Date(p.end).toISOString(),
  };
}
const pollButtons = (p) => [row(...p.opts.map((o, k) => BTN(cut(o, 40), "poll:" + k, 1, NUMS[k])))];

export async function umfrage(store, i) {
  const opts = ["option1", "option2", "option3", "option4", "option5"].map((n) => opt(i, n)).filter(Boolean);
  if (opts.length < 2) return ephemeral("Gib mindestens zwei Antworten an.");
  const p = { q: cut(opt(i, "frage"), 200), opts, votes: {}, end: Date.now() + parseDur(opt(i, "minuten") ?? 1440) * 60e3 };
  const m = await dc("POST", `/channels/${i.channel_id}/messages`, { embeds: [pollEmbed(p)], components: pollButtons(p) });
  await store.setJSON("poll-" + m.id, p);
  return ephemeral("Umfrage ist gestartet.");
}

async function pollVote(store, i, k) {
  const p = await store.get("poll-" + i.message.id, { type: "json" });
  if (!p) return ephemeral("Diese Umfrage gibt es nicht mehr.");
  if (Date.now() >= p.end) return update({ embeds: [pollEmbed(p)], components: [] });
  p.votes[uid(i)] = k;
  await store.setJSON("poll-" + i.message.id, p);
  return update({ embeds: [pollEmbed(p)] });
}

// ---------------------------------------------------------------- Vorschläge
const sugEmbed = (s) => ({
  title: "💡 Vorschlag", description: cut(s.text, 1800), color: COLOR.main, author: { name: s.by },
  fields: [{ name: "Dafür", value: String(s.up.length), inline: true }, { name: "Dagegen", value: String(s.down.length), inline: true }],
  footer: { text: "Stimme mit den Buttons ab" },
});
export async function vorschlag(store, i) {
  const s = { text: opt(i, "text"), by: i.member?.nick || i.member?.user?.global_name || i.member?.user?.username || "Unbekannt", up: [], down: [] };
  const chan = env("DISCORD_SUGGESTIONS_CHANNEL_ID") || i.channel_id;
  const m = await dc("POST", `/channels/${chan}/messages`, { embeds: [sugEmbed(s)], components: [row(BTN("Dafür", "sug:up", 3, "👍"), BTN("Dagegen", "sug:down", 4, "👎"))], allowed_mentions: { parse: [] } });
  await store.setJSON("sug-" + m.id, s);
  return ephemeral(`Danke! Dein Vorschlag steht in <#${chan}>.`);
}
async function sugVote(store, i, dir) {
  const s = await store.get("sug-" + i.message.id, { type: "json" });
  if (!s) return ephemeral("Diesen Vorschlag gibt es nicht mehr.");
  const u = uid(i), other = dir === "up" ? "down" : "up";
  s[other] = s[other].filter((x) => x !== u);
  s[dir] = s[dir].includes(u) ? s[dir].filter((x) => x !== u) : [...s[dir], u];
  await store.setJSON("sug-" + i.message.id, s);
  return update({ embeds: [sugEmbed(s)] });
}

// ---------------------------------------------------------------- Gewinnspiel
const gwEmbed = (g) => ({
  title: "🎉 Gewinnspiel", color: g.done ? COLOR.warn : COLOR.xmas, description: `**Preis:** ${g.prize}`,
  fields: [
    { name: g.done ? "Beendet" : "Endet", value: `<t:${unix(g.end)}:R>`, inline: true }, { name: "Gewinner", value: g.done ? (g.winners.length ? g.winners.map((w) => `<@${w}>`).join(", ") : "niemand") : String(g.count), inline: true },
    { name: "Teilnehmer", value: String(g.users.length), inline: true },
  ],
  footer: { text: "SquizyySMP" },
});
export async function gewinnspiel(store, i) {
  if (!isStaff(i)) return ephemeral("Das dürfen nur Team-Mitglieder.");
  const g = { prize: cut(opt(i, "preis"), 200), end: Date.now() + parseDur(opt(i, "minuten")) * 60e3, count: Math.max(1, Math.min(10, opt(i, "gewinner") || 1)), users: [], done: false, winners: [], chan: i.channel_id };
  const m = await dc("POST", `/channels/${i.channel_id}/messages`, { embeds: [gwEmbed(g)], components: [row(BTN("Teilnehmen", "gw:join", 3, "🎉"))] });
  await store.setJSON("gw-" + m.id, g);
  const idx = (await store.get("gw-index", { type: "json" })) ?? [];
  idx.push(m.id);
  await store.setJSON("gw-index", idx);
  return ephemeral("Gewinnspiel läuft. Ende: " + `<t:${unix(g.end)}:R>`);
}
async function gwJoin(store, i) {
  const g = await store.get("gw-" + i.message.id, { type: "json" });
  if (!g || g.done || Date.now() >= g.end) return ephemeral("Dieses Gewinnspiel ist beendet.");
  const u = uid(i);
  const joined = g.users.includes(u);
  g.users = joined ? g.users.filter((x) => x !== u) : [...g.users, u];
  await store.setJSON("gw-" + i.message.id, g);
  return update({ embeds: [gwEmbed(g)] });
}
/** Von tick.mjs aufgerufen: beendet abgelaufene Gewinnspiele und zieht Gewinner. */
export async function drawGiveaways(store) {
  const idx = (await store.get("gw-index", { type: "json" })) ?? [], keep = [];
  for (const id of idx) {
    const g = await store.get("gw-" + id, { type: "json" });
    if (!g) continue;
    if (Date.now() < g.end || g.done) { if (!g.done) keep.push(id); continue; }
    const pool = [...g.users]; g.winners = [];
    while (g.winners.length < g.count && pool.length) g.winners.push(pool.splice(Math.floor(Math.random() * pool.length), 1)[0]);
    g.done = true;
    await store.setJSON("gw-" + id, g);
    try {
      await dc("PATCH", `/channels/${g.chan}/messages/${id}`, { embeds: [gwEmbed(g)], components: [] });
      await dc("POST", `/channels/${g.chan}/messages`, { content: g.winners.length ? `🎉 Glückwunsch ${g.winners.map((w) => `<@${w}>`).join(", ")}! Ihr habt **${g.prize}** gewonnen. Meldet euch beim Team.` : `Beim Gewinnspiel um **${g.prize}** gab es keine Teilnehmer.`, allowed_mentions: { users: g.winners }, message_reference: { message_id: id, fail_if_not_exists: false } });
    } catch (x) { console.error("Gewinnspiel:", x.message); }
  }
  await store.setJSON("gw-index", keep);
}

// ---------------------------------------------------------------- Tickets
export async function ticketPanel(store, i) {
  if (!isStaff(i)) return ephemeral("Das dürfen nur Team-Mitglieder.");
  await dc("POST", `/channels/${i.channel_id}/messages`, {
    embeds: [{ title: "🎫 Support", color: COLOR.main, description: "Brauchst du Hilfe, willst du einen Spieler melden oder hast eine Frage zum Server?\nKlicke auf den Button, dann öffnet sich ein privater Kanal nur für dich und das Team." }],
    components: [row(BTN("Ticket öffnen", "ticket:open", 1, "🎫"))],
  });
  return ephemeral("Ticket-Panel gepostet.");
}
async function ticketOpen(store, i) {
  const u = uid(i), tickets = (await store.get("tickets", { type: "json" })) ?? {};
  if (tickets[u]) { try { await dc("GET", `/channels/${tickets[u]}`); return ephemeral(`Du hast schon ein offenes Ticket: <#${tickets[u]}>`); } catch { /* gelöscht */ } }
  const name = "ticket-" + String(i.member?.user?.username || u).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 20);
  const staff = env("DISCORD_SUPPORT_ROLE_ID");
  const VIEW = "1024", ALLOW = String(1024 + 2048 + 65536 + 32768); // sehen, schreiben, Verlauf, Dateien
  const overwrites = [{ id: i.guild_id, type: 0, deny: VIEW }, { id: u, type: 1, allow: ALLOW }, { id: env("DISCORD_APP_ID"), type: 1, allow: ALLOW }];
  if (staff) overwrites.push({ id: staff, type: 0, allow: ALLOW });
  const ch = await dc("POST", `/guilds/${i.guild_id}/channels`, { name, type: 0, parent_id: env("DISCORD_TICKET_CATEGORY_ID") || undefined, topic: "Ticket von " + u, permission_overwrites: overwrites });
  tickets[u] = ch.id;
  await store.setJSON("tickets", tickets);
  await dc("POST", `/channels/${ch.id}/messages`, {
    content: `<@${u}>` + (staff ? ` <@&${staff}>` : ""),
    embeds: [{ title: "🎫 Dein Ticket", color: COLOR.ok, description: "Beschreibe dein Anliegen so genau wie möglich (Minecraft-Name, was ist passiert, Screenshots). Das Team meldet sich hier.\nWenn alles geklärt ist, schließe das Ticket mit dem Button." }],
    components: [row(BTN("Ticket schließen", "ticket:close", 4, "🔒"))], allowed_mentions: { users: [u], roles: staff ? [staff] : [] },
  });
  return ephemeral(`Dein Ticket: <#${ch.id}>`);
}
async function ticketClose(store, i) {
  const tickets = (await store.get("tickets", { type: "json" })) ?? {};
  const owner = Object.keys(tickets).find((k) => tickets[k] === i.channel_id);
  if (!isStaff(i) && owner !== uid(i) && !(env("DISCORD_SUPPORT_ROLE_ID") && i.member?.roles?.includes(env("DISCORD_SUPPORT_ROLE_ID")))) return ephemeral("Nur der Ersteller oder das Team kann das Ticket schließen.");
  if (owner) { delete tickets[owner]; await store.setJSON("tickets", tickets); await dc("PUT", `/channels/${i.channel_id}/permissions/${owner}`, { type: 1, allow: "0", deny: "2048" }).catch(() => {}); }
  const closing = (await store.get("tickets-closing", { type: "json" })) ?? [];
  closing.push({ id: i.channel_id, at: Date.now() });
  await store.setJSON("tickets-closing", closing);
  return Response.json({ type: 4, data: { content: "🔒 Ticket geschlossen. Der Kanal wird in wenigen Minuten gelöscht." } });
}
/** Von tick.mjs aufgerufen: löscht geschlossene Ticket-Kanäle. */
export async function purgeTickets(store) {
  const closing = (await store.get("tickets-closing", { type: "json" })) ?? [];
  if (!closing.length) return;
  const keep = [];
  for (const c of closing) {
    if (Date.now() - c.at < 60e3) { keep.push(c); continue; }
    await dc("DELETE", `/channels/${c.id}`).catch(() => {});
  }
  await store.setJSON("tickets-closing", keep);
}

// ---------------------------------------------------------------- Live-Status
const medal = ["🥇", "🥈", "🥉"];
export function liveEmbed(snap) {
  const fresh = snap?.status && Date.now() - snap.receivedAt < 15 * 60e3;
  if (!fresh) return { title: "🔴 SquizyySMP", color: COLOR.bad, description: "Der Server ist gerade nicht erreichbar.", fields: [{ name: "IP", value: `\`${env("SERVER_IP", "xurosmp.daronlo.com")}\`` }], timestamp: new Date().toISOString(), footer: { text: "Aktualisiert alle 5 Minuten" } };
  const names = (snap.online || []).map((p) => p.name || p).slice(0, 25).join(", ");
  const top = (k, f) => (snap.top?.[k] || []).slice(0, 3).map((p, n) => `${medal[n]} ${p.name} · ${f(p.value ?? p[k] ?? 0)}`).join("\n") || "–";
  const num = (n) => Number(n || 0).toLocaleString("de-DE");
  return {
    title: "🟢 SquizyySMP ist online", url: site(), color: COLOR.ok,
    fields: [
      { name: "Spieler", value: `${snap.status.online ?? 0}/${snap.status.max ?? "?"}`, inline: true }, { name: "IP", value: `\`${env("SERVER_IP", "xurosmp.daronlo.com")}\``, inline: true }, { name: "Version", value: String(snap.status.version || "Java + Bedrock"), inline: true },
      { name: "Gerade online", value: names || "Niemand" },
      { name: "💰 Reichste", value: top("money", (v) => "$" + num(v)), inline: true }, { name: "⚔️ Kills", value: top("kills", num), inline: true }, { name: "⏱️ Spielzeit", value: top("playtime", (v) => Math.floor(v / 3600) + " Std"), inline: true },
    ],
    timestamp: new Date().toISOString(), footer: { text: "Aktualisiert alle 5 Minuten" },
  };
}
export async function livestatus(store, i) {
  if (!isStaff(i)) return ephemeral("Das dürfen nur Team-Mitglieder.");
  const snap = await store.get("stats-snapshot", { type: "json" }).catch(() => null);
  const old = await store.get("live", { type: "json" }).catch(() => null);
  if (old) await dc("DELETE", `/channels/${old.chan}/messages/${old.msg}`).catch(() => {});
  const m = await dc("POST", `/channels/${i.channel_id}/messages`, { embeds: [liveEmbed(snap)] });
  await store.setJSON("live", { chan: i.channel_id, msg: m.id });
  return ephemeral("Live-Status steht. Er aktualisiert sich alle 5 Minuten.");
}
export async function updateLive(store) {
  const l = await store.get("live", { type: "json" }).catch(() => null);
  if (!l) return;
  const snap = await store.get("stats-snapshot", { type: "json" }).catch(() => null);
  try { await dc("PATCH", `/channels/${l.chan}/messages/${l.msg}`, { embeds: [liveEmbed(snap)] }); }
  catch (x) { if (x.status === 404) await store.delete("live"); else console.error("Live-Status:", x.message); }
}

// ---------------------------------------------------------------- Ankündigung
export async function ankuendigung(store, i) {
  if (!isStaff(i)) return ephemeral("Das dürfen nur Team-Mitglieder.");
  const role = env("DISCORD_PING_ROLE_ID");
  await dc("POST", `/channels/${i.channel_id}/messages`, {
    content: opt(i, "ping") && role ? `<@&${role}>` : undefined,
    embeds: [{ title: cut(opt(i, "titel"), 256), description: cut(String(opt(i, "text")).replace(/\\n/g, "\n"), 3800), color: COLOR.main, footer: { text: "SquizyySMP" }, timestamp: new Date().toISOString() }],
    allowed_mentions: role ? { roles: [role] } : { parse: [] },
  });
  return ephemeral("Ankündigung gepostet.");
}

// ---------------------------------------------------------------- Buttons
export async function component(store, i) {
  const id = i.data.custom_id || "";
  if (id.startsWith("poll:")) return pollVote(store, i, Number(id.slice(5)));
  if (id === "sug:up" || id === "sug:down") return sugVote(store, i, id.slice(4));
  if (id === "gw:join") return gwJoin(store, i);
  if (id === "ticket:open") return ticketOpen(store, i);
  if (id === "ticket:close") return ticketClose(store, i);
  return ephemeral("Diese Schaltfläche kenne ich nicht mehr.");
}
