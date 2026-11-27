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
  TrendingUp,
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

interface ResumenHistorico {
  total_usuarios: number;
  activos: number;
  en_riesgo: number;
  inactivos: number;
  con_consentimiento: number;
  sentimiento_historico_mysql: number;
}

interface PlataformaHistorica {
  plataforma: string;
  cantidad: number;
}

interface ActividadEvento {
  id: string;
  categoria: 'HISTÓRICO' | 'NUEVO' | 'ACTUALIZADO' | 'ELIMINADO' | 'REVISIÓN';
  titulo: string;
  detalle: string;
  hora: string;
}

const COLORES_DONA = ['#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899'];
const COLORES_ESTATUS = ['#10b981', '#f59e0b', '#ef4444'];

export const Dashboard: React.FC = () => {
  const { usuario, token, logout } = useAuth();

  const [resumen, setResumen] = useState<ResumenHistorico | null>(null);
  const [porPlataforma, setPorPlataforma] = useState<PlataformaHistorica[]>([]);
  const [interacciones, setInteracciones] = useState<Interaccion[]>([]);
  const [enLinea, setEnLinea] = useState<boolean>(false);
  const [actividad, setActividad] = useState<ActividadEvento[]>([]);

  const registrarEvento = (evento: Omit<ActividadEvento, 'id' | 'hora'>) => {
    setActividad((prev) => [
      {
        ...evento,
        id: `${Date.now()}-${Math.random()}`,
        hora: new Date().toLocaleTimeString('es-MX')
      },
      ...prev.slice(0, 7)
    ]);
  };

  // =========================================================================
  // 1. CARGA DE DATOS HISTÓRICOS DE LA COMUNIDAD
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
            categoria: 'HISTÓRICO',
            titulo: 'Padrón de miembros sincronizado',
            detalle: `Se cargaron ${dataU.datos?.total_usuarios ?? 0} miembros registrados en la comunidad`
          });
        }

        if (resInteracciones.ok) {
          const dataI = await resInteracciones.json();
          setInteracciones(dataI.interacciones || []);
          registrarEvento({
            categoria: 'HISTÓRICO',
            titulo: 'Historial de actividad cargado',
            detalle: `${dataI.total ?? 0} interacciones recientes disponibles para análisis`
          });
        }
      } catch (err) {
        console.error('Error al cargar datos:', err);
      }
    };

    if (token) {
      cargarDatosHistoricos();
    }
  }, [token]);

  // =========================================================================
  // 2. ACTUALIZACIONES AUTOMÁTICAS EN TIEMPO REAL
  // =========================================================================
  useEffect(() => {
    if (!token) return;

    const socket: Socket = io(SOCKET_URL, {
      auth: { token }
    });

    socket.on('connect', () => setEnLinea(true));
    socket.on('disconnect', () => setEnLinea(false));

    socket.on('interaccion:creada', (nueva: Interaccion) => {
      setInteracciones((prev) => [
        nueva,
        ...prev.filter((item) => item.id_interaccion !== nueva.id_interaccion)
      ]);
      registrarEvento({
        categoria: 'NUEVO',
        titulo: `Nueva participación en ${nueva.canal}`,
        detalle: `Tema: ${nueva.tema} · Valoración de sentimiento: ${nueva.sentimiento}`
      });
    });

    socket.on('interaccion:actualizada', (actualizada: Interaccion) => {
      setInteracciones((prev) =>
        prev.map((item) =>
          item.id_interaccion === actualizada.id_interaccion ? actualizada : item
        )
      );
      registrarEvento({
        categoria: 'ACTUALIZADO',
        titulo: `Participación actualizada (${actualizada.id_interaccion})`,
        detalle: `Tema: ${actualizada.tema} · Nuevo sentimiento: ${actualizada.sentimiento}`
      });
    });

    socket.on('interaccion:eliminada', ({ id_interaccion }: { id_interaccion: string }) => {
      setInteracciones((prev) =>
        prev.filter((item) => item.id_interaccion !== id_interaccion)
      );
      registrarEvento({
        categoria: 'ELIMINADO',
        titulo: `Registro retirado (${id_interaccion})`,
        detalle: 'Las métricas y gráficas se actualizaron automáticamente'
      });
    });

    socket.on('cuarentena:registrada', (reg: any) => {
      registrarEvento({
        categoria: 'REVISIÓN',
        titulo: 'Registro enviado a revisión',
        detalle: `El usuario '${reg.id_usuario_reportado}' no figura en el padrón oficial`
      });
    });

    return () => {
      socket.disconnect();
    };
  }, [token]);

  // =========================================================================
  // 3. CÁLCULO DE INDICADORES CLAVE
  // =========================================================================
  const kpisDinamicos = useMemo(() => {
    const totalN = interacciones.length;
    if (totalN === 0) {
      return {
        totalN: 0,
        sentimientoPromedio: 0,
        tasaPositiva: 0,
        densidadTextual: 0
      };
    }

    const sumaSentimiento = interacciones.reduce(
      (acc, item) => acc + (Number(item.sentimiento) || 0),
      0
    );
    const sentimientoPromedio = sumaSentimiento / totalN;

    const positivas = interacciones.filter((item) => Number(item.sentimiento) > 0.2).length;
    const tasaPositiva = (positivas / totalN) * 100;

    const conTexto = interacciones.filter((item) => item.texto && item.texto.trim().length > 0);
    const sumaCaracteres = conTexto.reduce(
      (acc, item) => acc + (item.longitud_texto ?? item.texto!.trim().length),
      0
    );
    const densidadTextual = conTexto.length > 0 ? sumaCaracteres / conTexto.length : 0;

    return {
      totalN,
      sentimientoPromedio,
      tasaPositiva,
      densidadTextual
    };
  }, [interacciones]);

  // =========================================================================
  // 4. DATOS PROCESADOS PARA GRÁFICAS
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

  const mapaCalor = useMemo(() => {
    const canales = Array.from(new Set(interacciones.map((i) => i.canal))).sort();
    const temasConteo: Record<string, number> = {};
    interacciones.forEach((i) => {
      const t = i.tema || 'general';
      temasConteo[t] = (temasConteo[t] || 0) + 1;
    });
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

  const datosEstatusHistorico = useMemo(() => {
    if (!resumen) return [];
    return [
      { name: 'Activos', value: Number(resumen.activos) || 0 },
      { name: 'En Riesgo', value: Number(resumen.en_riesgo) || 0 },
      { name: 'Inactivos', value: Number(resumen.inactivos) || 0 }
    ];
  }, [resumen]);

  const badgeColor = (categoria: ActividadEvento['categoria']) => {
    switch (categoria) {
      case 'HISTÓRICO':
        return 'bg-slate-700/60 text-slate-200 border-slate-600';
      case 'NUEVO':
        return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30';
      case 'ACTUALIZADO':
        return 'bg-blue-500/20 text-blue-300 border-blue-500/30';
      case 'ELIMINADO':
        return 'bg-red-500/20 text-red-300 border-red-500/30';
      case 'REVISIÓN':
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

  const etiquetaRol =
    usuario?.rol === 'evaluador_docente' ? 'Evaluador' : 'Administrador';

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* HEADER */}
      <header className="border-b border-slate-800 bg-slate-900/80 backdrop-blur sticky top-0 z-20 px-6 py-4 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-bold text-white">
            Community 360 — Panel de Análisis de Comunidad
          </h1>
          <p className="text-xs text-slate-400">
            Sesión: <span className="text-blue-400 font-semibold">{usuario?.username}</span> · Perfil: {etiquetaRol}
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div
            className={`flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-medium border ${
              enLinea
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                : 'bg-red-500/10 border-red-500/30 text-red-400'
            }`}
          >
            <Radio className={`w-3.5 h-3.5 ${enLinea ? 'animate-pulse' : ''}`} />
            {enLinea ? 'En vivo' : 'Sin conexión'}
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
        {/* SECCIÓN A: INDICADORES DE ACTIVIDAD EN TIEMPO REAL                  */}
        {/* =================================================================== */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
            <div className="flex items-center gap-2">
              <Activity className="w-5 h-5 text-emerald-400" />
              <h2 className="text-base font-bold text-white uppercase tracking-wide">
                A. Actividad de la Comunidad en Tiempo Real
              </h2>
            </div>
            <span className="text-xs text-slate-400">
              Actualización automática en vivo
            </span>
          </div>

          {/* 4 KPIs Principales */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-5">
              <p className="text-xs uppercase tracking-wider text-slate-400">
                Volumen de Interacciones
              </p>
              <p className="text-3xl font-bold text-white mt-2">{kpisDinamicos.totalN}</p>
              <p className="text-xs text-slate-500 mt-2">
                Mensajes, comentarios y reacciones
              </p>
            </div>

            <div className="bg-slate-900 border border-slate-800 rounded-xl p-5">
              <p className="text-xs uppercase tracking-wider text-slate-400">
                Sentimiento Promedio
              </p>
              <p
                className={`text-3xl font-bold mt-2 ${
                  kpisDinamicos.sentimientoPromedio >= 0 ? 'text-emerald-400' : 'text-red-400'
                }`}
              >
                {kpisDinamicos.sentimientoPromedio.toFixed(3)}
              </p>
              <p className="text-xs text-slate-500 mt-2">
                Escala general de -1 (negativo) a +1 (positivo)
              </p>
            </div>

            <div className="bg-slate-900 border border-slate-800 rounded-xl p-5">
              <p className="text-xs uppercase tracking-wider text-slate-400">
                Tasa de Sentimiento Positivo
              </p>
              <p className="text-3xl font-bold text-emerald-400 mt-2">
                {kpisDinamicos.tasaPositiva.toFixed(1)}%
              </p>
              <p className="text-xs text-slate-500 mt-2">
                Participaciones con valoración favorable
              </p>
            </div>

            <div className="bg-slate-900 border border-slate-800 rounded-xl p-5">
              <p className="text-xs uppercase tracking-wider text-slate-400">
                Extensión Promedio de Mensaje
              </p>
              <p className="text-3xl font-bold text-amber-400 mt-2">
                {kpisDinamicos.densidadTextual.toFixed(1)}{' '}
                <span className="text-sm font-normal text-slate-400">caracteres</span>
              </p>
              <p className="text-xs text-slate-500 mt-2">
                Longitud media en publicaciones con texto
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
                    Participación por Canal de Comunicación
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
                Proporción por Tipo de Participación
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

          {/* Mapa de Calor (Canal x Tema) */}
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-5">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <Flame className="w-5 h-5 text-orange-400" />
                <h3 className="text-sm font-semibold text-white">
                  Mapa de Calor: Intensidad por Canal y Tema
                </h3>
              </div>
              <span className="text-xs text-slate-400">
                Top {mapaCalor.temas.length} temas más activos
              </span>
            </div>

            {mapaCalor.canales.length === 0 ? (
              <p className="text-sm text-slate-500">Sin datos disponibles por el momento.</p>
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
        {/* SECCIÓN B: RESUMEN HISTÓRICO DE LA COMUNIDAD                        */}
        {/* =================================================================== */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
            <div className="flex items-center gap-2">
              <TrendingUp className="w-5 h-5 text-blue-400" />
              <h2 className="text-base font-bold text-white uppercase tracking-wide">
                B. Resumen Histórico de Miembros
              </h2>
            </div>
            <span className="text-xs text-slate-400">
              Datos consolidados del padrón comunitario
            </span>
          </div>

          {/* Tarjetas Resumen Histórico */}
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
                <span>Con Consentimiento de Ubicación</span>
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

          {/* Gráficas Históricas */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 bg-slate-900 border border-slate-800 rounded-xl p-5">
              <h3 className="text-sm font-semibold text-white mb-4">
                Distribución Histórica de Usuarios por Plataforma Principal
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
                Estatus Histórico de Membresía
              </h3>
              <div className="h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={datosEstatusHistorico}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={48}
                      outerRadius={76}
                      paddingAngle={4}
                    >
                      {datosEstatusHistorico.map((_, idx) => (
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
        {/* ACTIVIDAD RECIENTE Y ÚLTIMAS PARTICIPACIONES                        */}
        {/* =================================================================== */}
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Actividad Reciente */}
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-5">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Bell className="w-5 h-5 text-blue-400" />
                <h3 className="text-sm font-semibold text-white">
                  Actividad Reciente en la Comunidad
                </h3>
              </div>
              <span className="text-xs text-slate-400">Eventos en vivo</span>
            </div>

            <ul className="space-y-2 max-h-80 overflow-y-auto pr-1">
              {actividad.map((ev) => (
                <li
                  key={ev.id}
                  className="bg-slate-950/80 border border-slate-800 rounded-lg p-3 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={`px-2 py-0.5 rounded font-semibold border ${badgeColor(
                          ev.categoria
                        )}`}
                      >
                        {ev.categoria}
                      </span>
                      <span className="font-medium text-slate-200">{ev.titulo}</span>
                    </div>
                    <span className="text-slate-400">{ev.hora}</span>
                  </div>
                  <p className="text-slate-400">{ev.detalle}</p>
                </li>
              ))}
            </ul>
          </div>

          {/* Últimas 10 Interacciones */}
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-5">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <MessageSquare className="w-5 h-5 text-emerald-400" />
                <h3 className="text-sm font-semibold text-white">
                  Últimas Interacciones en Tiempo Real
                </h3>
              </div>
              <span className="text-xs text-slate-400">10 más recientes</span>
            </div>

            <div className="overflow-x-auto max-h-80">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400 uppercase">
                    <th className="py-2 px-2">Folio</th>
                    <th className="py-2 px-2">Canal</th>
                    <th className="py-2 px-2">Tema</th>
                    <th className="py-2 px-2">Mensaje</th>
                    <th className="py-2 px-2 text-right">Sentimiento</th>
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