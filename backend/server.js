require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cors = require('cors');
const { initializeApp, cert } = require('firebase-admin/app');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');
const path = require('path');

// =========================================================================
// 1. INICIALIZACIÓN DE FIREBASE FIRESTORE (LOCAL O VARIABLE EN NUBE)
// =========================================================================
// <-- [DESPLIEGUE NUBE] Lee JSON desde variable de entorno en Render o archivo local en PC
let serviceAccount;
if (process.env.FIREBASE_CREDENTIALS_JSON) {
  serviceAccount = JSON.parse(process.env.FIREBASE_CREDENTIALS_JSON);
} else {
  const serviceAccountPath = path.resolve(
    __dirname,
    process.env.FIREBASE_CREDENTIALS_PATH || './firebase-credentials.json'
  );
  serviceAccount = require(serviceAccountPath);
}

initializeApp({
  credential: cert(serviceAccount)
});
const dbFirestore = getFirestore();

// =========================================================================
// 2. CONEXIÓN A AIVEN FOR MYSQL Y CONFIGURACIÓN DE SOCKET.IO
// =========================================================================
const app = express();

// <-- [DESPLIEGUE NUBE] CORS habilitado para localhost y despliegue en Vercel
const allowedOrigins = [
  'http://localhost:5173',
  process.env.FRONTEND_URL
].filter(Boolean);

const verificarOrigenCors = (origin, callback) => {
  if (!origin || allowedOrigins.includes(origin) || origin.endsWith('.vercel.app')) {
    callback(null, true);
  } else {
    callback(new Error('Origen no permitido por CORS'));
  }
};

app.use(cors({ origin: verificarOrigenCors }));
app.use(express.json());

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: verificarOrigenCors,
    methods: ['GET', 'POST', 'PUT', 'DELETE']
  }
});

io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  if (!token) {
    return next(new Error('Token WebSocket no proporcionado.'));
  }
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    socket.admin = decoded;
    next();
  } catch (err) {
    next(new Error('Token WebSocket inválido o expirado.'));
  }
});

io.on('connection', (socket) => {
  console.log(`[Socket.IO] Cliente conectado: ${socket.id} (${socket.admin?.username})`);
  socket.on('disconnect', () => {
    console.log(`[Socket.IO] Cliente desconectado: ${socket.id}`);
  });
});

const pool = mysql.createPool({
  host: process.env.MYSQL_HOST,
  port: Number(process.env.MYSQL_PORT),
  user: process.env.MYSQL_USER,
  password: process.env.MYSQL_PASSWORD,
  database: process.env.MYSQL_DATABASE,
  ssl: { rejectUnauthorized: false },
  waitForConnections: true,
  connectionLimit: 10,
  enableKeepAlive: true,
  keepAliveInitialDelay: 0,
});

// =========================================================================
// 3. MIDDLEWARE DE AUTENTICACIÓN JWT
// =========================================================================
function verificarToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({
      ok: false,
      mensaje: 'Acceso denegado. Token de autenticación no proporcionado.'
    });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.admin = decoded;
    next();
  } catch (error) {
    return res.status(403).json({
      ok: false,
      mensaje: 'Token inválido o sesión expirada.'
    });
  }
}

// =========================================================================
// 4. ENDPOINTS DE AUTENTICACIÓN
// =========================================================================
app.get('/api/health', (req, res) => {
  res.status(200).json({ ok: true, servicio: 'Community 360 API + WebSockets activo' });
});

