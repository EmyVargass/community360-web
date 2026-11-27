import React, { createContext, useContext, useState, useEffect } from 'react';

interface AdminUser {
  id_admin: number;
  username: string;
  rol: string;
}

interface AuthContextType {
  usuario: AdminUser | null;
  token: string | null;
  cargando: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);
const API_URL = import.meta.env.VITE_API_URL;

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [usuario, setUsuario] = useState<AdminUser | null>(null);
  const [token, setToken] = useState<string | null>(() => sessionStorage.getItem('c360_token'));
  const [cargando, setCargando] = useState<boolean>(true);

  useEffect(() => {
    const validarSesion = async () => {
      if (!token) {
        setCargando(false);
        return;
      }
      try {
        const res = await fetch(`${API_URL}/auth/perfil`, {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (!res.ok) throw new Error('Sesión expirada');
        const data = await res.json();
        setUsuario(data.usuario);
      } catch {
        sessionStorage.removeItem('c360_token');
        setToken(null);
        setUsuario(null);
      } finally {
        setCargando(false);
      }
    };
    validarSesion();
  }, [token]);

  const login = async (username: string, password: string) => {
    const res = await fetch(`${API_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.mensaje || 'Error al iniciar sesión');
    }

    sessionStorage.setItem('c360_token', data.token);
    setToken(data.token);
    setUsuario(data.usuario);
  };

  const logout = () => {
    sessionStorage.removeItem('c360_token');
    setToken(null);
    setUsuario(null);
  };

  return (
    <AuthContext.Provider value={{ usuario, token, cargando, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth debe usarse dentro de AuthProvider');
  return ctx;
};