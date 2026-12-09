import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { api, uploadToR2 } from "../lib/api";
import { useAuth } from "../lib/auth";
import { thousands } from "../../shared/formatters";

interface PlanRow { id: string; name: string; description: string | null; price_clp: number; duration_months: number; allowed_methods: string[] }
interface PaymentRow { id: string; plan_id: string; method: string; amount_clp: number; status: string; rejection_reason: string | null; created_at: string }

const STATUS: Record<string, string> = {
  pendiente: "Pendiente", en_revision: "En revisión", aprobado: "Aprobado", rechazado: "Rechazado", cancelado: "Cancelado",
};

export default function Plan() {
  const { sub, refresh } = useAuth();
  const [params] = useSearchParams();
  const [plans, setPlans] = useState<PlanRow[]>([]);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [chosen, setChosen] = useState<PlanRow | null>(null);
  const [method, setMethod] = useState<"mercadopago" | "transferencia" | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  async function load() {
    const [{ data: p }, { data: pay }] = await Promise.all([
      supabase.from("plans").select("*").eq("active", true).order("sort_order"),
      supabase.from("payments").select("*").order("created_at", { ascending: false }).limit(20),
    ]);
    setPlans((p ?? []) as PlanRow[]);
    setPayments((pay ?? []) as PaymentRow[]);
    await refresh();
  }
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function payMP() {
    if (!chosen) return;
    setBusy(true);
    try {
      const r = await api<{ init_point: string }>("/api/payments/mercadopago", { body: { plan_id: chosen.id } });
      window.location.href = r.init_point;
    } catch (e) {
      setMsg((e as Error).message);
      setBusy(false);
    }
  }

  async function sendTransfer() {
    if (!chosen || !file) return;
    setBusy(true);
    setMsg(null);
    try {
      const { key } = await uploadToR2("receipt", file, file.type);
      await api("/api/payments/transfer", { body: { plan_id: chosen.id, receipt_key: key } });
      setMsg("Comprobante enviado. El administrador lo revisará y su suscripción se activará al aprobarlo.");
      setMethod(null);
      setFile(null);
      await load();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const status = sub?.effective_status ?? "pendiente";
  return (
    <div>
      <h1>Suscripción</h1>
      {params.get("pago") === "ok" && <div className="banner ok">Pago recibido. Su cuenta se activará en cuanto Mercado Pago lo confirme (normalmente segundos). <button className="link" onClick={load}>Actualizar</button></div>}
      {params.get("pago") === "error" && <div className="banner warn">El pago no se completó. Puede intentarlo nuevamente.</div>}
      <p>Estado de su cuenta: <span className={`badge ${status}`}>{status.toUpperCase()}</span>
        {sub?.expires_at && <> · vence el <b>{new Date(sub.expires_at).toLocaleDateString("es-CL")}</b></>}</p>

      <h2>1. Elija su plan</h2>
      <div className="grid">
        {plans.map((p) => (
          <button key={p.id} className={`card plan ${chosen?.id === p.id ? "selected" : ""}`} onClick={() => { setChosen(p); setMethod(null); }}>
            <h3>{p.name}</h3>
            <p className="price">${thousands(p.price_clp)}</p>
            <p className="muted">{p.duration_months} meses · {p.description}</p>
          </button>
        ))}
      </div>

      {chosen && (
        <>
          <h2>2. Medio de pago</h2>
          <div className="row">
            {chosen.allowed_methods.includes("mercadopago") && <button className={method === "mercadopago" ? "primary" : ""} onClick={() => setMethod("mercadopago")}>Mercado Pago</button>}
            {chosen.allowed_methods.includes("transferencia") && <button className={method === "transferencia" ? "primary" : ""} onClick={() => setMethod("transferencia")}>Transferencia</button>}
          </div>
          {method === "mercadopago" && (
            <div className="card">
              <p>Será redirigido a Mercado Pago. Al aprobarse el pago su suscripción se activa automáticamente.</p>
              <button className="primary" disabled={busy} onClick={payMP}>Pagar ${thousands(chosen.price_clp)}</button>
            </div>
          )}
          {method === "transferencia" && (
            <div className="card">
              <p className="pre">{import.meta.env.VITE_TRANSFER_INFO ?? "Datos de transferencia: configure VITE_TRANSFER_INFO"}</p>
              <label>Comprobante (PDF o imagen, máx. 8 MB)
                <input type="file" accept="application/pdf,image/png,image/jpeg,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              </label>
              <button className="primary" disabled={!file || busy} onClick={sendTransfer}>Enviar comprobante</button>
            </div>
          )}
        </>
      )}
      {msg && <p className="note">{msg}</p>}

      <h2>Mis pagos</h2>
      <table>
        <thead><tr><th>Fecha</th><th>Plan</th><th>Medio</th><th>Monto</th><th>Estado</th></tr></thead>
        <tbody>
          {payments.map((p) => (
            <tr key={p.id}>
              <td>{new Date(p.created_at).toLocaleString("es-CL")}</td>
              <td>{p.plan_id}</td>
              <td>{p.method}</td>
              <td>${thousands(p.amount_clp)}</td>
              <td>{STATUS[p.status]}{p.rejection_reason && <div className="muted small">{p.rejection_reason} — elija nuevamente su medio de pago.</div>}</td>
            </tr>
          ))}
          {!payments.length && <tr><td colSpan={5} className="muted">Sin pagos aún.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