app.post('/api/auth/login', async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) {
    return res.status(400).json({ ok: false, mensaje: 'Debes ingresar usuario y contraseña.' });
  }

  try {
    const [rows] = await pool.execute(
      'SELECT id_admin, username, password_hash, rol FROM administradores_sistema WHERE username = ? LIMIT 1',
      [username.trim()]
    );
    if (rows.length === 0) {
      return res.status(401).json({ ok: false, mensaje: 'Credenciales inválidas.' });
    }

    const adminUser = rows[0];
    const passwordValida = await bcrypt.compare(password, adminUser.password_hash);
    if (!passwordValida) {
      return res.status(401).json({ ok: false, mensaje: 'Credenciales inválidas.' });
    }

    const payload = { id_admin: adminUser.id_admin, username: adminUser.username, rol: adminUser.rol };
    const token = jwt.sign(payload, process.env.JWT_SECRET, {
      expiresIn: process.env.JWT_EXPIRES_IN || '2h'
    });

    return res.status(200).json({ ok: true, mensaje: 'Autenticación exitosa.', token, usuario: payload });
  } catch (error) {
    return res.status(500).json({ ok: false, mensaje: 'Error interno al validar credenciales.' });
  }
});

app.get('/api/auth/perfil', verificarToken, (req, res) => {
  res.status(200).json({ ok: true, usuario: req.admin });
});

// =========================================================================
// 5. CONSULTA DE INFORMACIÓN HISTÓRICA — USUARIOS (AIVEN MYSQL)
// =========================================================================
app.get('/api/usuarios/resumen', verificarToken, async (req, res) => {
  try {
    const [totales] = await pool.query(`
      SELECT 
        COUNT(*) AS total_usuarios,
        SUM(CASE WHEN estatus = 'activo' THEN 1 ELSE 0 END) AS activos,
        SUM(CASE WHEN estatus = 'en_riesgo' THEN 1 ELSE 0 END) AS en_riesgo,
        SUM(CASE WHEN estatus = 'inactivo' THEN 1 ELSE 0 END) AS inactivos,
        SUM(CASE WHEN consentimiento_datos = 'si' THEN 1 ELSE 0 END) AS con_consentimiento,
        ROUND(AVG(sentimiento_promedio), 3) AS sentimiento_historico_mysql
      FROM usuarios
    `);

    const [porPlataforma] = await pool.query(`
      SELECT plataforma_principal AS plataforma, COUNT(*) AS cantidad
      FROM usuarios
      GROUP BY plataforma_principal
      ORDER BY cantidad DESC
    `);

    const [porInteres] = await pool.query(`
      SELECT interes_principal AS interes, COUNT(*) AS cantidad
      FROM usuarios
      GROUP BY interes_principal
      ORDER BY cantidad DESC
    `);

    res.status(200).json({
      ok: true,
      datos: totales[0],
      por_plataforma: porPlataforma,
      por_interes: porInteres
    });
  } catch (error) {
    res.status(500).json({ ok: false, mensaje: 'Error al consultar métricas en MySQL.' });
  }
});

app.get('/api/usuarios', verificarToken, async (req, res) => {
  const { estatus, busqueda, limite = 20 } = req.query;
  const limitNum = Math.min(Math.max(parseInt(limite, 10) || 20, 1), 100);

  try {
    let sql = `SELECT id_usuario, alias, fecha_ingreso, pais, estado, ciudad, rango_edad, 
               especie_fursona, interes_principal, plataforma_principal, es_artista, 
               mensajes_30d, reacciones_30d, sentimiento_promedio, estatus, consentimiento_datos 
               FROM usuarios WHERE 1=1`;
    const params = [];

    if (estatus) {
      sql += ' AND estatus = ?';
      params.push(estatus);
    }
    if (busqueda) {
      sql += ' AND (id_usuario LIKE ? OR alias LIKE ?)';
      params.push(`%${busqueda}%`, `%${busqueda}%`);
    }

    sql += ` ORDER BY id_usuario ASC LIMIT ${limitNum}`;
    const [rows] = await pool.execute(sql, params);

    res.status(200).json({ ok: true, total: rows.length, usuarios: rows });
  } catch (error) {
    res.status(500).json({ ok: false, mensaje: 'Error al consultar padrón histórico de usuarios.' });
  }
});

