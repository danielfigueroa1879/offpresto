import { useState, type FormEvent } from "react";
import { Link, Navigate } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";

export default function Login() {
  const { session } = useAuth();
  const [mode, setMode] = useState<"ingresar" | "registro">("ingresar");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [accept, setAccept] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (session) return <Navigate to="/" replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const { error } = mode === "ingresar"
      ? await supabase.auth.signInWithPassword({ email, password })
      : await supabase.auth.signUp({ email, password, options: { emailRedirectTo: window.location.origin } });
    setBusy(false);
    if (error) setMsg(error.message);
    else if (mode === "registro") setMsg("Le enviamos un correo para confirmar su cuenta. Luego ingrese y elija su plan.");
  }

  return (
    <div className="auth">
      <h1 className="brand big">Off<span>Presto</span></h1>
      <p className="muted">Su oficina de documentos: plantillas idénticas a sus originales, listas en segundos.</p>
      <form className="card" onSubmit={submit}>
        <div className="tabs">
          <button type="button" className={mode === "ingresar" ? "on" : ""} onClick={() => setMode("ingresar")}>Ingresar</button>
          <button type="button" className={mode === "registro" ? "on" : ""} onClick={() => setMode("registro")}>Crear cuenta</button>
        </div>
        <label>Correo electrónico<input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <label>Contraseña<input type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} /></label>
        {mode === "registro" && (
          <label className="check">
            <input type="checkbox" required checked={accept} onChange={(e) => setAccept(e.target.checked)} />
            <span>Acepto la <Link to="/privacidad" target="_blank">política de privacidad y tratamiento de datos</Link>.</span>
          </label>
        )}
        <button className="primary" disabled={busy}>{mode === "ingresar" ? "Ingresar" : "Crear cuenta"}</button>
        {msg && <p className="note">{msg}</p>}
      </form>
    </div>
  );
}
