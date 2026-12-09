import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { thousands } from "../../shared/formatters";

interface Payment {
  id: string; plan_id: string; method: string; amount_clp: number; status: string; created_at: string;
  receipt_url: string | null; rejection_reason: string | null; profiles: { email: string; full_name: string | null } | null;
}
interface User { id: string; email: string; full_name: string | null; role: string; account_status: string; created_at: string; expires_at: string | null }

export default function Admin() {
  const [tab, setTab] = useState<"comprobantes" | "usuarios" | "historial">("comprobantes");
  const [payments, setPayments] = useState<Payment[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [msg, setMsg] = useState<string | null>(null);

  async function load() {
    setMsg(null);
    try {
      if (tab === "usuarios") setUsers(await api<User[]>("/api/admin/users"));
      else setPayments(await api<Payment[]>(`/api/admin/payments?status=${tab === "comprobantes" ? "en_revision" : "aprobado"}`));
    } catch (e) { setMsg((e as Error).message); }
  }
  useEffect(() => { load(); }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps

  async function act(fn: () => Promise<unknown>, ok: string) {
    try { await fn(); setMsg(ok); load(); } catch (e) { setMsg((e as Error).message); }
  }

  const approve = (p: Payment) => act(() => api(`/api/admin/payments/${p.id}/approve`, { method: "POST" }), "Suscripción activada");
  const reject = (p: Payment) => {
    const reason = prompt("Motivo del rechazo (lo verá el usuario):");
    if (reason) act(() => api(`/api/admin/payments/${p.id}/reject`, { body: { reason } }), "Pago rechazado");
  };
  const extend = (u: User) => {
    const months = Number(prompt("¿Cuántos meses agregar?", "3"));
    if (months > 0) act(() => api(`/api/admin/users/${u.id}/extend`, { body: { months, note: "manual" } }), "Suscripción extendida");
  };
  const toggle = (u: User) =>
    act(() => api(`/api/admin/users/${u.id}/status`, { body: { status: u.account_status === "suspendida" ? "activa" : "suspendida" } }), "Estado actualizado");

  const now = Date.now();
  return (
    <div>
      <h1>Panel de administración</h1>
      <div className="tabs">
        <button className={tab === "comprobantes" ? "on" : ""} onClick={() => setTab("comprobantes")}>Comprobantes por revisar</button>
        <button className={tab === "usuarios" ? "on" : ""} onClick={() => setTab("usuarios")}>Usuarios y suscripciones</button>
        <button className={tab === "historial" ? "on" : ""} onClick={() => setTab("historial")}>Pagos aprobados</button>
      </div>
      {msg && <p className="note">{msg}</p>}

      {tab !== "usuarios" && (
        <table>
          <thead><tr><th>Fecha</th><th>Usuario</th><th>Plan</th><th>Medio</th><th>Monto</th><th>Comprobante</th><th></th></tr></thead>
          <tbody>
            {payments.map((p) => (
              <tr key={p.id}>
                <td>{new Date(p.created_at).toLocaleString("es-CL")}</td>
                <td>{p.profiles?.email}</td>
                <td>{p.plan_id}</td>
                <td>{p.method}</td>
                <td>${thousands(p.amount_clp)}</td>
                <td>{p.receipt_url ? <a href={p.receipt_url} target="_blank" rel="noreferrer">Ver</a> : "-"}</td>
                <td className="actions">
                  {p.status === "en_revision" && <>
                    <button className="primary" onClick={() => approve(p)}>Aprobar</button>
                    <button className="danger" onClick={() => reject(p)}>Rechazar</button>
                  </>}
                </td>
              </tr>
            ))}
            {!payments.length && <tr><td colSpan={7} className="muted">Nada pendiente.</td></tr>}
          </tbody>
        </table>
      )}

      {tab === "usuarios" && (
        <table>
          <thead><tr><th>Correo</th><th>Registro</th><th>Estado</th><th>Vence</th><th></th></tr></thead>
          <tbody>
            {users.map((u) => {
              const vencida = u.expires_at && new Date(u.expires_at).getTime() < now;
              return (
                <tr key={u.id}>
                  <td>{u.email} {u.role === "admin" && <span className="badge">admin</span>}</td>
                  <td>{new Date(u.created_at).toLocaleDateString("es-CL")}</td>
                  <td><span className={`badge ${u.account_status}`}>{u.account_status}</span>{vencida && <span className="badge vencida">vencida</span>}</td>
                  <td>{u.expires_at ? new Date(u.expires_at).toLocaleDateString("es-CL") : "-"}</td>
                  <td className="actions">
                    <button onClick={() => extend(u)}>Extender</button>
                    <button className="link danger" onClick={() => toggle(u)}>{u.account_status === "suspendida" ? "Reactivar" : "Suspender"}</button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
