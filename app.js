"use strict";

const byId = id => document.getElementById(id);
const pick = byId("pick");
const make = byId("make");
const download = byId("download");
const notice = byId("notice");
const progress = document.querySelector("progress");
const choices = new Map();
let bytes, outputName, total, objectURL;

function size(n) {
  if (n < 1000) return n + " B";
  const mb = n >= 1000000;
  return (n / (mb ? 1000000 : 1000)).toLocaleString("en", {
    maximumFractionDigits: 2
  }) + (mb ? " MB" : " KB");
}

function show(id) {
  notice.textContent = "";
  for (const section of document.querySelectorAll("section")) {
    section.hidden = section.id !== id;
  }
  pick.disabled = id !== "start";
  byId("reset").hidden = id === "start" || id === "working";
  byId(id).querySelector("h2").focus();
}

function reset() {
  if (objectURL) URL.revokeObjectURL(objectURL);
  objectURL = bytes = null;
  download.removeAttribute("href");
  pick.value = "";
  choices.clear();
  for (const id of ["files", "largest", "changes"]) byId(id).replaceChildren();
  show("start");
}

async function work(title, run) {
  byId("working").querySelector("h2").textContent = title;
  progress.removeAttribute("value");
  byId("count").textContent = "";
  show("working");
  let last = -Infinity;
  try {
    await run((done, count, name) => {
      progress.max = count || 1;
      progress.value = done;
      if (done === count || performance.now() - last >= 1000) {
        byId("count").textContent = `${done} of ${count} files · ${name}`;
        last = performance.now();
      }
    });
  } catch (error) {
    reset();
    notice.textContent = globalThis.Fixer?.UserError && error instanceof Fixer.UserError
      ? error.message : "Something went wrong while processing your zip.";
  }
}

function addText(parent, tag, text) {
  const element = document.createElement(tag);
  element.textContent = text;
  parent.append(element);
  return element;
}

function addRow(list, file, sizes) {
  const item = document.createElement("li");
  const row = document.createElement(file.canFix ? "label" : "div");
  row.className = "row";
  if (file.canFix) {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = file.suggested;
    choices.set(box, file);
    row.append(box);
  }
  addText(row, "strong", file.name);
  addText(row, "span", sizes);
  if (file.detail) addText(row, "small", file.detail);
  if (file.reason) addText(row, "small", file.reason);
  item.append(row);
  list.append(item);
}

function addGroup(id, title, files) {
  if (!files.length) return;
  const group = document.createElement("div");
  const list = document.createElement("ul");
  list.tabIndex = 0; // so the keyboard can scroll it
  list.setAttribute("aria-labelledby", id);
  group.setAttribute("role", "group");
  group.setAttribute("aria-labelledby", id);
  addText(group, "h3", title).id = id;
  if (id === "data") {
    const note = addText(group, "p", "Is your project timing out? Tick these too. In our test, plot data caused almost all of the wait. Tick only data for ordinary line plots. Leave out tables, histograms, scatter and stacked plots, plots with a logarithmic x axis and zoomed-in plots. Check your plots afterwards.");
    note.id = "data-note";
    group.setAttribute("aria-describedby", note.id);
    if (files.length > 1) {
      const label = addText(group, "label", "Tick all data files");
      const all = document.createElement("input");
      all.type = "checkbox";
      all.id = "all-data";
      all.setAttribute("aria-describedby", note.id);
      label.prepend(all);
      group.addEventListener("change", event => {
        const boxes = list.querySelectorAll("input");
        if (event.target === all) {
          for (const box of boxes) box.checked = all.checked;
        }
        const count = list.querySelectorAll(":checked").length;
        all.checked = count === boxes.length;
        all.indeterminate = count > 0 && !all.checked;
      });
    }
  }
  for (const file of files) addRow(list, file, size(file.size));
  group.append(list);
  byId("files").append(group);
}

function selected() {
  return [...choices].filter(([box]) => box.checked).map(([, file]) => file);
}

function update() {
  const files = selected();
  const after = files.reduce((n, file) => n - file.saving, total);
  byId("totals").textContent = `Before: ${size(total)}. After: about ${size(after)}.`;
  make.disabled = !files.length;
  byId("hint").textContent = make.disabled
    ? "Nothing is ticked yet. Tick the files you want to make lighter."
    : "Only ticked files will change.";
}

function choose(files) {
  if (pick.disabled) {
    notice.textContent = byId("working").hidden
      ? "Choose Start over to open another zip." : "Please wait while this zip is being processed.";
    return;
  }
  if (files.length !== 1) {
    notice.textContent = "Choose one zip at a time.";
    return;
  }
  const file = files[0];
  if (file.size > 200000000) {
    notice.textContent = "Choose a zip of 200 MB or less.";
    return;
  }
  if (!/\.zip$/i.test(file.name)) {
    notice.textContent = "Choose a project file ending in .zip.";
    return;
  }
  work("Checking your project", async report => {
    outputName = file.name.slice(0, -4) + "-lighter.zip";
    bytes = new Uint8Array(await file.arrayBuffer());
    const result = await Fixer.inspect(bytes, report);
    total = result.total;
    const sorted = result.files.slice().sort((a, b) => b.size - a.size);
    if (!sorted.some(f => f.canFix)) {
      bytes = null;
      for (const f of sorted.slice(0, 3)) addRow(byId("largest"), f, size(f.size));
      show("empty");
      return;
    }
    addGroup("pictures", "Pictures", sorted.filter(f => f.canFix && f.kind === "picture"));
    addGroup("data", "Plot data", sorted.filter(f => f.canFix && f.kind === "data"));
    addGroup("unchanged", "Stays as it is", sorted.filter(f => !f.canFix));
    update();
    show("review");
  });
}

make.addEventListener("click", () => {
  if (make.disabled || byId("review").hidden) return;
  const names = selected().map(file => file.name);
  work("Making your lighter zip", async report => {
    const { zip, changed } = await Fixer.fix(bytes, names, report);
    byId("sizes").textContent = `Zip size before: ${size(bytes.length)}. After: ${size(zip.length)}.`;
    bytes = null;
    for (const f of changed) addRow(byId("changes"), f, size(f.before) + " → " + size(f.after));
    objectURL = URL.createObjectURL(new Blob([zip], { type: "application/zip" }));
    download.href = objectURL;
    download.download = outputName;
    download.textContent = "Download " + outputName;
    show("ready");
  });
});

byId("files").addEventListener("change", update);
byId("reset").addEventListener("click", reset);
pick.addEventListener("change", () => {
  choose(pick.files);
  pick.value = "";
});
document.addEventListener("dragover", event => {
  event.preventDefault();
  byId("start").classList.add("dragging");
});
document.addEventListener("dragleave", () => byId("start").classList.remove("dragging"));
document.addEventListener("drop", event => {
  event.preventDefault();
  byId("start").classList.remove("dragging");
  if (event.dataTransfer.files.length) choose(event.dataTransfer.files);
});
