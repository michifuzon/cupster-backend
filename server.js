import express from "express";
import cors from "cors";
import { createServer } from "http";
import { Server } from "socket.io";
import QRCode from "qrcode";
import crypto from "crypto";

/* ======================
   SETUP
====================== */

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, { cors: { origin: "*" } });
const PORT = 3000;

app.use(cors());
app.use(express.json());

/* ======================
   ESTADO GLOBAL
====================== */

const mesas = {};
const sesiones = {}; // token -> { role }

/* ======================
   USERS (MVP)
====================== */

const USERS = {
  runner: { user: "runner", pass: "1234", role: "runner" },
  admin: { user: "admin", pass: "admin", role: "admin" }
};

/* ======================
   AUTH
====================== */

app.post("/auth/login", (req, res) => {
  const { user, pass } = req.body;
  const u = USERS[user];

  if (!u || u.pass !== pass) {
    return res.status(401).json({ error: "Credenciales inválidas" });
  }

  const token = crypto.randomBytes(16).toString("hex");
  sesiones[token] = { role: u.role };

  res.json({ token, role: u.role });
});

function auth(role) {
  return (req, res, next) => {
    const token = req.headers.authorization;
    if (!token || !sesiones[token] || sesiones[token].role !== role) {
      return res.sendStatus(403);
    }
    next();
  };
}

/* ======================
   SOCKETS
====================== */

io.on("connection", () => console.log("🔌 Socket conectado"));

function emitirCambioMesa(id) {
  io.emit("mesa:update", mesas[id]);
}

function emitirRunner() {
  io.emit(
    "runner:update",
    Object.values(mesas).filter(m => m.estado === "confirmado")
  );
}

/* ======================
   MESAS
====================== */

app.get("/mesa/:id", (req, res) => {
  const { id } = req.params;
  res.json(
    mesas[id] || { id, estado: "armando", comensales: {}, pagos: {} }
  );
});

app.post("/mesa/:id/agregar", (req, res) => {
  const { id } = req.params;
  const { nombre, producto } = req.body;

  if (!mesas[id]) {
    mesas[id] = {
      id,
      estado: "armando",
      comensales: {},
      pagos: {}
    };
  }

  if (mesas[id].estado !== "armando") {
    return res.status(400).json({ error: "Mesa cerrada" });
  }

  mesas[id].comensales[nombre] ||= [];
  mesas[id].comensales[nombre].push(producto);

  emitirCambioMesa(id);
  res.json(mesas[id]);
});

app.post("/mesa/:id/confirmar", (req, res) => {
  const { id } = req.params;
  if (!mesas[id]) return res.sendStatus(404);

  mesas[id].estado = "confirmado";
  emitirCambioMesa(id);
  emitirRunner();

  res.json(mesas[id]);
});

/* ======================
   PAGOS
====================== */

app.get("/mesa/:id/pagos", (req, res) => {
  const { id } = req.params;
  const mesa = mesas[id];
  if (!mesa) return res.sendStatus(404);

  const detalle = {};
  let totalMesa = 0;

  Object.entries(mesa.comensales).forEach(([nombre, pedidos]) => {
    const total = pedidos.reduce((s, p) => s + p.price, 0);
    detalle[nombre] = {
      total,
      estado: mesa.pagos[nombre] || "pendiente"
    };
    totalMesa += total;
  });

  res.json({ mesa: id, detalle, totalMesa });
});

app.post("/mesa/:id/pagar", (req, res) => {
  const { id } = req.params;
  const { nombre } = req.body;
  const mesa = mesas[id];
  if (!mesa) return res.sendStatus(404);

  mesa.pagos[nombre] = "pagado";
  res.json({ ok: true });
});

/* ======================
   RUNNER (PROTEGIDO)
====================== */

app.get("/runner/mesas", auth("runner"), (req, res) => {
  res.json(Object.values(mesas).filter(m => m.estado === "confirmado"));
});

app.post("/runner/mesa/:id/entregar", auth("runner"), (req, res) => {
  const { id } = req.params;
  if (!mesas[id]) return res.sendStatus(404);

  // avisar a clientes
  io.emit("mesa:entregada", { id });

  // reset completo
  mesas[id] = {
    id,
    estado: "armando",
    comensales: {},
    pagos: {}
  };

  emitirRunner();
  res.json({ ok: true });
});

/* ======================
   QR (ADMIN)
====================== */

app.get("/mesa/:id/qr", auth("admin"), async (req, res) => {
  const { id } = req.params;
  const url = `http://127.0.0.1:5500/frontend/index.html?mesa=${id}`;

  try {
    const qr = await QRCode.toDataURL(url);
    res.json({ mesa: id, url, qr });
  } catch (err) {
    res.status(500).json({ error: "Error generando QR" });
  }
});

/* ======================
   START
====================== */

httpServer.listen(PORT, () => {
  console.log(`☕ Cupster backend listo en http://localhost:${PORT}`);
});
