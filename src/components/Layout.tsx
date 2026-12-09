import type { ReactNode } from "react";
import { Link, NavLink } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { supabase } from "../lib/supabase";

export default function Layout({ children }: { children: ReactNode }) {
  const { profile, sub } = useAuth();
  const exp = sub?.expires_at ? new Date(sub.expires_at).toLocaleDateString("es-CL") : null;
  return (
    <div className="shell">
      <header className="topbar">
        <Link to="/" className="brand">Off<span>Presto</span></Link>
        <nav>
          <NavLink to="/" end>Mi oficina</NavLink>
          <NavLink to="/historial">Historial</NavLink>
          <NavLink to="/plan">Suscripción</NavLink>
          {profile?.role === "admin" && <NavLink to="/admin">Administración</NavLink>}
        </nav>
        <div className="who">
          <span className={`badge ${sub?.effective_status ?? "pendiente"}`}>
            {sub?.effective_status === "activa" ? `Activa hasta ${exp}` : sub?.effective_status ?? "pendiente"}
          </span>
          <button className="link" onClick={() => supabase.auth.signOut()}>Salir</button>
        </div>
      </header>
      {sub?.effective_status === "vencida" && (
        <div className="banner warn">
          Su suscripción venció el {exp}. Conserva su oficina y plantillas, pero no puede generar documentos hasta{" "}
          <Link to="/plan">renovar</Link>.
        </div>
      )}
      <main className="content">{children}</main>
      <footer className="foot">
        OffPresto · Datos tratados conforme a la Ley 19.628 y Ley 21.719 · <Link to="/privacidad">Privacidad</Link>
      </footer>
    </div>
  );
}