// =========================================================================
// 6. API REST DE INTERACCIONES (FIREBASE FIRESTORE + VALIDACIÓN HÍBRIDA)
// =========================================================================
app.get('/api/interacciones', verificarToken, async (req, res) => {
  const { canal, tema, id_usuario, limite = 25 } = req.query;
  const limitNum = Math.min(Math.max(parseInt(limite, 10) || 25, 1), 2000);

  try {
    let query = dbFirestore.collection('interacciones_validas');

    if (id_usuario) query = query.where('id_usuario', '==', String(id_usuario).trim());
    if (canal) query = query.where('canal', '==', String(canal).trim());
    if (tema) query = query.where('tema', '==', String(tema).trim());

    const snapshot = await query.limit(limitNum).get();
    const interacciones = snapshot.docs.map((doc) => {
      const data = doc.data();
      return {
        ...data,
        timestamp: data.timestamp?.toDate ? data.timestamp.toDate().toISOString() : data.timestamp
      };
    });

    return res.status(200).json({
      ok: true,
      total: interacciones.length,
      interacciones
    });
  } catch (error) {
    console.error('Error GET /api/interacciones:', error.message);
    return res.status(500).json({ ok: false, mensaje: 'Error al consultar interacciones en Firestore.' });
  }
});

app.get('/api/interacciones/:id', verificarToken, async (req, res) => {
  try {
    const docRef = dbFirestore.collection('interacciones_validas').doc(req.params.id);
    const docSnap = await docRef.get();

    if (!docSnap.exists) {
      return res.status(404).json({
        ok: false,
        mensaje: `La interacción '${req.params.id}' no existe en interacciones_validas.`
      });
    }

    const data = docSnap.data();
    return res.status(200).json({
      ok: true,
      interaccion: {
        ...data,
        timestamp: data.timestamp?.toDate ? data.timestamp.toDate().toISOString() : data.timestamp
      }
    });
  } catch (error) {
    return res.status(500).json({ ok: false, mensaje: 'Error al obtener la interacción.' });
  }
});

