"use strict";

const byId = id => document.getElementById(id);
const selectionKey = "selectedList";
let items = [];
let activeList = "reading";
let pending = false;
let loaded = false;

try {
  if (localStorage.getItem(selectionKey) === "listening") activeList = "listening";
} catch {}

function address(text) {
  if (/\s/.test(text)) return null;
  const candidate = /^https?:\/\//i.test(text) ? text
    : /^(?:[\w-]+\.)+[a-z]{2,}(?:[/:?#]|$)/i.test(text) ? "https://" + text : null;
  if (!candidate) return null;
  try { return new URL(candidate).href; } catch { return null; }
}

function row(item) {
  const li = document.createElement("li");
  const label = document.createElement("label");
  const check = document.createElement("input");
  check.type = "checkbox";
  check.checked = item.read;
  const done = activeList === "reading" ? "read" : "listened";
  check.setAttribute("aria-label", (item.read ? "Restore " : "Mark as " + done + ": ") + item.text);
  check.addEventListener("change", async () => {
    check.checked = item.read;
    await request("PATCH", item.id, {read: !item.read});
  });
  label.append(check);
  const href = address(item.url || item.text);
  const title = document.createElement(href ? "a" : "span");
  title.className = "item-text";
  title.textContent = item.text;
  if (item.author) {
    li.className = "article";
    const author = document.createElement("small");
    author.textContent = item.author;
    title.append(author);
  }
  if (href) {
    title.href = href;
    title.target = "_blank";
    title.rel = "noopener noreferrer";
  }
  li.append(label, title);
  return li;
}

function render() {
  const reading = activeList === "reading";
  byId("list-heading").textContent = reading ? "To read" : "To listen";
  byId("archive-heading").textContent = reading ? "Read" : "Listened";
  for (const name of ["reading", "listening"]) byId(name).setAttribute("aria-pressed", String(name === activeList));
  const current = items.filter(item => (item.list || "reading") === activeList);
  const unread = current.filter(item => !item.read);
  const read = current.filter(item => item.read);
  byId("unread").replaceChildren(...unread.map(row));
  byId("read").replaceChildren(...read.map(row));
  byId("count").textContent = loaded ? unread.length : "";
  byId("read-count").textContent = read.length;
  byId("empty").hidden = !loaded || unread.length > 0;
  byId("empty").textContent = "Your " + activeList + " list is empty.";
  byId("archive").hidden = !read.length;
}

async function request(method, id, body) {
  if (pending) return false;
  pending = true;
  const status = byId("status");
  const controls = document.querySelectorAll("button, input");
  controls.forEach(control => { control.disabled = true; });
  try {
    const path = "/api/items" + (id === undefined ? "" : "/" + encodeURIComponent(id));
    const response = await fetch(path, {
      method, cache: "no-store",
      signal: method === "GET" ? AbortSignal.timeout(10000) : undefined,
      headers: body ? {"Content-Type": "application/json"} : {},
      body: body ? JSON.stringify(body) : undefined
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Please try again.");
    items = result.items;
    loaded = true;
    status.textContent = "";
    render();
    return true;
  } catch (error) {
    status.textContent = method === "GET" ? "Couldn’t refresh your lists. Check your connection. " : error.message || "Couldn’t reach your lists.";
    if (method === "GET") {
      const retry = document.createElement("button");
      retry.textContent = "Retry";
      retry.onclick = () => request("GET");
      status.append(retry);
    }
    return false;
  } finally {
    pending = false;
    controls.forEach(control => { control.disabled = false; });
  }
}

for (const name of ["reading", "listening"]) {
  byId(name).onclick = () => {
    activeList = name;
    byId("archive").open = false;
    try { localStorage.setItem(selectionKey, name); } catch {}
    render();
  };
}
function refresh() {
  if (!document.hidden) request("GET");
}
document.addEventListener("visibilitychange", refresh);
window.addEventListener("online", refresh);
window.addEventListener("pageshow", event => { if (event.persisted) refresh(); });
render();
request("GET");

byId("add").onsubmit = async event => {
  event.preventDefault();
  const input = byId("entry");
  const text = input.value.trim();
  if (text && await request("POST", undefined, {text, list: activeList})) input.value = "";
};
