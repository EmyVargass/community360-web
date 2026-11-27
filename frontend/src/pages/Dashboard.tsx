import React, { useEffect, useMemo, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  PieChart,
  Pie,
  Cell,
  Legend
} from 'recharts';
import { useAuth } from '../context/AuthContext';
import {
  LogOut,
  Users,
  Shield,
  CheckCircle2,
  Radio,
  Bell,
  MessageSquare,
  Activity,
  BarChart3,
  Database,
  Flame
} from 'lucide-react';

const API_URL = import.meta.env.VITE_API_URL;
const SOCKET_URL = API_URL.replace(/\/api\/?$/, '');

interface Interaccion {
  id_interaccion: string;
  id_usuario: string;
  canal: string;
  tipo: string;
  texto: string | null;
  tema: string;
  sentimiento: number;
  longitud_texto?: number;
  timestamp: string;
}

interface ResumenMySQL {
  total_usuarios: number;
  activos: number;
  en_riesgo: number;
  inactivos: number;
  con_consentimiento: number;
  sentimiento_historico_mysql: number;
}

interface PlataformaMySQL {
  plataforma: string;
  cantidad: number;
}

interface BitacoraEvento {
  id: string;
  origen: 'REST' | 'WS';
  metodoHttp: string;
  codigoHttp: string;
  accion: 'HISTÓRICO' | 'CREADA' | 'ACTUALIZADA' | 'ELIMINADA' | 'CUARENTENA';
  detalle: string;
  hora: string;
}

const COLORES_DONA = ['#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899'];
const COLORES_ESTATUS = ['#10b981', '#f59e0b', '#ef4444'];