app.post('/api/interacciones', verificarToken, async (req, res) => {
  const {
    id_interaccion,
    id_usuario,
    canal,
    tipo,
    texto = null,
    tema,
    sentimiento = 0,
    idioma = 'es',
    ubicacion = {},
    dispositivo = 'Web',
    reacciones_recibidas = 0,
    etiquetas = []
  } = req.body;

  const canalesPermitidos = ['Discord', 'Telegram', 'Facebook', 'Instagram', 'X', 'Web'];
  const tiposPermitidos = ['mensaje', 'comentario', 'reaccion'];

  if (!id_usuario || !canal || !tipo || !tema) {
    return res.status(400).json({
      ok: false,
      mensaje: 'Campos obligatorios faltantes: id_usuario, canal, tipo y tema son requeridos.'
    });
  }

  if (!tiposPermitidos.includes(tipo)) {
    return res.status(400).json({
      ok: false,
      mensaje: `Tipo de interacción inválido. Valores permitidos: ${tiposPermitidos.join(', ')}.`
    });
  }

  const sentNum = Number(sentimiento);
  if (Number.isNaN(sentNum) || sentNum < -1.0 || sentNum > 1.0) {
    return res.status(400).json({
      ok: false,
      mensaje: 'El campo sentimiento debe ser un número entre -1.0 y 1.0.'
    });
  }

  if (!Array.isArray(etiquetas)) {
    return res.status(400).json({
      ok: false,
      mensaje: 'El campo etiquetas debe enviarse como un arreglo de cadenas (Array<String>).'
    });
  }

  const textoLimpio = tipo === 'reaccion' || !texto || !String(texto).trim() ? null : String(texto).trim();
  const longitudTexto = textoLimpio ? textoLimpio.length : 0;
  const docId = id_interaccion ? String(id_interaccion).trim() : String(Date.now());

  try {
    const [userRows] = await pool.execute(
      'SELECT id_usuario, consentimiento_datos FROM usuarios WHERE id_usuario = ? LIMIT 1',
      [String(id_usuario).trim()]
    );

    if (userRows.length === 0) {
      const docCuarentena = {
        id_interaccion: docId,
        id_usuario_reportado: String(id_usuario).trim(),
        motivo_rechazo: 'INTEGRIDAD_REFERENCIAL_USUARIO_INEXISTENTE',
        fecha_deteccion_etl: Timestamp.now(),
        registro_crudo: {
          timestamp: new Date().toISOString(),
          canal: canalesPermitidos.includes(canal) ? canal : String(canal),
          tipo,
          tema: String(tema).trim()
        }
      };

      await dbFirestore.collection('interacciones_cuarentena').doc(docId).set(docCuarentena);

      io.emit('cuarentena:registrada', {
        ...docCuarentena,
        fecha_deteccion_etl: new Date().toISOString()
      });

      return res.status(422).json({
        ok: false,
        mensaje: `Integridad referencial rechazada: el usuario '${id_usuario}' no existe en el padrón oficial. Registro derivado a interacciones_cuarentena.`,
        cuarentena: docCuarentena
      });
    }

    const tieneConsentimiento = userRows[0].consentimiento_datos === 'si';
    const ubicacionFinal = tieneConsentimiento
      ? {
          pais: ubicacion?.pais || null,
          estado: ubicacion?.estado || null,
          ciudad: ubicacion?.ciudad || null
        }
      : {
          pais: null,
          estado: null,
          ciudad: null
        };

    const nuevaInteraccion = {
      id_interaccion: docId,
      id_usuario: String(id_usuario).trim(),
      timestamp: Timestamp.now(),
      canal: String(canal).trim(),
      tipo,
      texto: textoLimpio,
      tema: String(tema).trim().toLowerCase(),
      sentimiento: Number(sentNum.toFixed(3)),
      idioma: String(idioma).trim().toLowerCase(),
      ubicacion: ubicacionFinal,
      dispositivo: String(dispositivo).trim(),
      longitud_texto: longitudTexto,
      reacciones_recibidas: Math.max(0, parseInt(reacciones_recibidas, 10) || 0),
      etiquetas: etiquetas.map((tag) => String(tag).trim().toLowerCase()).filter(Boolean)
    };

    await dbFirestore.collection('interacciones_validas').doc(docId).set(nuevaInteraccion);

    const interaccionSerializada = {
      ...nuevaInteraccion,
      timestamp: new Date().toISOString()
    };

    io.emit('interaccion:creada', interaccionSerializada);

    return res.status(201).json({
      ok: true,
      mensaje: 'Interacción validada y registrada en Firebase Firestore.',
      anonimizado_por_privacidad: !tieneConsentimiento,
      interaccion: interaccionSerializada
    });
  } catch (error) {
    console.error('Error POST /api/interacciones:', error.message);
    return res.status(500).json({ ok: false, mensaje: 'Error interno al procesar la interacción.' });
  }
});

