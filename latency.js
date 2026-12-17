// Browser sketch of one problem: what a player sees on a slow, lossy network.
// One player, one server, two ways to display the result.
// The C++ project is at https://github.com/EtienneMarec/LatencyTest
"use strict";

const TICK_MS = 1000 / 60;
const WIDTH = 960;
const HEIGHT = 540;
const RADIUS = 26;
const SPEED = 5;
const RESENT_INPUTS = 30; // each packet repeats recent inputs, so a loss is usually repaired

const $ = (id) => document.getElementById(id);
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

// --- Shared rules ------------------------------------------------------------

function move(position, input) {
  return {
    x: clamp(position.x + input.x * SPEED, RADIUS, WIDTH - RADIUS),
    y: clamp(position.y + input.y * SPEED, RADIUS, HEIGHT - RADIUS),
  };
}

// Only the server applies this: the client cannot predict it.
function pushAway(position, red) {
  const dx = position.x - red.x;
  const dy = position.y - red.y;
  const distance = Math.hypot(dx, dy) || 1;
  if (distance >= 2 * RADIUS) return position;
  const push = 70;
  return {
    x: clamp(position.x + (dx / distance) * push, RADIUS, WIDTH - RADIUS),
    y: clamp(position.y + (dy / distance) * push, RADIUS, HEIGHT - RADIUS),
  };
}

const redAt = (tick) => ({ x: WIDTH / 2, y: HEIGHT / 2 + Math.sin(tick / 55) * 170 });

// --- Network -----------------------------------------------------------------

class Link {
  constructor() { this.packets = []; }
  send(tick, data) {
    if (Math.random() * 100 < settings.loss) return;
    this.packets.push({ due: tick + settings.rtt / 2 / TICK_MS, data });
  }
  receive(tick) {
    const ready = this.packets.filter((p) => p.due <= tick);
    this.packets = this.packets.filter((p) => p.due > tick);
    return ready.map((p) => p.data);
  }
}

// --- State -------------------------------------------------------------------

const settings = { rtt: 150, loss: 5 };
const start = { x: 220, y: HEIGHT / 2 };
let tick = 0;
let history = []; // inputs the server has not confirmed yet
let corrections = 0;

const toServer = new Link();
const toClient = new Link();
const server = { position: start, lastInput: 0, waiting: new Map(), red: redAt(0) };
let confirmed = { position: start, lastInput: 0, red: redAt(0) };
let predicted = start;

// --- Player input ------------------------------------------------------------

const held = new Set();
let pointer = null;
let userPlays = false;

function demoInput() {
  const turn = Math.floor(tick / 45) % 8;
  return [[1, 0], [0, 1], [1, 0], [0, -1], [-1, 0], [0, -1], [-1, 0], [0, 1]].map(([x, y]) => ({ x, y }))[turn];
}

function readInput() {
  if (!userPlays) return demoInput();
  let x = 0;
  let y = 0;
  if (pointer) {
    const dx = pointer.x - predicted.x;
    const dy = pointer.y - predicted.y;
    const distance = Math.hypot(dx, dy);
    if (distance > SPEED) { x = dx / distance; y = dy / distance; }
  } else {
    x = held.has("ArrowRight") - held.has("ArrowLeft");
    y = held.has("ArrowDown") - held.has("ArrowUp");
    if (x && y) { x *= Math.SQRT1_2; y *= Math.SQRT1_2; }
  }
  return { x, y };
}

// --- One tick ----------------------------------------------------------------

