const $ = s => document.querySelector(s);
const subject = document.body.dataset.subject;
let admin = false, entries = [], editing = null, temp = [];

async function api(url, options) {
  const res = await fetch(url, options);
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}
function el(tag, text, cls) {
  const e = document.createElement(tag);
  e.textContent = text || "";
  if (cls) e.className = cls;
  return e;
}
function button(text, fn) {
  const b = el("button", text);
  b.type = "button";
  b.onclick = fn;
  return b;
}
// Shows a picture, video, PDF or text file; other types get a label
function preview(name, url) {
  const ext = name.split(".").pop().toLowerCase();
  const tag = ["png", "jpg", "jpeg"].includes(ext) ? "img" : ext === "mp4" ? "video" : ["pdf", "txt"].includes(ext) ? "iframe" : "";
  if (!tag) return el("div", ext.toUpperCase() + " file", "doc");
  const e = el(tag, "", "view");
  e.src = url;
  if (tag === "video") e.controls = true;
  if (tag === "img") e.alt = name;
  else e.title = name;
  return e;
}
function card(e) {
  const a = el("article", "", "card"), media = el("div", "", "media"), info = el("div", "", "info");
  for (const f of e.files) {
    const url = "/uploads/" + f.id, link = el("a", "Open " + f.name);
    link.href = url;
    link.target = "_blank";
    media.append(preview(f.name, url), link);
  }
  if (!e.files.length) media.append(el("span", "No file uploaded"));
  info.append(el("span", e.type, "tag"), el("h2", e.title), el("p", "Date: " + e.date), el("p", "Remark: " + (e.body || "-")));
  if (admin) info.append(
    button("Edit", () => {
      editing = e.id;
      const form = $("#form");
      for (const k of ["type", "title", "body"]) form.elements[k].value = e[k];
      form.scrollIntoView();
    }),
    button("Delete", async ev => {
      if (ev.target.textContent === "Delete") return void (ev.target.textContent = "Tap again to delete");
      await run(() => api("/api/entries?id=" + e.id, { method: "DELETE" }));
    }));
  a.append(media, info);
  return a;
}
function draw() {
  $("#login").textContent = admin ? "Log out" : "Admin login";
  const form = $("#form");
  if (!form) return;
  form.hidden = !admin;
  const q = $("#search").value.toLowerCase();
  const shown = entries.filter(e => (e.title + " " + e.body).toLowerCase().includes(q));
  $("#list").replaceChildren(...shown.map(card));
  if (!shown.length) $("#list").append(el("p", "No entries yet."));
}
async function load() {
  admin = (await api("/api/me")).admin;
  if ($("#form")) entries = await api("/api/entries?subject=" + subject);
  draw();
}
async function run(task) {
  try {
    await task();
    await load();
    if ($("#status")) $("#status").textContent = "";
  } catch (err) {
    if ($("#status")) $("#status").textContent = err.message;
    else $("#login").textContent = err.message;
  }
}
$("#login").onclick = () => {
  if (admin) return run(() => api("/api/logout", { method: "POST" }));
  if ($("#pw")) return;
  const f = el("form"), input = el("input");
  f.id = "pw";
  input.type = "password";
  input.placeholder = "Admin password";
  f.append(input, el("button", "Log in"));
  f.onsubmit = ev => {
    ev.preventDefault();
    run(async () => {
      await api("/api/login", { method: "POST", body: input.value });
      f.remove();
    });
  };
  $("header").append(f);
};
if ($("#form")) {
  const form = $("#form"), box = el("div", "", "previews");
  form.elements.title.placeholder = "Module name";
  form.elements.body.placeholder = "Remark";
  $("#files").parentElement.after(box);
  const clear = () => {
    temp.forEach(URL.revokeObjectURL);
    temp = [];
    box.replaceChildren();
  };
  // Preview the chosen files before saving
  $("#files").onchange = () => {
    clear();
    for (const file of $("#files").files) {
      const url = URL.createObjectURL(file);
      temp.push(url);
      const item = el("div");
      item.append(preview(file.name, url), el("small", file.name));
      box.append(item);
    }
  };
  $("#search").oninput = draw;
  form.onreset = () => { editing = null; clear(); };
  form.onsubmit = ev => {
    ev.preventDefault();
    run(async () => {
      const files = [];
      for (const file of $("#files").files) {
        $("#status").textContent = "Uploading " + file.name + "...";
        files.push(await api("/api/upload?name=" + encodeURIComponent(file.name), { method: "POST", body: file }));
      }
      const data = { id: editing, subject, files };
      for (const k of ["type", "title", "body"]) data[k] = form.elements[k].value;
      await api("/api/entries", { method: "POST", body: JSON.stringify(data) });
      form.reset();
    });
  };
}
run(async () => {});