app.put('/api/interacciones/:id', verificarToken, async (req, res) => {
  const { texto, tema, sentimiento, etiquetas, reacciones_recibidas } = req.body;

  try {
    const docRef = dbFirestore.collection('interacciones_validas').doc(req.params.id);
    const docSnap = await docRef.get();

    if (!docSnap.exists) {
      return res.status(404).json({
        ok: false,
        mensaje: `No se encontró la interacción '${req.params.id}' para actualizar.`
      });
    }

    const actual = docSnap.data();
    const actualizaciones = {};

    if (texto !== undefined) {
      if (actual.tipo === 'reaccion' && texto !== null && String(texto).trim() !== '') {
        return res.status(400).json({
          ok: false,
          mensaje: 'Una interacción de tipo reaccion no puede contener cuerpo textual.'
        });
      }
      const textoLimpio = !texto || !String(texto).trim() ? null : String(texto).trim();
      actualizaciones.texto = textoLimpio;
      actualizaciones.longitud_texto = textoLimpio ? textoLimpio.length : 0;
    }

    if (tema !== undefined) {
      if (!String(tema).trim()) {
        return res.status(400).json({ ok: false, mensaje: 'El campo tema no puede quedar vacío.' });
      }
      actualizaciones.tema = String(tema).trim().toLowerCase();
    }

    if (sentimiento !== undefined) {
      const sentNum = Number(sentimiento);
      if (Number.isNaN(sentNum) || sentNum < -1.0 || sentNum > 1.0) {
        return res.status(400).json({
          ok: false,
          mensaje: 'El sentimiento debe estar entre -1.0 y 1.0.'
        });
      }
      actualizaciones.sentimiento = Number(sentNum.toFixed(3));
    }

    if (etiquetas !== undefined) {
      if (!Array.isArray(etiquetas)) {
        return res.status(400).json({ ok: false, mensaje: 'etiquetas debe ser un arreglo.' });
      }
      actualizaciones.etiquetas = etiquetas.map((t) => String(t).trim().toLowerCase()).filter(Boolean);
    }

    if (reacciones_recibidas !== undefined) {
      const reacNum = Number(reacciones_recibidas);
      if (Number.isNaN(reacNum) || reacNum < 0) {
        return res.status(400).json({ ok: false, mensaje: 'reacciones_recibidas debe ser >= 0.' });
      }
      actualizaciones.reacciones_recibidas = Math.floor(reacNum);
    }

    if (Object.keys(actualizaciones).length === 0) {
      return res.status(400).json({ ok: false, mensaje: 'No se enviaron campos válidos para actualizar.' });
    }

    await docRef.update(actualizaciones);
    const actualizado = (await docRef.get()).data();

    const interaccionActualizada = {
      ...actualizado,
      timestamp: actualizado.timestamp?.toDate
        ? actualizado.timestamp.toDate().toISOString()
        : actualizado.timestamp
    };

    io.emit('interaccion:actualizada', interaccionActualizada);

    return res.status(200).json({
      ok: true,
      mensaje: 'Interacción actualizada correctamente.',
      interaccion: interaccionActualizada
    });
  } catch (error) {
    return res.status(500).json({ ok: false, mensaje: 'Error al actualizar la interacción.' });
  }
});

app.delete('/api/interacciones/:id', verificarToken, async (req, res) => {
  try {
    const docRef = dbFirestore.collection('interacciones_validas').doc(req.params.id);
    const docSnap = await docRef.get();

    if (!docSnap.exists) {
      return res.status(404).json({
        ok: false,
        mensaje: `No se encontró la interacción '${req.params.id}' para eliminar.`
      });
    }

    await docRef.delete();

    io.emit('interaccion:eliminada', { id_interaccion: req.params.id });

    return res.status(200).json({
      ok: true,
      mensaje: `Interacción '${req.params.id}' eliminada correctamente de Firestore.`
    });
  } catch (error) {
    return res.status(500).json({ ok: false, mensaje: 'Error al eliminar la interacción.' });
  }
});

app.get('/api/cuarentena', verificarToken, async (req, res) => {
  const { limite = 25 } = req.query;
  const limitNum = Math.min(Math.max(parseInt(limite, 10) || 25, 1), 100);

  try {
    const snapshot = await dbFirestore.collection('interacciones_cuarentena').limit(limitNum).get();
    const registros = snapshot.docs.map((doc) => {
      const data = doc.data();
      return {
        ...data,
        fecha_deteccion_etl: data.fecha_deteccion_etl?.toDate
          ? data.fecha_deteccion_etl.toDate().toISOString()
          : data.fecha_deteccion_etl
      };
    });

    return res.status(200).json({ ok: true, total: registros.length, cuarentena: registros });
  } catch (error) {
    return res.status(500).json({ ok: false, mensaje: 'Error al consultar colección de cuarentena.' });
  }
});

// =========================================================================
// ARRANQUE DEL SERVIDOR
// =========================================================================
const PORT = process.env.PORT || 4000;
server.listen(PORT, async () => {
  try {
    const conn = await pool.getConnection();
    conn.release();
    console.log(`[Community 360 API + WebSockets] Conectado a Aiven MySQL + Firebase Firestore en puerto ${PORT}`);
  } catch (err) {
    console.error('[Error de conexión MySQL]:', err.message);
  }
});