// Renders the list with innerHTML (no framework, no source stamps).
const data = JSON.parse(document.getElementById("data").textContent);
function render() {
  const app = document.getElementById("app");
  app.innerHTML = data.items.length
    ? `<h1 class="title">Spending</h1><ul class="list">${data.items.map((x) => `<li class="row">${x}</li>`).join("")}</ul><button id="open">Open details</button>`
    : `<h1 class="title">Spending</h1><p class="empty">No items</p><button id="open">Open details</button>`;
  document.getElementById("open").addEventListener("click", () => document.getElementById("sheet").classList.add("open"));
}
document.getElementById("close").addEventListener("click", () => document.getElementById("sheet").classList.remove("open"));
render();
