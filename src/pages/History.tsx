import { useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import { api, downloadUrl } from "../lib/api";

interface Row { id: string; title: string; created_at: string; areas: { name: string } | null }

export default function History() {
  const [rows, setRows] = useState<Row[]>([]);
  const [q, setQ] = useState("");

  async function load() {
    let query = supabase.from("generated_documents").select("id, title, created_at, areas(name)").order("created_at", { ascending: false }).limit(200);
    if (q.trim()) query = query.ilike("title", `%${q.trim()}%`);
    const { data } = await query;
    setRows((data ?? []) as unknown as Row[]);
  }
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function download(r: Row) {
    const { url } = await api<{ url: string }>(`/api/files/download?type=generated&id=${r.id}`);
    downloadUrl(url);
  }

  async function remove(r: Row) {
    if (!confirm(`¿Eliminar "${r.title}" del historial?`)) return;
    await supabase.from("generated_documents").delete().eq("id", r.id);
    load();
  }

  return (
    <div>
      <h1>Historial</h1>
      <form className="row" onSubmit={(e) => { e.preventDefault(); load(); }}>
        <input placeholder="Buscar por nombre" value={q} onChange={(e) => setQ(e.target.value)} />
        <button>Buscar</button>
      </form>
      <table>
        <thead><tr><th>Fecha</th><th>Documento</th><th>Área</th><th></th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>{new Date(r.created_at).toLocaleString("es-CL")}</td>
              <td>{r.title}</td>
              <td>{r.areas?.name}</td>
              <td className="actions">
                <button className="link" onClick={() => download(r)}>Descargar</button>
                <button className="link danger" onClick={() => remove(r)}>Eliminar</button>
              </td>
            </tr>
          ))}
          {!rows.length && <tr><td colSpan={4} className="muted">Sin documentos.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