export const Dashboard: React.FC = () => {
  const { usuario, token, logout } = useAuth();

  // Estado histórico desde Aiven for MySQL (REST)
  const [resumen, setResumen] = useState<ResumenMySQL | null>(null);
  const [porPlataforma, setPorPlataforma] = useState<PlataformaMySQL[]>([]);

  // Estado dinámico desde Firebase Firestore (REST inicial + Socket.IO en vivo)
  const [interacciones, setInteracciones] = useState<Interaccion[]>([]);
  const [conectadoWS, setConectadoWS] = useState<boolean>(false);
  const [bitacora, setBitacora] = useState<BitacoraEvento[]>([]);

  const registrarEvento = (evento: Omit<BitacoraEvento, 'id' | 'hora'>) => {
    setBitacora((prev) => [
      {
        ...evento,
        id: `${Date.now()}-${Math.random()}`,
        hora: new Date().toLocaleTimeString('es-MX')
      },
      ...prev.slice(0, 7)
    ]);
  };

  // =========================================================================
  // 1. CONSUMO DE INFORMACIÓN HISTÓRICA MEDIANTE API REST (NUBE)
  // =========================================================================
  useEffect(() => {
    const cargarDatosHistoricos = async () => {
      try {
        const [resUsuarios, resInteracciones] = await Promise.all([
          fetch(`${API_URL}/usuarios/resumen`, {
            headers: { Authorization: `Bearer ${token}` }
          }),
          fetch(`${API_URL}/interacciones?limite=1000`, {
            headers: { Authorization: `Bearer ${token}` }
          })
        ]);

        if (resUsuarios.ok) {
          const dataU = await resUsuarios.json();
          setResumen(dataU.datos);
          setPorPlataforma(dataU.por_plataforma || []);
          registrarEvento({
            origen: 'REST',
            metodoHttp: 'GET /api/usuarios/resumen',
            codigoHttp: '200 OK',
            accion: 'HISTÓRICO',
            detalle: `Padrón histórico cargado desde Aiven MySQL (${dataU.datos?.total_usuarios ?? 0} miembros)`
          });
        }

        if (resInteracciones.ok) {
          const dataI = await resInteracciones.json();
          setInteracciones(dataI.interacciones || []);
          registrarEvento({
            origen: 'REST',
            metodoHttp: 'GET /api/interacciones?limite=1000',
            codigoHttp: '200 OK',
            accion: 'HISTÓRICO',
            detalle: `Histórico cargado desde Firebase Firestore (${dataI.total ?? 0} interacciones válidas)`
          });
        }
      } catch (err) {
        console.error('Error al cargar histórico REST:', err);
      }
    };

    if (token) {
      cargarDatosHistoricos();
    }
  }, [token]);

  // =========================================================================
  // 2. ACTUALIZACIONES DINÁMICAS EN TIEMPO REAL MEDIANTE WEBSOCKETS
  // =========================================================================
  useEffect(() => {
    if (!token) return;

    const socket: Socket = io(SOCKET_URL, {
      auth: { token }
    });

    socket.on('connect', () => setConectadoWS(true));
    socket.on('disconnect', () => setConectadoWS(false));

    // Evento POST -> 201 Created
    socket.on('interaccion:creada', (nueva: Interaccion) => {
      setInteracciones((prev) => [
        nueva,
        ...prev.filter((item) => item.id_interaccion !== nueva.id_interaccion)
      ]);
      registrarEvento({
        origen: 'WS',
        metodoHttp: 'POST /api/interacciones',
        codigoHttp: '201 Created',
        accion: 'CREADA',
        detalle: `ID ${nueva.id_interaccion} | Canal: ${nueva.canal} | Tema: ${nueva.tema} | Sentimiento: ${nueva.sentimiento}`
      });
    });

    // Evento PUT -> 200 OK
    socket.on('interaccion:actualizada', (actualizada: Interaccion) => {
      setInteracciones((prev) =>
        prev.map((item) =>
          item.id_interaccion === actualizada.id_interaccion ? actualizada : item
        )
      );
      registrarEvento({
        origen: 'WS',
        metodoHttp: `PUT /api/interacciones/${actualizada.id_interaccion}`,
        codigoHttp: '200 OK',
        accion: 'ACTUALIZADA',
        detalle: `ID ${actualizada.id_interaccion} modificada | Nuevo sentimiento: ${actualizada.sentimiento} | Tema: ${actualizada.tema}`
      });
    });

    // Evento DELETE -> 200 OK
    socket.on('interaccion:eliminada', ({ id_interaccion }: { id_interaccion: string }) => {
      setInteracciones((prev) =>
        prev.filter((item) => item.id_interaccion !== id_interaccion)
      );
      registrarEvento({
        origen: 'WS',
        metodoHttp: `DELETE /api/interacciones/${id_interaccion}`,
        codigoHttp: '200 OK',
        accion: 'ELIMINADA',
        detalle: `ID ${id_interaccion} eliminada de Firestore; métricas recalculadas automáticamente`
      });
    });

    // Evento POST Cuarentena -> 422 Unprocessable Entity
    socket.on('cuarentena:registrada', (reg: any) => {
      registrarEvento({
        origen: 'WS',
        metodoHttp: 'POST /api/interacciones',
        codigoHttp: '422 Cuarentena',
        accion: 'CUARENTENA',
        detalle: `Registro ${reg.id_interaccion} aislado (usuario '${reg.id_usuario_reportado}' inexistente en MySQL)`
      });
    });

    return () => {
      socket.disconnect();
    };
  }, [token]);

  // =========================================================================
  // 3. CÁLCULO MATEMÁTICO DINÁMICO DE INDICADORES (KPIs)
  // =========================================================================
  const kpisDinamicos = useMemo(() => {
    const N = interacciones.length;
    if (N === 0) {
      return {
        totalN: 0,
        sentimientoPromedio: 0,
        tasaPositiva: 0,
        densidadTextual: 0
      };
    }

    // S_prom = (1 / N) * sum(s_i)
    const sumaSentimiento = interacciones.reduce(
      (acc, item) => acc + (Number(item.sentimiento) || 0),
      0
    );
    const sentimientoPromedio = sumaSentimiento / N;

    // T_pos = (N_{s > 0.2} / N) * 100
    const positivas = interacciones.filter((item) => Number(item.sentimiento) > 0.2).length;
    const tasaPositiva = (positivas / N) * 100;

    // L_prom = (1 / N_txt) * sum(len(texto_j))
    const conTexto = interacciones.filter((item) => item.texto && item.texto.trim().length > 0);
    const sumaCaracteres = conTexto.reduce(
      (acc, item) => acc + (item.longitud_texto ?? item.texto!.trim().length),
      0
    );
    const densidadTextual = conTexto.length > 0 ? sumaCaracteres / conTexto.length : 0;

    return {
      totalN: N,
      sentimientoPromedio,
      tasaPositiva,
      densidadTextual
    };
  }, [interacciones]);

  // =========================================================================
  // 4. DATOS PROCESADOS PARA GRÁFICAS DINÁMICAS (BARRAS, DONA Y MAPA DE CALOR)
  // =========================================================================
  const datosPorCanal = useMemo(() => {
    const conteo: Record<string, { canal: string; total: number; sumaSent: number }> = {};
    interacciones.forEach((item) => {
      const c = item.canal || 'Otro';
      if (!conteo[c]) conteo[c] = { canal: c, total: 0, sumaSent: 0 };
      conteo[c].total += 1;
      conteo[c].sumaSent += Number(item.sentimiento) || 0;
    });
    return Object.values(conteo)
      .map((d) => ({
        canal: d.canal,
        interacciones: d.total,
        sentimientoMedio: Number((d.sumaSent / d.total).toFixed(2))
      }))
      .sort((a, b) => b.interacciones - a.interacciones);
  }, [interacciones]);

  const datosPorTipo = useMemo(() => {
    const conteo: Record<string, number> = {};
    interacciones.forEach((item) => {
      const t = item.tipo || 'otro';
      conteo[t] = (conteo[t] || 0) + 1;
    });
    return Object.entries(conteo).map(([name, value]) => ({ name, value }));
  }, [interacciones]);

  // Matriz para Mapa de Calor (Canal x Tema)
  const mapaCalor = useMemo(() => {
    const canales = Array.from(new Set(interacciones.map((i) => i.canal))).sort();
    const temasConteo: Record<string, number> = {};
    interacciones.forEach((i) => {
      const t = i.tema || 'general';
      temasConteo[t] = (temasConteo[t] || 0) + 1;
    });
    // Top 6 temas más activos para mantener claridad visual
    const temas = Object.entries(temasConteo)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([t]) => t);

    const matriz: Record<string, Record<string, number>> = {};
    let maxValor = 1;

    canales.forEach((c) => {
      matriz[c] = {};
      temas.forEach((t) => {
        matriz[c][t] = 0;
      });
    });

    interacciones.forEach((i) => {
      if (matriz[i.canal] && temas.includes(i.tema)) {
        matriz[i.canal][i.tema] += 1;
        if (matriz[i.canal][i.tema] > maxValor) {
          maxValor = matriz[i.canal][i.tema];
        }
      }
    });

    return { canales, temas, matriz, maxValor };
  }, [interacciones]);

  // Datos históricos para Gráfica de Dona de Estatus en MySQL
  const datosEstatusMySQL = useMemo(() => {
    if (!resumen) return [];
    return [
      { name: 'Activos', value: Number(resumen.activos) || 0 },
      { name: 'En Riesgo', value: Number(resumen.en_riesgo) || 0 },
      { name: 'Inactivos', value: Number(resumen.inactivos) || 0 }
    ];
  }, [resumen]);

  const badgeColor = (accion: BitacoraEvento['accion']) => {
    switch (accion) {
      case 'HISTÓRICO':
        return 'bg-slate-700/60 text-slate-200 border-slate-600';
      case 'CREADA':
        return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30';
      case 'ACTUALIZADA':
        return 'bg-blue-500/20 text-blue-300 border-blue-500/30';
      case 'ELIMINADA':
        return 'bg-red-500/20 text-red-300 border-red-500/30';
      case 'CUARENTENA':
        return 'bg-amber-500/20 text-amber-300 border-amber-500/30';
    }
  };

  const colorCeldaCalor = (valor: number, max: number) => {
    if (valor === 0) return 'bg-slate-950/60 text-slate-600 border-slate-800/60';
    const ratio = valor / max;
    if (ratio >= 0.75) return 'bg-blue-500 text-white font-bold border-blue-400';
    if (ratio >= 0.5) return 'bg-blue-600/80 text-blue-50 font-semibold border-blue-500/60';
    if (ratio >= 0.25) return 'bg-blue-800/60 text-blue-200 border-blue-700/50';
    return 'bg-blue-950/70 text-blue-300 border-blue-900/50';
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* HEADER */}
      <header className="border-b border-slate-800 bg-slate-900/80 backdrop-blur sticky top-0 z-20 px-6 py-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-bold text-white">
            Community 360 — Dashboard Analítico Híbrido
          </h1>
          <p className="text-xs text-slate-400">
            Sesión: <span className="text-blue-400 font-semibold">{usuario?.username}</span> ({usuario?.rol}) · Modo Monitoreo Pasivo (CRUD vía API REST)
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div
            className={`flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-medium border ${
              conectadoWS
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                : 'bg-red-500/10 border-red-500/30 text-red-400'
            }`}
          >
            <Radio className={`w-3.5 h-3.5 ${conectadoWS ? 'animate-pulse' : ''}`} />
            {conectadoWS ? 'WebSocket En Vivo' : 'WebSocket Desconectado'}
          </div>

          <button
            onClick={logout}
            className="flex items-center gap-2 px-4 py-2 rounded-lg bg-red-600/20 hover:bg-red-600/30 border border-red-500/30 text-red-400 text-sm font-medium transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Cerrar sesión
          </button>
        </div>
      </header>

      <main className="max-w-7xl mx-auto p-6 space-y-8">
        {/* =================================================================== */}
        {/* SECCIÓN A: INDICADORES DINÁMICOS Y GRÁFICAS EN TIEMPO REAL (WS)     */}
        {/* =================================================================== */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
            <div className="flex items-center gap-2">
              <Activity className="w-5 h-5 text-emerald-400" />
              <h2 className="text-base font-bold text-white uppercase tracking-wide">
                A. Indicadores Dinámicos en Tiempo Real (Firebase Firestore + WebSockets)
              </h2>
            </div>
            <span className="text-xs text-slate-400">
              Recálculo automático ante POST, PUT y DELETE
            </span>
          </div>

          {/* 4 KPIs Dinámicos con Fórmula Matemática Documentada */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-5">
              <p className="text-xs uppercase tracking-wider text-slate-400">
                Volumen de Interacciones (N)
              </p>
              <p className="text-3xl font-bold text-white mt-2">{kpisDinamicos.totalN}</p>
              <p className="text-[11px] font-mono text-blue-400 mt-2 bg-slate-950/80 px-2 py-1 rounded border border-slate-800">
                N = |interacciones_validas|
              </p>
            </div>

            <div className="bg-slate-900 border border-slate-800 rounded-xl p-5">
              <p className="text-xs uppercase tracking-wider text-slate-400">
                Sentimiento Promedio (S̄)
              </p>
              <p
                className={`text-3xl font-bold mt-2 ${
                  kpisDinamicos.sentimientoPromedio >= 0 ? 'text-emerald-400' : 'text-red-400'
                }`}
              >
                {kpisDinamicos.sentimientoPromedio.toFixed(3)}
              </p>
              <p className="text-[11px] font-mono text-blue-400 mt-2 bg-slate-950/80 px-2 py-1 rounded border border-slate-800">
                S̄ = (1 / N) · Σ sᵢ  ∈ [-1, 1]
              </p>
            </div>

            <div className="bg-slate-900 border border-slate-800 rounded-xl p-5">
              <p className="text-xs uppercase tracking-wider text-slate-400">
                Tasa de Sentimiento Positivo
              </p>
              <p className="text-3xl font-bold text-emerald-400 mt-2">
                {kpisDinamicos.tasaPositiva.toFixed(1)}%
              </p>
              <p className="text-[11px] font-mono text-blue-400 mt-2 bg-slate-950/80 px-2 py-1 rounded border border-slate-800">
                T_pos = (N(sᵢ &gt; 0.2) / N) × 100
              </p>
            </div>

            <div className="bg-slate-900 border border-slate-800 rounded-xl p-5">
              <p className="text-xs uppercase tracking-wider text-slate-400">
                Densidad Textual Promedia
              </p>
              <p className="text-3xl font-bold text-amber-400 mt-2">
                {kpisDinamicos.densidadTextual.toFixed(1)}{' '}
                <span className="text-sm font-normal text-slate-400">chars</span>
              </p>
              <p className="text-[11px] font-mono text-blue-400 mt-2 bg-slate-950/80 px-2 py-1 rounded border border-slate-800">
                L̄ = (1 / N_txt) · Σ len(textoⱼ)
              </p>
            </div>
          </div>

          {/* Gráfica de Barras (Canal) + Gráfica de Dona (Tipo) */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 bg-slate-900 border border-slate-800 rounded-xl p-5">
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2">
                  <BarChart3 className="w-5 h-5 text-blue-400" />
                  <h3 className="text-sm font-semibold text-white">
                    Distribución Dinámica por Canal de Comunicación
                  </h3>
                </div>
                <span className="text-xs text-slate-400">Actualización en vivo</span>
              </div>

              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={datosPorCanal}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                    <XAxis dataKey="canal" stroke="#94a3b8" fontSize={12} />
                    <YAxis stroke="#94a3b8" fontSize={12} allowDecimals={false} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        borderColor: '#334155',
                        color: '#f8fafc'
                      }}
                    />
                    <Bar
                      dataKey="interacciones"
                      name="Interacciones"
                      fill="#3b82f6"
                      radius={[6, 6, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-slate-900 border border-slate-800 rounded-xl p-5">
              <h3 className="text-sm font-semibold text-white mb-4">
                Proporción por Tipo de Interacción
              </h3>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={datosPorTipo}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={50}
                      outerRadius={80}
                      paddingAngle={4}
                    >
                      {datosPorTipo.map((_, idx) => (
                        <Cell
                          key={`cell-tipo-${idx}`}
                          fill={COLORES_DONA[idx % COLORES_DONA.length]}
                        />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        borderColor: '#334155',
                        color: '#f8fafc'
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Mapa de Calor Dinámico (Canal x Tema) */}
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-5">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <Flame className="w-5 h-5 text-orange-400" />
                <h3 className="text-sm font-semibold text-white">
                  Mapa de Calor en Tiempo Real: Intensidad por Canal × Tema
                </h3>
              </div>
              <span className="text-xs text-slate-400">
                Top {mapaCalor.temas.length} temas más activos
              </span>
            </div>

            {mapaCalor.canales.length === 0 ? (
              <p className="text-sm text-slate-500">Sin datos disponibles para la matriz.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-center border-collapse">
                  <thead>
                    <tr>
                      <th className="py-2 px-3 text-left text-slate-400 font-semibold border-b border-slate-800">
                        Canal \ Tema
                      </th>
                      {mapaCalor.temas.map((tema) => (
                        <th
                          key={tema}
                          className="py-2 px-3 text-slate-300 font-semibold border-b border-slate-800 capitalize"
                        >
                          {tema}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {mapaCalor.canales.map((canal) => (
                      <tr key={canal}>
                        <td className="py-2.5 px-3 text-left font-semibold text-slate-200 border-b border-slate-800/60">
                          {canal}
                        </td>
                        {mapaCalor.temas.map((tema) => {
                          const val = mapaCalor.matriz[canal]?.[tema] ?? 0;
                          return (
                            <td key={`${canal}-${tema}`} className="p-1.5 border-b border-slate-800/60">
                              <div
                                className={`py-2 px-3 rounded border transition-colors ${colorCeldaCalor(
                                  val,
                                  mapaCalor.maxValor
                                )}`}
                              >
                                {val}
                              </div>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>

        {/* =================================================================== */}
        {/* SECCIÓN B: VISUALIZACIONES HISTÓRICAS MEDIANTE API REST (MYSQL)     */}
        {/* =================================================================== */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
            <div className="flex items-center gap-2">
              <Database className="w-5 h-5 text-blue-400" />
              <h2 className="text-base font-bold text-white uppercase tracking-wide">
                B. Visualizaciones Históricas de Comunidad (Aiven for MySQL vía REST)
              </h2>
            </div>
            <span className="text-xs text-slate-400">
              Endpoint: GET /api/usuarios/resumen
            </span>
          </div>

          {/* Tarjetas Resumen Histórico MySQL */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-5">
              <div className="flex items-center justify-between text-slate-400 text-xs uppercase">
                <span>Padrón Total Histórico</span>
                <Users className="w-4 h-4 text-blue-400" />
              </div>
              <p className="text-2xl font-bold mt-2">{resumen?.total_usuarios ?? '...'}</p>
            </div>

            <div className="bg-slate-900 border border-slate-800 rounded-xl p-5">
              <div className="flex items-center justify-between text-slate-400 text-xs uppercase">
                <span>Miembros Activos</span>
                <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              </div>
              <p className="text-2xl font-bold text-emerald-400 mt-2">
                {resumen?.activos ?? '...'}
              </p>
            </div>

            <div className="bg-slate-900 border border-slate-800 rounded-xl p-5">
              <div className="flex items-center justify-between text-slate-400 text-xs uppercase">
                <span>Con Consentimiento Geo</span>
                <Shield className="w-4 h-4 text-amber-400" />
              </div>
              <p className="text-2xl font-bold text-amber-400 mt-2">
                {resumen?.con_consentimiento ?? '...'}
              </p>
            </div>

            <div className="bg-slate-900 border border-slate-800 rounded-xl p-5">
              <div className="flex items-center justify-between text-slate-400 text-xs uppercase">
                <span>Sentimiento Histórico Base</span>
                <Activity className="w-4 h-4 text-purple-400" />
              </div>
              <p className="text-2xl font-bold text-purple-400 mt-2">
                {resumen?.sentimiento_historico_mysql ?? '...'}
              </p>
            </div>
          </div>

          {/* Gráficas Históricas de MySQL (Barras por Plataforma + Dona por Estatus) */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 bg-slate-900 border border-slate-800 rounded-xl p-5">
              <h3 className="text-sm font-semibold text-white mb-4">
                Distribución Histórica de Usuarios por Plataforma Principal (MySQL)
              </h3>
              <div className="h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={porPlataforma}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                    <XAxis dataKey="plataforma" stroke="#94a3b8" fontSize={12} />
                    <YAxis stroke="#94a3b8" fontSize={12} allowDecimals={false} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        borderColor: '#334155',
                        color: '#f8fafc'
                      }}
                    />
                    <Bar
                      dataKey="cantidad"
                      name="Usuarios registrados"
                      fill="#10b981"
                      radius={[6, 6, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-slate-900 border border-slate-800 rounded-xl p-5">
              <h3 className="text-sm font-semibold text-white mb-4">
                Estatus Histórico de Membresía (MySQL)
              </h3>
              <div className="h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={datosEstatusMySQL}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={48}
                      outerRadius={76}
                      paddingAngle={4}
                    >
                      {datosEstatusMySQL.map((_, idx) => (
                        <Cell
                          key={`cell-est-${idx}`}
                          fill={COLORES_ESTATUS[idx % COLORES_ESTATUS.length]}
                        />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0f172a',
                        borderColor: '#334155',
                        color: '#f8fafc'
                      }}
                    />
                    <Legend wrapperStyle={{ fontSize: '12px' }} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </section>

        {/* =================================================================== */}
        {/* BITÁCORA DE AUDITORÍA HTTP / WEBSOCKETS + REGISTROS RECIENTES       */}
        {/* =================================================================== */}
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Bitácora de Evidencias HTTP y Eventos WebSocket */}
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-5">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Bell className="w-5 h-5 text-blue-400" />
                <h3 className="text-sm font-semibold text-white">
                  Bitácora de Peticiones HTTP y Eventos en Vivo
                </h3>
              </div>
              <span className="text-xs text-slate-400">Auditoría REST / WS</span>
            </div>

            <ul className="space-y-2 max-h-80 overflow-y-auto pr-1">
              {bitacora.map((ev) => (
                <li
                  key={ev.id}
                  className="bg-slate-950/80 border border-slate-800 rounded-lg p-3 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded font-semibold border ${badgeColor(
                          ev.accion
                        )}`}
                      >
                        {ev.accion}
                      </span>
                      <span className="font-mono text-slate-300">{ev.metodoHttp}</span>
                    </div>
                    <span className="font-mono text-emerald-400 font-semibold">
                      {ev.codigoHttp} · {ev.hora}
                    </span>
                  </div>
                  <p className="text-slate-400">{ev.detalle}</p>
                </li>
              ))}
            </ul>
          </div>

          {/* Últimas 10 Interacciones Válidas en Firestore (Solo lectura) */}
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-5">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <MessageSquare className="w-5 h-5 text-emerald-400" />
                <h3 className="text-sm font-semibold text-white">
                  Últimas Interacciones en Tiempo Real (Solo Lectura)
                </h3>
              </div>
              <span className="text-xs text-slate-400">Top 10 recientes</span>
            </div>

            <div className="overflow-x-auto max-h-80">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400 uppercase">
                    <th className="py-2 px-2">ID</th>
                    <th className="py-2 px-2">Canal</th>
                    <th className="py-2 px-2">Tema</th>
                    <th className="py-2 px-2">Texto</th>
                    <th className="py-2 px-2 text-right">Sent.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {interacciones.slice(0, 10).map((item) => (
                    <tr key={item.id_interaccion} className="hover:bg-slate-800/40">
                      <td className="py-2 px-2 font-mono text-blue-400">
                        {item.id_interaccion}
                      </td>
                      <td className="py-2 px-2 text-slate-300">{item.canal}</td>
                      <td className="py-2 px-2 text-slate-300">{item.tema}</td>
                      <td className="py-2 px-2 text-slate-400 max-w-[160px] truncate">
                        {item.texto || <span className="italic">({item.tipo})</span>}
                      </td>
                      <td
                        className={`py-2 px-2 text-right font-mono ${
                          item.sentimiento > 0
                            ? 'text-emerald-400'
                            : item.sentimiento < 0
                            ? 'text-red-400'
                            : 'text-slate-400'
                        }`}
                      >
                        {item.sentimiento}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
};