function step() {
  tick += 1;

  // Client: play now, and tell the server.
  const input = { id: tick, ...readInput() };
  history.push(input);
  predicted = move(predicted, input);
  toServer.send(tick, history.slice(-RESENT_INPUTS));

  // Server: apply inputs in order, never out of order.
  for (const packet of toServer.receive(tick)) {
    for (const i of packet) if (i.id > server.lastInput) server.waiting.set(i.id, i);
  }
  server.red = redAt(tick);
  // Inputs older than what the client still repeats are lost for good: skip them.
  const oldest = Math.min(...server.waiting.keys());
  if (server.waiting.size >= RESENT_INPUTS && oldest > server.lastInput + 1) server.lastInput = oldest - 1;
  while (server.waiting.has(server.lastInput + 1)) {
    server.lastInput += 1;
    server.position = move(server.position, server.waiting.get(server.lastInput));
    server.waiting.delete(server.lastInput);
  }
  server.position = pushAway(server.position, server.red);
  toClient.send(tick, { position: server.position, lastInput: server.lastInput, red: server.red, tick });

  // Client: take the newest server state, then replay what it has not seen.
  for (const state of toClient.receive(tick)) {
    if (confirmed.tick && state.tick < confirmed.tick) continue;
    confirmed = state;
    history = history.filter((i) => i.id > state.lastInput);
    const replayed = history.reduce(move, state.position);
    if (Math.hypot(replayed.x - predicted.x, replayed.y - predicted.y) > 1) corrections += 1;
    predicted = replayed;
  }
}

// --- Display -----------------------------------------------------------------

const colors = { ink: "#151d2b", blue: "#2156d9", red: "#cf3a26" };

function circle(c, position, color, hollow) {
  c.beginPath();
  c.arc(position.x, position.y, RADIUS, 0, 2 * Math.PI);
  c.lineWidth = 4;
  if (hollow) { c.strokeStyle = color; c.stroke(); } else { c.fillStyle = color; c.fill(); }
}

function draw(id, position) {
  const c = $(id).getContext("2d");
  c.clearRect(0, 0, WIDTH, HEIGHT);
  circle(c, confirmed.red, colors.red);
  circle(c, position, colors.blue);
  circle(c, server.position, colors.ink, true);
}

function render() {
  draw("naive", confirmed.position);
  draw("predicted", predicted);
}

function report() {
  const late = Math.max(0, Math.round((tick - confirmed.lastInput) * TICK_MS));
  $("naive-out").textContent = `shows your input from ${late} ms ago`;
  $("predicted-out").textContent = `moves on the next tick, ${corrections} correction${corrections === 1 ? "" : "s"}`;
}

// --- Loop: fixed 60 ticks per second, whatever the screen does ---------------

let running = !matchMedia("(prefers-reduced-motion: reduce)").matches;
let visible = true;
let previous = 0;
let budget = 0;

function frame(now) {
  if (running && visible) {
    budget = Math.min(budget + now - previous, 250);
    while (budget >= TICK_MS) {
      step();
      if (tick % 20 === 0) report();
      budget -= TICK_MS;
    }
    render();
  }
  previous = now;
  requestAnimationFrame(frame);
}

function setRunning(value) {
  running = value;
  $("toggle").textContent = running ? "Pause" : "Play";
}

function takeControl() {
  userPlays = true;
  setRunning(true);
}

for (const id of ["naive", "predicted"]) {
  const canvas = $(id);
  const locate = (e) => {
    const box = canvas.getBoundingClientRect();
    pointer = { x: ((e.clientX - box.left) / box.width) * WIDTH, y: ((e.clientY - box.top) / box.height) * HEIGHT };
  };
  canvas.addEventListener("pointerdown", (e) => { canvas.setPointerCapture(e.pointerId); locate(e); takeControl(); });
  canvas.addEventListener("pointermove", (e) => { if (pointer) locate(e); });
  for (const end of ["pointerup", "pointercancel"]) canvas.addEventListener(end, () => { pointer = null; });
  canvas.addEventListener("keydown", (e) => {
    if (!e.key.startsWith("Arrow")) return;
    e.preventDefault();
    held.add(e.key);
    takeControl();
  });
  canvas.addEventListener("keyup", (e) => held.delete(e.key));
  canvas.addEventListener("blur", () => held.clear());
}

for (const [id, unit] of [["rtt", "ms"], ["loss", "%"]]) {
  $(id).addEventListener("input", (e) => {
    settings[id] = Number(e.target.value);
    $(`${id}-out`).textContent = `${e.target.value} ${unit}`;
    corrections = 0;
  });
}
$("toggle").addEventListener("click", () => setRunning(!running));
new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; }).observe($("naive").closest("section"));

setRunning(running);
render();
report();
requestAnimationFrame((now) => { previous = now; frame(now); });
