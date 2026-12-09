import { lazy, Suspense, type ReactNode } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { useAuth } from "./lib/auth";
import Layout from "./components/Layout";
import Login from "./pages/Login";
import Plan from "./pages/Plan";
import Office from "./pages/Office";
import Area from "./pages/Area";
import Generate from "./pages/Generate";
import History from "./pages/History";
import Admin from "./pages/Admin";
import Privacy from "./pages/Privacy";

// El asistente carga el motor .docx (chunk aparte).
const TemplateWizard = lazy(() => import("./pages/TemplateWizard"));

function RequireAuth({ children, admin }: { children: ReactNode; admin?: boolean }) {
  const { session, profile, loading } = useAuth();
  if (loading) return <p className="muted center">Cargando…</p>;
  if (!session) return <Navigate to="/ingresar" replace />;
  if (admin && profile?.role !== "admin") return <Navigate to="/" replace />;
  return <Layout>{children}</Layout>;
}

/** Cuenta PENDIENTE (nunca pagó) → elegir plan. Vencida → entra, pero no genera. */
function Home() {
  const { sub } = useAuth();
  if (!sub || sub.effective_status === "pendiente") return <Navigate to="/plan" replace />;
  return <Office />;
}

export default function App() {
  return (
    <Suspense fallback={<p className="muted center">Cargando…</p>}>
      <Routes>
        <Route path="/ingresar" element={<Login />} />
        <Route path="/privacidad" element={<Privacy />} />
        <Route path="/" element={<RequireAuth><Home /></RequireAuth>} />
        <Route path="/plan" element={<RequireAuth><Plan /></RequireAuth>} />
        <Route path="/areas/:areaId" element={<RequireAuth><Area /></RequireAuth>} />
        <Route path="/areas/:areaId/nueva-plantilla" element={<RequireAuth><TemplateWizard /></RequireAuth>} />
        <Route path="/plantillas/:templateId/generar" element={<RequireAuth><Generate /></RequireAuth>} />
        <Route path="/historial" element={<RequireAuth><History /></RequireAuth>} />
        <Route path="/admin" element={<RequireAuth admin><Admin /></RequireAuth>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}
