import React from "react";
import ReactDOM from "react-dom/client";
import "./styles.css";

const root = ReactDOM.createRoot(document.getElementById("root")!);

// Las variables VITE_* se incrustan al compilar: si faltan, mostrar un aviso en vez de una página en blanco.
const missing = ["VITE_SUPABASE_URL", "VITE_SUPABASE_ANON_KEY"].filter((k) => !import.meta.env[k]);

if (missing.length) {
  root.render(
    <div className="auth">
      <h1 className="brand big">Off<span>Presto</span></h1>
      <div className="card">
        <h3>Configuración incompleta</h3>
        <p>Faltan estas variables de entorno al compilar el sitio:</p>
        <ul>{missing.map((m) => <li key={m}><code>{m}</code></li>)}</ul>
        <p className="muted small">Agréguelas en Netlify → Site configuration → Environment variables y vuelva a desplegar.</p>
      </div>
    </div>,
  );
} else {
  // Import dinámico: el cliente de Supabase solo se crea con la configuración presente.
  Promise.all([import("react-router-dom"), import("./lib/auth"), import("./App")]).then(
    ([{ BrowserRouter }, { AuthProvider }, { default: App }]) => {
      root.render(
        <React.StrictMode>
          <BrowserRouter>
            <AuthProvider>
              <App />
            </AuthProvider>
          </BrowserRouter>
        </React.StrictMode>,
      );
    },
  );
}
